import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  buildObjectUrl,
  createPresignedGetUrl,
  createS3StorageClient,
  inferRegionFromEndpoint,
  readStorageConfig,
  type S3StorageConfig,
} from './s3Storage';

test('readStorageConfig validates secrets, blocks private SSRF hosts, and infers regions', () => {
  assert.equal(readStorageConfig({}), null);
  assert.equal(
    readStorageConfig({
      STORAGE_ENDPOINT: 'https://account123.r2.cloudflarestorage.com',
      STORAGE_BUCKET: 'hai-private-media',
      STORAGE_KEY_ID: 'MY_KEY',
      STORAGE_SECRET: 'secret',
    }),
    null
  );

  // SSRF metadata endpoint blocked
  assert.equal(
    readStorageConfig({
      STORAGE_ENDPOINT: 'https://169.254.169.254',
      STORAGE_BUCKET: 'hai-media',
      STORAGE_KEY_ID: 'key123',
      STORAGE_SECRET: 'secret123',
    }),
    null
  );

  // Valid Cloudflare R2 config
  const r2 = readStorageConfig({
    STORAGE_ENDPOINT: 'https://account123.r2.cloudflarestorage.com/',
    STORAGE_BUCKET: 'hai-private-media',
    STORAGE_KEY_ID: 'key123',
    STORAGE_SECRET: 'secret123',
  });
  assert.ok(r2);
  assert.equal(r2.region, 'auto');
  assert.equal(r2.endpoint, 'https://account123.r2.cloudflarestorage.com');

  // Valid Backblaze B2 region inference
  assert.equal(inferRegionFromEndpoint('s3.us-west-004.backblazeb2.com'), 'us-west-004');
  assert.equal(inferRegionFromEndpoint('s3.eu-central-1.amazonaws.com'), 'eu-central-1');
  assert.equal(inferRegionFromEndpoint('abc.r2.cloudflarestorage.com'), 'auto');
});

test('createPresignedGetUrl produces deterministic SigV4 5-minute signed URLs and rejects traversal keys', () => {
  const cfg: S3StorageConfig = {
    endpoint: 'https://acct.r2.cloudflarestorage.com',
    bucket: 'hai-media',
    keyId: 'AKIAEXAMPLE',
    secret: 'super-secret-key',
    region: 'auto',
  };

  const fixedDate = new Date('2026-12-15T10:00:00.000Z');
  const signed = createPresignedGetUrl(cfg, 'media/abcdef012345.jpg', 300, fixedDate);
  assert.equal(signed.expiresInSeconds, 300);
  assert.equal(signed.expiresAt, '2026-12-15T10:05:00.000Z');

  const u = new URL(signed.url);
  assert.equal(u.origin, 'https://acct.r2.cloudflarestorage.com');
  assert.equal(u.pathname, '/hai-media/media/abcdef012345.jpg');
  assert.equal(u.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assert.equal(u.searchParams.get('X-Amz-Expires'), '300');
  assert.equal(u.searchParams.get('X-Amz-SignedHeaders'), 'host');
  assert.equal(u.searchParams.get('X-Amz-Date'), '20261215T100000Z');
  assert.match(u.searchParams.get('X-Amz-Signature') || '', /^[a-f0-9]{64}$/);

  assert.throws(() => buildObjectUrl(cfg, '../escape.jpg'), /Invalid storage object key/);
});

test('createS3StorageClient executes signed PUT and DELETE requests against S3-compatible endpoint', async () => {
  const received: Array<{ method: string; url: string; auth: string; contentType: string; bytes: number }> = [];

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.from(c)));
    req.on('end', () => {
      received.push({
        method: req.method || '',
        url: req.url || '',
        auth: String(req.headers.authorization || ''),
        contentType: String(req.headers['content-type'] || ''),
        bytes: Buffer.concat(chunks).length,
      });
      res.statusCode = req.method === 'DELETE' ? 204 : 200;
      res.end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    const cfg = readStorageConfig(
      {
        STORAGE_ENDPOINT: `http://127.0.0.1:${addr.port}`,
        STORAGE_BUCKET: 'hai-test-bucket',
        STORAGE_KEY_ID: 'TESTKEY',
        STORAGE_SECRET: 'TESTSECRET',
      },
      { allowLocalhost: true }
    );
    assert.ok(cfg);
    const client = createS3StorageClient(cfg);

    await client.putObject({
      key: 'media/sample123.png',
      body: Buffer.from('hello-image-bytes'),
      contentType: 'image/png',
    });
    await client.deleteObject({ key: 'media/sample123.png' });

    assert.equal(received.length, 2);
    assert.equal(received[0].method, 'PUT');
    assert.equal(received[0].url, '/hai-test-bucket/media/sample123.png');
    assert.match(received[0].auth, /^AWS4-HMAC-SHA256 Credential=TESTKEY\/\d{8}\/auto\/s3\/aws4_request/);
    assert.equal(received[0].contentType, 'image/png');
    assert.equal(received[0].bytes, 17);

    assert.equal(received[1].method, 'DELETE');
    assert.equal(received[1].url, '/hai-test-bucket/media/sample123.png');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
