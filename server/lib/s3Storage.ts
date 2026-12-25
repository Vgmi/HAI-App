import crypto from 'node:crypto';
import { MEDIA_SIGNED_URL_SECONDS } from '../../src/config';
import { AppError } from './errors';

export interface S3StorageConfig {
  endpoint: string;
  bucket: string;
  keyId: string;
  secret: string;
  region: string;
}

export interface SignedReadUrlResult {
  url: string;
  expiresAt: string;
  expiresInSeconds: number;
}

export interface ObjectStorageClient {
  putObject(params: { key: string; body: Buffer; contentType: string }): Promise<void>;
  deleteObject(params: { key: string }): Promise<void>;
  getSignedReadUrl(params: {
    key: string;
    expiresSeconds?: number;
    nowDate?: Date;
  }): SignedReadUrlResult;
}

const PLACEHOLDER_PREFIXES = ['MY_', 'CHANGE_ME_', 'YOUR_', '<'];
const BUCKET_NAME_RE = /^[a-z0-9][a-z0-9.-]{1,62}$/;
const SAFE_OBJECT_KEY_RE = /^[a-zA-Z0-9._\-/]{1,256}$/;

function isPlaceholderOrEmpty(val: string | undefined): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

function isBlockedPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host === '169.254.169.254' ||
    host.endsWith('.internal') ||
    host.endsWith('.local')
  ) {
    return true;
  }
  if (/^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  const m172 = /^172\.(\d{1,3})\./.exec(host);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

/**
 * Infers S3 signing region from endpoint host when STORAGE_REGION is not explicitly set.
 * Cloudflare R2 uses 'auto'; Backblaze B2 & AWS S3 embed the region in the endpoint host.
 */
export function inferRegionFromEndpoint(hostname: string): string {
  const lower = hostname.toLowerCase();
  const b2Match = /^s3\.([a-z0-9-]+)\.backblazeb2\.com$/.exec(lower);
  if (b2Match) return b2Match[1];
  const awsMatch = /^s3[.-]([a-z0-9-]+)\.amazonaws\.com$/.exec(lower);
  if (awsMatch && awsMatch[1] !== 'dualstack') return awsMatch[1];
  return 'auto';
}

export function readStorageConfig(
  env: Record<string, string | undefined> = process.env,
  options?: { allowLocalhost?: boolean }
): S3StorageConfig | null {
  const rawEndpoint = env.STORAGE_ENDPOINT;
  const rawBucket = env.STORAGE_BUCKET;
  const rawKeyId = env.STORAGE_KEY_ID;
  const rawSecret = env.STORAGE_SECRET;

  if (
    isPlaceholderOrEmpty(rawEndpoint) ||
    isPlaceholderOrEmpty(rawBucket) ||
    isPlaceholderOrEmpty(rawKeyId) ||
    isPlaceholderOrEmpty(rawSecret)
  ) {
    return null;
  }

  const bucket = rawBucket!.trim();
  if (!BUCKET_NAME_RE.test(bucket)) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawEndpoint!.trim());
  } catch {
    return null;
  }

  const isLocal = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  if (parsed.protocol !== 'https:') {
    if (!(options?.allowLocalhost && parsed.protocol === 'http:' && isLocal)) {
      return null;
    }
  }

  if (isBlockedPrivateHost(parsed.hostname) && !(options?.allowLocalhost && isLocal)) {
    return null;
  }

  const normalizedEndpoint = parsed.toString().replace(/\/+$/, '');
  const explicitRegion = env.STORAGE_REGION?.trim();
  const region =
    explicitRegion && /^[a-z0-9-]+$/i.test(explicitRegion)
      ? explicitRegion
      : inferRegionFromEndpoint(parsed.hostname);

  return {
    endpoint: normalizedEndpoint,
    bucket,
    keyId: rawKeyId!.trim(),
    secret: rawSecret!.trim(),
    region,
  };
}

export function isStorageConfigured(
  env: Record<string, string | undefined> = process.env
): boolean {
  return readStorageConfig(env) !== null;
}

function assertValidObjectKey(key: string): void {
  if (
    !key ||
    !SAFE_OBJECT_KEY_RE.test(key) ||
    key.startsWith('/') ||
    key.includes('..') ||
    key.includes('//')
  ) {
    throw new AppError('validation_error', 'Invalid storage object key.', 400);
  }
}

function sha256Hex(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeCanonicalPath(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => rfc3986Encode(segment))
    .join('/');
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso, // YYYYMMDDTHHMMSSZ
    dateStamp: iso.slice(0, 8), // YYYYMMDD
  };
}

function deriveSigningKey(secret: string, dateStamp: string, region: string): Buffer {
  const kDate = hmacSha256(`AWS4${secret}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  return hmacSha256(kService, 'aws4_request');
}

export function buildObjectUrl(config: S3StorageConfig, key: string): URL {
  assertValidObjectKey(key);
  const base = new URL(config.endpoint);
  const basePath = base.pathname.replace(/\/+$/, '');
  const encodedKey = key
    .split('/')
    .map((s) => rfc3986Encode(s))
    .join('/');
  base.pathname = `${basePath}/${rfc3986Encode(config.bucket)}/${encodedKey}`;
  base.search = '';
  base.hash = '';
  return base;
}

/**
 * Generates an AWS SigV4 presigned GET URL valid for `expiresSeconds` (default 300s / 5 min).
 * Works with private Cloudflare R2, Backblaze B2, AWS S3, and MinIO buckets.
 */
export function createPresignedGetUrl(
  config: S3StorageConfig,
  key: string,
  expiresSeconds: number = MEDIA_SIGNED_URL_SECONDS,
  nowDate: Date = new Date()
): SignedReadUrlResult {
  const clampedExpires = Math.max(1, Math.min(3600, Math.floor(expiresSeconds)));
  const url = buildObjectUrl(config, key);
  const { amzDate, dateStamp } = formatAmzDate(nowDate);
  const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
  const hostHeader = url.host;

  const queryParams: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${config.keyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(clampedExpires)],
    ['X-Amz-SignedHeaders', 'host'],
  ];

  queryParams.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const canonicalQuery = queryParams
    .map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`)
    .join('&');

  const canonicalRequest = [
    'GET',
    encodeCanonicalPath(url.pathname),
    canonicalQuery,
    `host:${hostHeader}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = deriveSigningKey(config.secret, dateStamp, config.region);
  const signature = hmacSha256(signingKey, stringToSign).toString('hex');

  const finalUrl = `${url.origin}${url.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  const expiresAt = new Date(nowDate.getTime() + clampedExpires * 1000).toISOString();

  return {
    url: finalUrl,
    expiresAt,
    expiresInSeconds: clampedExpires,
  };
}

function buildSignedRequestHeaders(params: {
  config: S3StorageConfig;
  method: 'PUT' | 'DELETE';
  url: URL;
  payloadHash: string;
  extraHeaders?: Record<string, string>;
  nowDate?: Date;
}): Record<string, string> {
  const { config, method, url, payloadHash, extraHeaders = {}, nowDate = new Date() } = params;
  const { amzDate, dateStamp } = formatAmzDate(nowDate);
  const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;

  const headerMap: Record<string, string> = {
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };

  for (const [k, v] of Object.entries(extraHeaders)) {
    headerMap[k.toLowerCase()] = v.trim();
  }

  const sortedKeys = Object.keys(headerMap).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headerMap[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    method,
    encodeCanonicalPath(url.pathname),
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = deriveSigningKey(config.secret, dateStamp, config.region);
  const signature = hmacSha256(signingKey, stringToSign).toString('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${config.keyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outbound: Record<string, string> = {
    Authorization: authorization,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...extraHeaders,
  };
  return outbound;
}

export function createS3StorageClient(
  config: S3StorageConfig,
  fetchImpl: typeof fetch = fetch
): ObjectStorageClient {
  return {
    async putObject({ key, body, contentType }) {
      const url = buildObjectUrl(config, key);
      const payloadHash = sha256Hex(body);
      const headers = buildSignedRequestHeaders({
        config,
        method: 'PUT',
        url,
        payloadHash,
        extraHeaders: {
          'Content-Type': contentType,
          'Cache-Control': 'private, max-age=300',
        },
      });

      const response = await fetchImpl(url.toString(), {
        method: 'PUT',
        headers,
        body: new Uint8Array(body),
      });

      if (!response.ok) {
        throw new AppError(
          'storage_error',
          `Storage upload failed with status ${response.status}.`,
          502
        );
      }
    },

    async deleteObject({ key }) {
      const url = buildObjectUrl(config, key);
      const payloadHash = sha256Hex('');
      const headers = buildSignedRequestHeaders({
        config,
        method: 'DELETE',
        url,
        payloadHash,
      });

      const response = await fetchImpl(url.toString(), {
        method: 'DELETE',
        headers,
      });

      // 200, 204, and 404 (already deleted) are all idempotent successes
      if (!response.ok && response.status !== 404) {
        throw new AppError(
          'storage_error',
          `Storage delete failed with status ${response.status}.`,
          502
        );
      }
    },

    getSignedReadUrl({ key, expiresSeconds = MEDIA_SIGNED_URL_SECONDS, nowDate = new Date() }) {
      return createPresignedGetUrl(config, key, expiresSeconds, nowDate);
    },
  };
}

export function getEnvStorageClient(
  env: Record<string, string | undefined> = process.env
): ObjectStorageClient | null {
  const cfg = readStorageConfig(env);
  if (!cfg) return null;
  return createS3StorageClient(cfg);
}
