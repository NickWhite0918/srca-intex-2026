const fs = require('node:fs/promises');
const path = require('node:path');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
function createStorage(config) {
  const client = config.storageDriver === 's3' ? new S3Client({ region: config.awsRegion }) : null;
  return {
    async put(key, data) {
      if (client)
        return client.send(
          new PutObjectCommand({
            Bucket: config.s3Bucket,
            Key: key,
            Body: data,
            ContentType: 'image/webp',
            ServerSideEncryption: 'AES256',
          }),
        );
      await fs.mkdir(config.uploadDirectory, { recursive: true });
      await fs.writeFile(path.join(config.uploadDirectory, key), data, { flag: 'w' });
    },
    async remove(key) {
      if (!/^[a-f0-9-]+\.webp$/i.test(key)) throw new Error('Invalid object key');
      if (client) return client.send(new DeleteObjectCommand({ Bucket: config.s3Bucket, Key: key }));
      return fs.rm(path.join(config.uploadDirectory, key), { force: true });
    },
    async get(key) {
      if (!/^[a-f0-9-]+\.webp$/i.test(key)) throw new Error('Invalid object key');
      if (client) {
        const result = await client.send(new GetObjectCommand({ Bucket: config.s3Bucket, Key: key }));
        return Buffer.from(await result.Body.transformToByteArray());
      }
      return fs.readFile(path.join(config.uploadDirectory, key));
    },
  };
}
module.exports = { createStorage };
