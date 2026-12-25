import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { createTempRoot } from '../../test-support/test-helpers';
import { sanitizeBoundedConsoleTail, sanitizeLogText } from './sanitize.mjs';
import { appendBoundedLog, writeJsonAtomic } from './storage.mjs';

describe('observability log sanitization', () => {
  it('sanitizes paths, credentials, tokens, control codes and ANSI sequences', () => {
    const source = [
      '\u001b[31mfailed\u001b[0m',
      'Authorization: Bearer private-bearer',
      'Proxy-Authorization: Basic private-proxy',
      'Cookie: session=private-cookie',
      'Set-Cookie: refresh=private-refresh; Secure',
      'api_key=private-key',
      '{"apiKey":"json-private-key","Authorization":"Bearer json-bearer"}',
      '{\n  "clientSecret": "json-client-secret",\n  "refreshToken": "json-refresh-token"\n}',
      'https://user:password@example.test/path?token=private-query',
      'https://example.test/object?X-Amz-Signature=private-signature&x-amz-credential=private-credential',
      'github_pat_abcdefghijklmnopqrstuvwxyz123456',
      '/home/alice/work/file.ts',
      'C:\\Users\\Alice\\private.txt',
      '\u0000',
    ].join('\n');
    const sanitized = sanitizeLogText(source, { repositoryRoot: '/repo' });

    expect(sanitized).toContain('Authorization: <redacted>');
    expect(sanitized).toContain('Proxy-Authorization: <redacted>');
    expect(sanitized).toContain('Cookie: <redacted>');
    expect(sanitized).toContain('Set-Cookie: <redacted>');
    expect(sanitized).toContain('api_key=<redacted>');
    expect(sanitized).not.toMatch(/private|password|Alice|alice|json-bearer/u);
    expect(sanitized).not.toContain('\u001b');
    expect(sanitized).not.toContain('\u0000');
  });

  it('replaces short repository roots only on path boundaries', () => {
    const sanitized = sanitizeLogText(
      '/work/apps/extension/src/workflows/session.test.ts and apps/extension/src/workflows/session.test.ts',
      { repositoryRoot: '/work' }
    );

    expect(sanitized).toBe(
      '<repo>/apps/extension/src/workflows/session.test.ts and apps/extension/src/workflows/session.test.ts'
    );
  });

  it('redacts checkout paths in prose and attached compiler arguments', () => {
    const repositoryRoot = '/mnt/team/private-repo';
    const log =
      `Working directory ${repositoryRoot}. CFLAGS=-I${repositoryRoot}/src ` +
      `-isystem${repositoryRoot}/include ${repositoryRoot}.backup`;

    expect(sanitizeLogText(log, { repositoryRoot })).toBe(
      'Working directory <repo>. CFLAGS=-I<repo>/src -isystem<repo>/include /mnt/team/private-repo.backup'
    );
  });

  it('preserves sibling and relative paths that resemble checkout paths', () => {
    const log =
      '/work./src /work.Δ/src /work.~1~/src src/lib-I/work/file.ts .github/workflows/build=-I/work/check.yml';
    expect(sanitizeLogText(log, { repositoryRoot: '/work' })).toBe(log);
  });

  it('keeps the checkout-relative location when the root contains a registered value', () => {
    const repositoryRoot = '/mnt/team/qa-user/private-repo';
    expect(
      sanitizeLogText(`${repositoryRoot}/file.ts`, {
        repositoryRoot,
        sensitiveValues: ['qa-user'],
      })
    ).toBe('<repo>/file.ts');
  });

  it('redacts registered values that contain a checkout path', () => {
    const repositoryRoot = '/mnt/team/private-repo';
    const subject = `Private subject at ${repositoryRoot}.`;
    const log = `[main 1234567] ${subject}\nAuthorization: Bearer private-bearer`;

    expect(sanitizeLogText(log, { repositoryRoot, sensitiveValues: [subject, 'Bearer'] })).toBe(
      '[main 1234567] <redacted>\nAuthorization: <redacted>'
    );
  });

  it('redacts a registered value that crosses the checkout boundary', () => {
    expect(
      sanitizeLogText('/mnt/team/private-repo/file.ts', {
        repositoryRoot: '/mnt/team/private-repo',
        sensitiveValues: ['private-repo/file'],
      })
    ).toBe('<redacted>.ts');
  });

  it('keeps the checkout-relative location when the root resembles a secret assignment', () => {
    const repositoryRoot = '/mnt/team/token=work,private-project';
    expect(sanitizeLogText(`${repositoryRoot}/file.ts`, { repositoryRoot })).toBe('<repo>/file.ts');
  });

  it('redacts compiler output paths and paths in quoted prose', () => {
    expect(
      sanitizeLogText('gcc -o/work/a.out -B/work/bin. Error: "Unable to open /work."', {
        repositoryRoot: '/work',
      })
    ).toBe('gcc -o<repo>/a.out -B<repo>/bin. Error: "Unable to open <repo>."');
  });

  it('keeps surrounding JSON when a quoted secret contains a header', () => {
    expect(
      sanitizeLogText('{"cookie":"Cookie: session=synthetic","file":"src/file.ts"} Cookie: hidden')
    ).toBe('{"cookie":"<redacted>","file":"src/file.ts"} Cookie: <redacted>');
  });

  it('redacts a private home filename after a structured value delimiter', () => {
    expect(
      sanitizeLogText('token=/home/alice/cache,private-file.pem', {
        repositoryRoot: '/work/checkout',
      })
    ).toBe('token=<redacted>');
  });

  it('keeps the sanitized end of bounded failure output', () => {
    const tail = sanitizeBoundedConsoleTail(
      `private-prefix\n${'x'.repeat(200)}\nAssertionError: expected true`,
      { sensitiveValues: ['private-prefix'] },
      96
    );

    expect(Buffer.byteLength(tail)).toBeLessThanOrEqual(96);
    expect(tail).toContain('earlier failure output omitted');
    expect(tail).toContain('AssertionError: expected true');
    expect(tail).not.toContain('private-prefix');
    expect(tail).not.toContain('\ufffd');
  });
});

describe('observability storage', () => {
  it('bounds UTF-8 logs and writes the truncation marker once', () => {
    const root = createTempRoot('qa-observability-log-');
    const logPath = path.join(root, '.tmp/qa-logs/run.log');
    const first = appendBoundedLog(logPath, '🙂'.repeat(100), {
      maximumBytes: 96,
      repositoryRoot: root,
    });
    const second = appendBoundedLog(logPath, 'must-not-be-written', {
      maximumBytes: 96,
      repositoryRoot: root,
    });
    const contents = fs.readFileSync(logPath, 'utf8');

    expect(first.truncated).toBe(true);
    expect(first.byteCount).toBe(Buffer.byteLength(contents));
    expect(first.digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(second.writtenBytes).toBe(0);
    expect(second.digest).toBe(first.digest);
    expect(Buffer.byteLength(contents)).toBeLessThanOrEqual(96);
    expect(contents.match(/log truncated/gu)).toHaveLength(1);
    expect(contents).not.toContain('\ufffd');
  });

  it('replaces JSON records without leaving partial files', () => {
    const root = createTempRoot('qa-observability-atomic-');
    const filePath = path.join(root, '.tmp/qa-observability/runs/run.json');
    writeJsonAtomic(filePath, { version: 1 });
    writeJsonAtomic(filePath, { version: 2 });

    expect(JSON.parse(fs.readFileSync(filePath, 'utf8'))).toEqual({ version: 2 });
    expect(fs.readdirSync(path.dirname(filePath))).toEqual(['run.json']);
  });

  it('preserves the prior JSON record and cleans up after rename failure', () => {
    const root = createTempRoot('qa-observability-atomic-json-');
    const filePath = path.join(root, '.tmp/qa-observability/runs/run.json');
    writeJsonAtomic(filePath, { version: 1 });
    const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('injected JSON rename failure');
    });

    expect(() => writeJsonAtomic(filePath, { version: 2 })).toThrow(
      /injected JSON rename failure/u
    );
    rename.mockRestore();
    expect(JSON.parse(fs.readFileSync(filePath, 'utf8'))).toEqual({ version: 1 });
    expect(fs.readdirSync(path.dirname(filePath))).toEqual(['run.json']);
  });

  it('replaces a bounded log atomically and preserves the prior log on rename failure', () => {
    const root = createTempRoot('qa-observability-atomic-log-');
    const logPath = path.join(root, '.tmp/qa-logs/run.log');
    appendBoundedLog(logPath, 'stable\n', { repositoryRoot: root });
    const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('injected rename failure');
    });

    expect(() => appendBoundedLog(logPath, 'partial\n', { repositoryRoot: root })).toThrow(
      /injected rename failure/u
    );
    rename.mockRestore();
    expect(fs.readFileSync(logPath, 'utf8')).toBe('stable\n');
    expect(fs.readdirSync(path.dirname(logPath))).toEqual(['run.log']);
  });
});
