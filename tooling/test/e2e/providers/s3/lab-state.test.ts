// @vitest-environment node
import { chmod, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { acquireLab, labPort, loadIdentity, prepareIdentity } from './lab-state';

it('rejects concurrent owners and permits retry after release', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 's3-lab-'));
  try {
    const release = await acquireLab(directory);
    await expect(acquireLab(directory)).rejects.toThrow('active S3 lab command');
    await release();
    const retry = await acquireLab(directory);
    await retry();
    await chmod(directory, 0o755);
    await expect(acquireLab(directory)).rejects.toThrow('private S3 lab directory');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('keeps retained credentials and refuses unsafe or incomplete state', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 's3-lab-'));
  const config = path.join(directory, '.secrets', 'config.json');
  try {
    await expect(prepareIdentity(directory, true).then(() => true)).rejects.toThrow();
    const identity = await prepareIdentity(directory, false);
    const retained = await prepareIdentity(directory, true);
    expect(identity.bucket).toMatch(/^lib-[0-9a-f]{16}$/u);
    expect(retained.accessKeyId === identity.accessKeyId).toBe(true);
    expect(retained.secretAccessKey === identity.secretAccessKey).toBe(true);
    await chmod(config, 0o644);
    await expect(loadIdentity(directory).then(() => true)).rejects.toThrow('private S3 lab file');
    await chmod(config, 0o600);
    const source = await readFile(config, 'utf8');
    await writeFile(config, source.replace('List:', 'Admin:'));
    await expect(prepareIdentity(directory, false).then(() => true)).rejects.toThrow(
      'credential format'
    );
    await writeFile(config, source);
    await rename(config, config + '.saved');
    await symlink(config + '.saved', config);
    await expect(loadIdentity(directory).then(() => true)).rejects.toThrow();
    await expect(prepareIdentity(directory, false).then(() => true)).rejects.toThrow();
    await rename(config + '.saved', config);
    expect((await loadIdentity(directory)).secretAccessKey === identity.secretAccessKey).toBe(true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('refuses remote, privileged or extra addresses before a lab request', () => {
  expect(labPort('127.0.0.1:49153')).toBe(49153);
  for (const address of [
    undefined,
    '127.0.0.1:443',
    '0.0.0.0:49153',
    '127.0.0.1:65536',
    'localhost:12345',
    '127.0.0.1:49153\n[::]:49153',
    '127.0.0.1:49153/query',
  ])
    expect(() => labPort(address)).toThrow('loopback');
});
