'use strict';
// Appended to the canonical handler and page by build-emergency-template.js.
let runtime;
module.exports.handler = async event => {
  if (!runtime) {
    const c = require('@aws-sdk/client-cognito-identity-provider');
    const d = require('@aws-sdk/client-dynamodb');
    const l = require('@aws-sdk/client-lambda');
    const b = require('@aws-sdk/client-elastic-beanstalk');
    const s = require('@aws-sdk/client-secrets-manager');
    const cognito = new c.CognitoIdentityProviderClient({ maxAttempts: 1 });
    const dynamo = new d.DynamoDBClient({ maxAttempts: 1 });
    const lambda = new l.LambdaClient({ maxAttempts: 1 });
    const beanstalk = new b.ElasticBeanstalkClient({ maxAttempts: 1 });
    const secrets = new s.SecretsManagerClient({ maxAttempts: 1 });
    const encode = row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key,
      typeof value === 'number' ? { N: String(value) } : typeof value === 'boolean' ? { BOOL: value } : { S: String(value) }]));
    const decode = row => row && Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value.S ?? (value.N === undefined ? value.BOOL : Number(value.N))]));
    const key = id => ({ id: { S: id } });
    const condition = expected => ({ ConditionExpression: '#check = :expected', ExpressionAttributeNames: { '#check': Object.keys(expected)[0] },
      ExpressionAttributeValues: { ':expected': encode(expected)[Object.keys(expected)[0]] } });
    const store = {
      get: async id => decode((await dynamo.send(new d.GetItemCommand({ TableName: process.env.TABLE, Key: key(id), ConsistentRead: true }))).Item),
      put: async (id, data, expected) => {
        await dynamo.send(new d.PutItemCommand({ TableName: process.env.TABLE, Item: encode({ ...data, id }),
          ...(expected === true ? { ConditionExpression: 'attribute_not_exists(id)' } : expected ? condition(expected) : {}) }));
      },
      remove: async (id, expected) => { await dynamo.send(new d.DeleteItemCommand({ TableName: process.env.TABLE, Key: key(id), ...(expected ? condition(expected) : {}) })); },
      increment: async (id, expires) => {
        const result = await dynamo.send(new d.UpdateItemCommand({ TableName: process.env.TABLE, Key: key(id),
          UpdateExpression: 'SET expires = :expires ADD attempts :one', ExpressionAttributeValues: { ':expires': { N: String(expires) }, ':one': { N: '1' } }, ReturnValues: 'UPDATED_NEW' }));
        return Number(result.Attributes.attempts.N);
      },
    };
    async function github(method, suffix, body) {
      const { SecretString: signingKey } = await secrets.send(new s.GetSecretValueCommand({ SecretId: process.env.SIGNING_KEY }));
      const now = Math.floor(Date.now() / 1000);
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({ iat: now - 60, exp: now + 300, iss: process.env.APP_ID })).toString('base64url');
      const signature = crypto.sign('RSA-SHA256', Buffer.from(header + '.' + payload), signingKey).toString('base64url');
      async function request(url, verb, token, data) {
        const response = await fetch('https://api.github.com' + url, { method: verb,
          headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2026-03-10' },
          body: data === undefined ? undefined : JSON.stringify(data), redirect: 'error', signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw Error('GitHub operation unavailable');
        return response.status === 204 ? null : await response.json();
      }
      const installation = await request('/app/installations/' + process.env.INSTALLATION_ID + '/access_tokens', 'POST', header + '.' + payload + '.' + signature,
        { repositories: ['srca-intex-2026'], permissions: { actions: 'write' } });
      try { return await request('/repos/NickWhite0918/srca-intex-2026' + suffix, method, installation.token, body); }
      finally { await request('/installation/token', 'DELETE', installation.token).catch(() => {}); }
    }
    runtime = createHandler({
      cognito: (operation, input) => cognito.send(new c[operation + 'Command'](input)), store, github,
      configuration: async () => {
        const result = await beanstalk.send(new b.DescribeConfigurationSettingsCommand({ ApplicationName: 'srca-intex', EnvironmentName: process.env.REHEARSAL === 'true' ? 'srca-recovery-rehearsal' : 'srca-intex-web' }));
        const deployed = result.ConfigurationSettings.find(item => item.DeploymentStatus === 'deployed');
        if (!deployed) throw Error('No deployed configuration');
        return Object.fromEntries(deployed.OptionSettings.filter(row => row.Namespace === 'aws:elasticbeanstalk:application:environment').map(row => [row.OptionName, row.Value]));
      },
      invoke: async input => {
        const response = await lambda.send(new l.InvokeCommand({ FunctionName: process.env.RECOVERY_FUNCTION, Payload: Buffer.from(JSON.stringify(input)) }));
        if (response.FunctionError) throw Error('Recovery metadata unavailable');
        return JSON.parse(Buffer.from(response.Payload).toString());
      },
      env: { region: process.env.AWS_REGION, pool: process.env.POOL, client: process.env.CLIENT, enabled: process.env.LIVE_ENABLED === 'true', rehearsal: process.env.REHEARSAL === 'true', lostReopen: process.env.REHEARSAL_FAULT === 'lost-reopen' },
      page: RECOVERY_PAGE,
    });
  }
  return runtime(event);
};
