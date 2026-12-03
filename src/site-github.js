// Repository-only GitHub App access. Installation tokens never enter model context or browser responses.
const crypto=require('node:crypto');
const {EditorAiError}=require('./editor-ai');
const REPOSITORY='NickWhite0918/srca-intex-2026',ROOT='/repos/'+REPOSITORY;
const failure=(message,status=502)=>new EditorAiError(message,status,'github_connection');
function createSiteGithub(config,{fetch:fetcher=globalThis.fetch}={}){
 const configured=!!(config.githubAppId&&config.githubInstallationId&&config.githubAppPrivateKey);
 async function request(path,{method='GET',body,token}={}){
  if(!configured)throw failure('The site owner must connect the repository GitHub App first.',503);
  let response;try{response=await fetcher('https://api.github.com'+path,{method,headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(20000)});}catch{throw failure('GitHub did not respond. Refresh the proposal before trying again.');}
  if(!response.ok)throw failure(response.status===403?'The GitHub connection lacks permission or has reached a limit. Ask the owner to check the App installation.':response.status===409||response.status===422?'GitHub rejected a changed or conflicting proposal. Refresh it before trying again.':'GitHub could not complete this action. Check the connection and refresh the proposal.',response.status===409||response.status===422?409:502);
  if(response.status===204)return null;
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4000000)throw failure('The repository response exceeds the supported size.');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw failure('GitHub returned an unreadable response.');}
 }
 async function client(){
  const now=Math.floor(Date.now()/1000),header=Buffer.from(JSON.stringify({alg:'RS256',typ:'JWT'})).toString('base64url'),payload=Buffer.from(JSON.stringify({iat:now-60,exp:now+540,iss:String(config.githubAppId)})).toString('base64url');
  let signature;try{signature=crypto.sign('RSA-SHA256',Buffer.from(header+'.'+payload),config.githubAppPrivateKey).toString('base64url');}catch{throw failure('The owner must repair the GitHub App signing-key configuration.',503);}
  const install=await request('/app/installations/'+encodeURIComponent(config.githubInstallationId)+'/access_tokens',{method:'POST',token:header+'.'+payload+'.'+signature,body:{repositories:[REPOSITORY.split('/')[1]],permissions:{contents:'write',pull_requests:'write',actions:'write',checks:'read'}}});
  return (path,options={})=>request(ROOT+path,{...options,token:install.token});
 }
 return {configured,repository:REPOSITORY,client};
}
module.exports={createSiteGithub,REPOSITORY};
