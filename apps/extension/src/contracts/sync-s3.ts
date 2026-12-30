import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';

/** The public account column never holds an access key. */
export const S3_ACCOUNT_ID = 's3';

/** Non-secret address of one S3 bucket. The canonical root URL also binds the prefix. */
export interface S3Location {
  endpoint: string;
  bucket: string;
  region: string;
  addressing: 'path' | 'virtual';
}

function validLabel(value: string) {
  return /^[a-z0-9-]{1,63}$/u.test(value) && !value.startsWith('-') && !value.endsWith('-');
}

/** Use a regional HTTPS host. A bad region must never become part of a URL. */
export function awsS3Endpoint(region: string): string {
  if (!validLabel(region)) return '';
  const domain = region.startsWith('cn-') ? 'amazonaws.com.cn' : 'amazonaws.com';
  return `https://s3.${region}.${domain}`;
}

/** Parse an exact bucket destination before permission, persistence or signing. */
export function parseS3Location(value: unknown): S3Location | null {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 4 ||
    !['endpoint', 'bucket', 'region', 'addressing'].every((field) => Object.hasOwn(value, field))
  )
    return null;
  const { endpoint, bucket, region, addressing } = value;
  if (
    typeof endpoint !== 'string' ||
    endpoint.length > 512 ||
    typeof region !== 'string' ||
    !validLabel(region) ||
    typeof bucket !== 'string' ||
    bucket.length < 3 ||
    bucket.length > 63 ||
    !bucket.split('.').every(validLabel) ||
    /^\d+\.\d+\.\d+\.\d+$/u.test(bucket) ||
    (addressing !== 'path' && addressing !== 'virtual')
  )
    return null;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.origin !== endpoint || url.hostname.includes('*'))
      return null;
    if (
      addressing === 'virtual' &&
      (bucket.includes('.') ||
        !url.hostname.split('.').every(validLabel) ||
        /^\d+\.\d+\.\d+\.\d+$/u.test(url.hostname) ||
        bucket.length + 1 + url.hostname.length > 253)
    )
      return null;
    return { endpoint, bucket, region, addressing };
  } catch {
    return null;
  }
}

/** A missing location denotes the existing WebDAV variant only. */
export function sameS3Location(
  left: S3Location | undefined,
  right: S3Location | undefined
): boolean {
  return (
    left === right ||
    (!!left &&
      !!right &&
      left.endpoint === right.endpoint &&
      left.region === right.region &&
      left.bucket === right.bucket &&
      left.addressing === right.addressing)
  );
}

/** Encode raw segments exactly once. Disallow ambiguous paths before the browser normalizes them. */
export function encodeS3Path(path: string): string | null {
  try {
    if (
      path.includes('\\') ||
      /%(?:25)*(?:2e|2f|5c|0[0-9a-f]|1[0-9a-f]|7f)/iu.test(path) ||
      Array.from(path).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
    )
      return null;
    const parts = path.split('/');
    if (parts.some((part) => !part || part === '.' || part === '..')) return null;
    return parts
      .map((part) =>
        encodeURIComponent(part).replace(
          /[!'()*]/gu,
          (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
        )
      )
      .join('/');
  } catch {
    return null;
  }
}

/** Canonical bucket URL and decoded user prefix. Reserve room for the longest metadata key. */
export function s3RootUrl(location: S3Location, prefix: string): string | null {
  const valid = parseS3Location(location);
  if (!valid || typeof prefix !== 'string' || prefix.length > 1024 || prefix.startsWith('/'))
    return null;
  const { endpoint, bucket, addressing } = valid;
  const base =
    addressing === 'path'
      ? endpoint + '/' + bucket + '/'
      : 'https://' + bucket + '.' + new URL(endpoint).host + '/';
  if (!prefix) return base;
  const raw = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  if (new TextEncoder().encode(raw + '/').byteLength > 768) return null;
  const path = encodeS3Path(raw);
  if (!path) return null;
  return base + path + '/';
}

/** Require a round trip through the exact bucket, addressing mode and canonical URL. */
export function s3Prefix(location: S3Location, rootUrl: string): string | null {
  const base = s3RootUrl(location, '');
  if (!base || typeof rootUrl !== 'string' || rootUrl.length > 4096 || !rootUrl.startsWith(base))
    return null;
  try {
    const prefix = decodeURIComponent(rootUrl.slice(base.length));
    return s3RootUrl(location, prefix) === rootUrl ? prefix : null;
  } catch {
    return null;
  }
}
