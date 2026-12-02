"""Fixed project release runner. Only execute after a human approves the exact GitHub diff.
Credentials stay in process memory; database access uses verified TLS through private SSM.
"""
import hashlib, json, os, pathlib, re, socket, subprocess, tempfile, time, urllib.request, zipfile
import boto3

def main():
    source = os.environ['SOURCE_SHA']; proposal = os.environ['PROPOSAL']
    assert re.fullmatch('[a-f0-9]{40}', source) and re.fullmatch('[1-9][0-9]*', proposal)
    def gh(path):
        request = urllib.request.Request('https://api.github.com/repos/NickWhite0918/srca-intex-2026/'+path,
            headers={'Authorization':'Bearer '+os.environ['GH_TOKEN'],'Accept':'application/vnd.github+json'})
        with urllib.request.urlopen(request, timeout=20) as response: return json.load(response)
    assert gh('git/ref/heads/main')['object']['sha'] == source, 'Main changed; release superseded.'
    pr = gh('pulls/'+proposal)
    assert pr['merged'] and pr['merge_commit_sha'] == source and pr['head']['ref'].startswith('ai/site-')
    s = boto3.Session(region_name='us-east-2'); eb = s.client('elasticbeanstalk'); s3 = s.client('s3')
    environment = eb.describe_environments(EnvironmentNames=['srca-intex-web'])['Environments'][0]
    assert environment['Status'] == 'Ready', 'Another environment update is running.'
    bundle = pathlib.Path('artifacts/srca-beanstalk.zip'); digest = hashlib.sha256(bundle.read_bytes()).hexdigest()
    assert digest == os.environ['BUNDLE_SHA256'], 'Bundle checksum mismatch.'
    version = 'site-pr'+proposal+'-'+source[:10]+'-'+str(int(time.time()))
    bucket = 'elasticbeanstalk-us-east-2-024505387065'; key = 'srca/'+version+'.zip'
    s3.upload_file(str(bundle), bucket, key)
    assert hashlib.sha256(s3.get_object(Bucket=bucket,Key=key)['Body'].read()).hexdigest() == digest
    print('Previous version:',environment['VersionLabel'],'New version:',version,'Bundle SHA256:',digest,flush=True)
    with tempfile.TemporaryDirectory(prefix='srca-approved-') as temporary:
        root = pathlib.Path(temporary)
        with zipfile.ZipFile(bundle) as archive:
            for name in archive.namelist():
                assert (root/name).resolve().is_relative_to(root.resolve()), 'Invalid bundle path.'
            archive.extractall(root)
        # npm ci occurs before obtaining the database password; dependency scripts receive no DB secret.
        subprocess.run(['npm','ci','--omit=dev','--ignore-scripts'],cwd=root,check=True,stdout=subprocess.DEVNULL)
        outputs = {v['OutputKey']:v['OutputValue'] for v in s.client('cloudformation').describe_stacks(StackName='srca-intex-core')['Stacks'][0]['Outputs']}
        host = outputs['DatabaseHost']; owner_secret = outputs['OwnerPasswordArn']
        assert host.endswith('.us-east-2.rds.amazonaws.com')
        instances = eb.describe_environment_resources(EnvironmentName='srca-intex-web')['EnvironmentResources']['Instances']
        assert len(instances) == 1, 'Expected existing single-instance deployment.'
        with socket.socket() as listener:
            listener.bind(('127.0.0.1',0)); port = listener.getsockname()[1]
        tunnel = subprocess.Popen(['aws','ssm','start-session','--region','us-east-2','--target',instances[0]['Id'],
            '--document-name','AWS-StartPortForwardingSessionToRemoteHost','--parameters',json.dumps({'host':[host],'portNumber':['5432'],'localPortNumber':[str(port)]})],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            for _ in range(60):
                try:
                    with socket.create_connection(('127.0.0.1',port),timeout=1): break
                except OSError: time.sleep(1)
            else: raise RuntimeError('Private database tunnel did not start.')
            password = s.client('secretsmanager').get_secret_value(SecretId=owner_secret)['SecretString']
            env = {**os.environ,'DB_HOST':'127.0.0.1','DB_PORT':str(port),'DB_NAME':'srca','DB_USER':'srca_owner','DB_PASSWORD':password,
                'DB_SSL':'true','DB_TLS_SERVER_NAME':host,'NODE_ENV':'development','SESSION_SECRET':'migration-process-only-placeholder-0123456789','MFA_ENCRYPTION_KEY':'0'*64}
            env.pop('DATABASE_URL',None); env.pop('GH_TOKEN',None)
            # Read pending migrations before making a snapshot. No seeds or test data are ever run.
            probe="const{loadConfig}=require('./src/config'),{createDatabase}=require('./src/db');(async()=>{const db=createDatabase(loadConfig());try{console.log((await db.migrate.list())[1].length)}finally{await db.destroy()}})().catch(()=>process.exit(1));"
            pending = int(subprocess.check_output(['node','-e',probe],cwd=root,env=env,text=True).strip())
            if pending:
                rds=s.client('rds'); database=host.split('.')[0]; snapshot='srca-pre-'+version
                rds.create_db_snapshot(DBInstanceIdentifier=database,DBSnapshotIdentifier=snapshot)
                rds.get_waiter('db_snapshot_available').wait(DBSnapshotIdentifier=snapshot,WaiterConfig={'Delay':20,'MaxAttempts':60})
                print('Pre-migration snapshot available:',snapshot,flush=True)
                migration="const{loadConfig}=require('./src/config'),{createDatabase}=require('./src/db');(async()=>{const config=loadConfig();config.connection.options='-c role=srca_migrators';const db=createDatabase(config);try{const[,done]=await db.migrate.latest();await db.raw('REVOKE ALL ON knex_migrations, knex_migrations_lock FROM srca_app');console.log('Applied migrations:',done.length)}finally{await db.destroy()}})().catch(()=>{console.error('Migration failed; no application deploy performed. Operator review required.');process.exit(1)});"
                subprocess.run(['node','-e',migration],cwd=root,env=env,check=True)
            env.pop('DB_PASSWORD',None); password=None
        finally:
            tunnel.terminate()
            try: tunnel.wait(timeout=10)
            except subprocess.TimeoutExpired: tunnel.kill()
    assert gh('git/ref/heads/main')['object']['sha'] == source, 'Main changed during migration; operator review required.'
    eb.create_application_version(ApplicationName='srca-intex',VersionLabel=version,SourceBundle={'S3Bucket':bucket,'S3Key':key},Process=True)
    for _ in range(60):
        state=eb.describe_application_versions(ApplicationName='srca-intex',VersionLabels=[version])['ApplicationVersions'][0]['Status']
        if state == 'PROCESSED': break
        assert state != 'FAILED', 'AWS rejected the application version.'
        time.sleep(5)
    else: raise RuntimeError('AWS source processing timed out.')
    eb.update_environment(EnvironmentName='srca-intex-web',VersionLabel=version)
    for _ in range(120):
        time.sleep(10)
        e=eb.describe_environments(EnvironmentNames=['srca-intex-web'])['Environments'][0]
        if e['Status']=='Ready':
            assert e['VersionLabel']==version and e['Health']=='Green', 'Deployment unhealthy; use recorded previous version for operator rollback.'
            live_instances=eb.describe_environment_resources(EnvironmentName='srca-intex-web')['EnvironmentResources']['Instances']
            credits=s.client('ec2').describe_instance_credit_specifications(InstanceIds=[i['Id'] for i in live_instances])['InstanceCreditSpecifications']
            assert credits and all(c['CpuCredits']=='standard' for c in credits), 'Check CPU credit setting before accepting release.'
            with urllib.request.urlopen('https://srca.3-06.is404.net/readyz',timeout=20) as response: assert response.status==200
            print('Deployed and healthy:',version); return
    raise RuntimeError('Deployment did not become healthy in time; inspect AWS before retrying.')

if __name__ == '__main__': main()
