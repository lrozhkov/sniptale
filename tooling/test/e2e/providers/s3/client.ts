import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { type LabIdentity, labPort } from './lab-state.ts';

/** Use curl's SigV4 implementation independently of the browser and the forwarding proxy. */
export function createLabClient(
  address: string,
  identity: LabIdentity,
  certificatePath: string,
  signal?: AbortSignal
) {
  const origin = 'https://127.0.0.1:' + labPort(address);
  const root = '/' + identity.bucket + '/';
  const probe = 'probe-' + randomUUID();
  function request(
    method: 'PUT' | 'GET',
    target: string,
    auth: 'signed' | 'anonymous' | 'incorrect' = 'signed'
  ) {
    const args = [
      '-q',
      '--silent',
      '--noproxy',
      '*',
      '--proto',
      '=https',
      '--globoff',
      '--path-as-is',
      '--cacert',
      certificatePath,
      '--connect-timeout',
      '3',
      '--max-time',
      '45',
      '--max-filesize',
      String(32 * 1024 * 1024),
      '--config',
      '-',
      '--write-out',
      '%{stderr}%{http_code}',
      '--request',
      method,
    ];
    if (method === 'PUT')
      args.push(
        '--data-binary',
        'probe',
        '--header',
        'content-type: application/octet-stream',
        '--header',
        'x-amz-content-sha256: ' + createHash('sha256').update('probe').digest('hex')
      );
    args.push(origin + target);
    let config = '';
    if (auth !== 'anonymous') {
      const secret = auth === 'signed' ? identity.secretAccessKey : randomBytes(20).toString('hex');
      config =
        'aws-sigv4 = "aws:amz:us-east-1:s3"\nuser = "' +
        identity.accessKeyId +
        ':' +
        secret +
        '"\n';
    }
    return new Promise<{ status: number; bytes: number; sha256: string }>((resolve, reject) => {
      const child = spawn('curl', args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { PATH: '/usr/bin:/bin' },
        ...(signal ? { signal } : {}),
      });
      const digest = createHash('sha256');
      let bytes = 0;
      let status = '';
      const fail = () => reject(new Error('Independent S3 lab request failed.'));
      child.once('error', fail);
      child.stdin.once('error', fail);
      child.stdout.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        digest.update(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        status += chunk.toString('utf8');
      });
      child.once('close', (code) => {
        if (code !== 0 || !/^\d{3}$/u.test(status)) return fail();
        resolve({ status: Number(status), bytes, sha256: digest.digest('hex') });
      });
      child.stdin.end(config);
    });
  }

  return {
    async ready() {
      const result = await request('GET', root + '?list-type=2&prefix=' + probe + '%2F');
      return result.status === 200;
    },
    async verifyAccess() {
      for (const auth of ['anonymous', 'incorrect'] as const) {
        const path = root + probe + '/' + auth;
        if ((await request('PUT', path, auth)).status !== 403)
          throw new Error('S3 lab did not refuse unauthorized writes.');
        if ((await request('GET', path)).status !== 404)
          throw new Error('S3 lab did not confirm the absence of an unauthorized object.');
      }
    },
    async readOriginal(path: string, prefix: string) {
      if (
        !path.startsWith(root) ||
        !prefix.endsWith('/') ||
        /[?#\\]/u.test(path) ||
        !decodeURIComponent(path.slice(root.length)).startsWith(prefix) ||
        decodeURIComponent(path)
          .split('/')
          .some((part) => part === '.' || part === '..')
      )
        throw new Error('S3 object is outside the test prefix.');
      return request('GET', path);
    },
  };
}
