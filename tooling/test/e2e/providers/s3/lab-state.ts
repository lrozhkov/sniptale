import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  realpath,
  rename,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

export interface LabIdentity {
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

async function privateDirectory(directory: string) {
  const stat = await lstat(directory);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o777) !== 0o700 ||
    (await realpath(directory)) !== path.resolve(directory)
  )
    throw new Error('Expected a private S3 lab directory.');
}

/** A second command cannot change the certificate, container or active run. */
export async function acquireLab(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await privateDirectory(directory);
  const lock = path.join(directory, 'runner.lock');
  await mkdir(lock, { mode: 0o700 }).catch(() => {
    throw new Error('Check for an active S3 lab command before removing a stale runner.lock.');
  });
  return () => rmdir(lock);
}

async function readSecret(directory: string, name: string) {
  await privateDirectory(directory);
  const secrets = path.join(directory, '.secrets');
  await privateDirectory(secrets);
  const handle = await open(
    path.join(secrets, name),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const stat = await handle.stat();
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o777) !== 0o600 ||
      stat.size === 0 ||
      stat.size > 8192
    )
      throw new Error('Expected a private S3 lab file.');
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
}

function configuration({ bucket, accessKeyId, secretAccessKey }: LabIdentity) {
  return JSON.stringify({
    identities: [
      {
        name: 'temporary-client',
        credentials: [{ accessKey: accessKeyId, secretKey: secretAccessKey }],
        actions: ['List:' + bucket, 'Read:' + bucket, 'Write:' + bucket],
      },
    ],
  });
}

/** Accept only the exact generated SeaweedFS configuration, including its scope and actions. */
export async function loadIdentity(directory: string): Promise<LabIdentity> {
  const source = await readSecret(directory, 'config.json');
  const bucket = /"List:(lib-[0-9a-f]{16})"/u.exec(source)?.[1];
  const accessKeyId = /"accessKey":"([A-F0-9]{20})"/u.exec(source)?.[1];
  const secretAccessKey = /"secretKey":"([a-f0-9]{40})"/u.exec(source)?.[1];
  if (bucket && accessKeyId && secretAccessKey) {
    const identity = { bucket, accessKeyId, secretAccessKey };
    if (source === configuration(identity)) return identity;
  }
  throw new Error('Unexpected S3 lab credential format or permissions.');
}

/** Reuse an existing identity. Never provision replacement credentials for a retained volume. */
export async function prepareIdentity(directory: string, retained: boolean) {
  await privateDirectory(directory);
  const secrets = path.join(directory, '.secrets');
  await mkdir(secrets, { recursive: true, mode: 0o700 });
  await privateDirectory(secrets);
  if (!retained) {
    const identity = {
      bucket: 'lib-' + randomBytes(8).toString('hex'),
      accessKeyId: randomBytes(10).toString('hex').toUpperCase(),
      secretAccessKey: randomBytes(20).toString('hex'),
    };
    await writeFile(path.join(secrets, 'config.json'), configuration(identity), {
      mode: 0o600,
      flag: 'wx',
    }).catch((error: unknown) => {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST'))
        throw new Error('S3 lab provisioning failed.');
    });
  }
  return loadIdentity(directory);
}

/** Issue a test-only loopback certificate while the lab service is stopped. */
export async function issueCertificate(directory: string) {
  await privateDirectory(directory);
  const secrets = path.join(directory, '.secrets');
  await privateDirectory(secrets);
  const temp = await mkdtemp(path.join(directory, 'certificate-'));
  try {
    const key = path.join(temp, 'tls.key');
    const { stdout } = await promisify(execFile)(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-sha256',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=127.0.0.1',
        '-addext',
        'subjectAltName=IP:127.0.0.1',
        '-keyout',
        key,
      ],
      { timeout: 15_000 }
    );
    await writeFile(path.join(temp, 'tls.crt'), stdout, { flag: 'wx', mode: 0o600 });
    await rename(key, path.join(secrets, 'tls.key'));
    await rename(path.join(temp, 'tls.crt'), path.join(secrets, 'tls.crt'));
  } catch {
    throw new Error('S3 lab TLS setup failed.');
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/** Pin the test server for upstream HTTPS and for the independent client. */
export async function loadCertificate(directory: string) {
  return {
    key: await readSecret(directory, 'tls.key'),
    cert: await readSecret(directory, 'tls.crt'),
    certPath: path.join(directory, '.secrets', 'tls.crt'),
  };
}

/** Docker must publish a single ephemeral port on the IPv4 loopback interface. */
export function labPort(address: string | undefined) {
  const port = Number(/^127\.0\.0\.1:([1-9][0-9]{3,4})$/u.exec(address ?? '')?.[1]);
  if (!(port >= 1024 && port <= 65535)) throw new Error('Expected a loopback S3 lab port.');
  return port;
}
