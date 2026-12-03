// Sends plain-text email through Amazon SES (API v2, SendEmail) in the app's AWS account (docs/EMAIL.md).
// Configured only when EMAIL_PROVIDER=ses and EMAIL_FROM is a sender SES has verified. Credentials come from the
// standard AWS chain (the Beanstalk instance role in production) through the AWS SDK the app already uses for S3,
// so no key is stored by the app. Requests are signed with AWS Signature Version 4; no extra package is needed.
const crypto = require('node:crypto');
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

function sign({ method, host, path, body, region, service, credentials, now = new Date() }) {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, ''), day = amzDate.slice(0, 8);
  const headers = { 'content-type': 'application/json', host, 'x-amz-date': amzDate };
  if (credentials.sessionToken) headers['x-amz-security-token'] = credentials.sessionToken;
  const names = Object.keys(headers).sort();
  const canonical = [method, path, '', names.map(n => `${n}:${headers[n]}\n`).join(''), names.join(';'), sha256(body)].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac('AWS4' + credentials.secretAccessKey, day), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', key).update(toSign).digest('hex');
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` };
}

function createMailer({ config, fetch: fetcher = globalThis.fetch, credentials } = {}) {
  const enabled = config.emailProvider === 'ses' && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(config.emailFrom || '');
  let provider = credentials;
  const getCredentials = async () => {
    if (!provider) { const { S3Client } = require('@aws-sdk/client-s3'); provider = new S3Client({ region: config.awsRegion }).config.credentials; }
    return typeof provider === 'function' ? provider() : provider;
  };
  return {
    enabled, from: enabled ? config.emailFrom : '', origin: config.origin,
    async send({ to, subject, text, replyTo }) {
      if (!enabled) throw Object.assign(new Error('Email sending is not configured on the server.'), { permanent: true });
      const host = `email.${config.awsRegion}.amazonaws.com`, path = '/v2/email/outbound-emails';
      const body = JSON.stringify({ FromEmailAddress: `Solomon Rise & Care Association <${config.emailFrom}>`, Destination: { ToAddresses: [to] },
        ...(replyTo ? { ReplyToAddresses: [replyTo] } : {}),
        Content: { Simple: { Subject: { Data: subject, Charset: 'UTF-8' }, Body: { Text: { Data: text, Charset: 'UTF-8' } } } } });
      const headers = sign({ method: 'POST', host, path, body, region: config.awsRegion, service: 'ses', credentials: await getCredentials() });
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 10000);
      let response;
      try { response = await fetcher(`https://${host}${path}`, { method: 'POST', headers, body, signal: controller.signal, redirect: 'error' }); }
      catch { throw new Error('Amazon SES could not be reached. It will try again.'); }
      finally { clearTimeout(timer); }
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        // Only the error type is kept: SES messages can include addresses.
        const type = String(result.__type || result.code || response.status).split('#').pop().slice(0, 60);
        throw Object.assign(new Error(`Amazon SES refused the email (${type}).`), { permanent: [400, 403, 404].includes(response.status) && !/Throttl|TooManyRequests/i.test(type) });
      }
      return result.MessageId || null;
    },
  };
}
module.exports = { createMailer, sign };
