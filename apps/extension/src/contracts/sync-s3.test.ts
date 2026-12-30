import { expect, it } from 'vitest';
import {
  awsS3Endpoint,
  parseS3Location,
  s3Prefix,
  s3RootUrl,
  sameS3Location,
  type S3Location,
} from './sync-s3';

const location: S3Location = {
  endpoint: 'https://storage.example:9443',
  bucket: 'library-data',
  region: 'us-west-2',
  addressing: 'path',
};
it('binds the decoded prefix to one exact HTTPS origin, bucket and region', () => {
  const virtual = { ...location, addressing: 'virtual' as const };
  const prefix = 'Фото 1/100% + other/';
  expect(s3RootUrl(location, '')).toBe('https://storage.example:9443/library-data/');
  const url = s3RootUrl(virtual, prefix)!;
  expect(url).toBe(
    'https://library-data.storage.example:9443/%D0%A4%D0%BE%D1%82%D0%BE%201/100%25%20%2B%20other/'
  );
  expect(s3Prefix(virtual, url)).toBe(prefix);
  expect(s3Prefix(location, url)).toBeNull();
  expect(s3Prefix(virtual, url.replace('%2B', '+'))).toBeNull();
  expect(sameS3Location(virtual, { ...virtual, region: 'auto' })).toBe(false);
  expect(awsS3Endpoint('us-east-1')).toBe('https://s3.us-east-1.amazonaws.com');
  expect(awsS3Endpoint('bad@host/test')).toBe('');
});
it.each(['/', 'a//b', '../file', 'a/./b', '%252f', 'x\\y', 'x/%2e%2E/y', 'a\n', 'ж'.repeat(385)])(
  'refuses an unsafe or unaddressable prefix %s',
  (prefix) => {
    expect(s3RootUrl(location, prefix)).toBeNull();
  }
);
it.each([
  { endpoint: 'http://storage.example' },
  { endpoint: 'https://key@storage.example' },
  { endpoint: 'https://storage.example/a' },
  { endpoint: 'https://storage.example?next=x' },
  { region: 'west/test' },
  { region: 'r'.repeat(64) },
  { region: 'region-' },
  { bucket: '-bucket' },
  { bucket: 'b..x' },
  { bucket: 'one.two', addressing: 'virtual' },
  { addressing: 'auto' },
  { secretAccessKey: 'unexpected' },
])('rejects an invalid S3 destination %#', (change) => {
  expect(parseS3Location({ ...location, ...change })).toBeNull();
});
