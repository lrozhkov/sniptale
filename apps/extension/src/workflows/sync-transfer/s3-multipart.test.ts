// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import type {
  MultipartJournal,
  MultipartProgress,
} from '../../composition/persistence/remote-connection/multipart';
import { SyncRemoteError, SyncUploadCancelled } from './remote-store';
import { MULTIPART_BYTES, uploadS3Parts } from './s3-multipart';
import type { S3Transport } from './s3-transport';

const key = 'Files/attempt/movie.mp4';
const full = 'prefix/' + key;
const target = '<Bucket>sample</Bucket><Key>' + full + '</Key>';
const upload = target + '<UploadId>upload+/=</UploadId>';
const complete =
  '<CompleteMultipartUploadResult>' +
  target +
  '<ETag>"object"</ETag></CompleteMultipartUploadResult>';
const width = 8 * 1024 * 1024;
const body = new Blob([new Uint8Array(MULTIPART_BYTES + 14)]);
const initial = { remoteKey: key, uploadId: 'upload+/=', parts: ['"1"'] };
const parts = (marker: number, part: number, more: boolean) =>
  '<ListPartsResult>' +
  upload +
  '<PartNumberMarker>' +
  marker +
  '</PartNumberMarker>' +
  '<IsTruncated>' +
  more +
  '</IsTruncated><NextPartNumberMarker>' +
  part +
  '</NextPartNumberMarker>' +
  '<Part><PartNumber>' +
  part +
  '</PartNumber><ETag>"' +
  part +
  '"</ETag><Size>' +
  width +
  '</Size></Part></ListPartsResult>';

function setup(prior: MultipartProgress | null = null) {
  let progress = prior;
  const journal: MultipartJournal = {
    read: async () => structuredClone(progress),
    commit: async (old, next) => {
      expect(old).toEqual(progress);
      progress = structuredClone(next);
    },
  };
  const send = vi.fn<S3Transport['send']>(async (command) => {
    switch (command.kind) {
      case 'initiate':
        return {
          response: new Response(
            '<InitiateMultipartUploadResult>' + upload + '</InitiateMultipartUploadResult>'
          ),
          full,
        };
      case 'parts':
        return {
          response: new Response(parts(command.after, command.after + 1, command.after === 0)),
          full,
        };
      case 'part':
        return {
          response: new Response(null, { headers: { ETag: '"' + command.partNumber + '"' } }),
          full,
        };
      case 'complete':
        return { response: new Response(complete), full };
      case 'abort':
        return { response: new Response(null, { status: 204 }), full };
      default:
        throw new Error('Unexpected operation');
    }
  });
  const verify = vi.fn(async () => undefined);
  const controller = new AbortController();
  const run = () =>
    uploadS3Parts(
      { bucket: 'sample', root: 'prefix/', send },
      journal,
      key,
      body,
      controller.signal,
      verify
    );
  return {
    run,
    send,
    verify,
    controller,
    saved: () => progress,
    commands: () => send.mock.calls.map(([item]) => item.kind),
  };
}

it('resumes only acknowledged parts for the same frozen upload', async () => {
  const f = setup(initial);
  await f.run();
  expect(f.commands()).toEqual(['parts', 'parts', 'part', 'part', 'complete']);
  const calls = f.send.mock.calls.map(([command]) => command);
  expect(calls[1]).toMatchObject({ after: 1, uploadId: initial.uploadId });
  expect(calls[2]).toMatchObject({ partNumber: 2, body: { size: width } });
  expect(calls[3]).toMatchObject({ partNumber: 3, body: { size: 14 } });
  const completion = calls[4];
  if (completion?.kind !== 'complete') throw new Error('Missing completion');
  expect(await completion.body.text()).toBe(
    '<CompleteMultipartUpload>' +
      [1, 2, 3]
        .map((n) => '<Part><PartNumber>' + n + '</PartNumber><ETag>"' + n + '"</ETag></Part>')
        .join('') +
      '</CompleteMultipartUpload>'
  );
  expect(f.saved()).toBeNull();
  expect(f.verify).not.toHaveBeenCalled();
});
it('checks ambiguous completion and aborts only its own failed upload', async () => {
  const f = setup();
  const issue = f.send.getMockImplementation()!;
  f.send.mockImplementation(async (command, signal) => {
    if (command.kind === 'complete') throw new SyncRemoteError('transport');
    return issue(command, signal);
  });
  await f.run();
  expect(f.commands()).toEqual(['initiate', 'part', 'part', 'part', 'complete']);
  expect(f.verify).toHaveBeenCalledOnce();
  expect(f.saved()).toBeNull();

  const conflict = setup(initial);
  conflict.send.mockResolvedValueOnce({
    full,
    response: new Response(parts(0, 1, false).replace('"1"', '"changed"')),
  });
  await expect(conflict.run()).rejects.toMatchObject({ code: 'invalid-response' });
  expect(conflict.commands()).toEqual(['parts', 'abort']);
  expect(conflict.send.mock.calls[1]?.[0]).toEqual({
    kind: 'abort',
    key,
    uploadId: initial.uploadId,
  });
  expect(conflict.saved()).toBeNull();
});
it('keeps progress after a lost part acknowledgement and never settles a failed 200 completion', async () => {
  const f = setup();
  const issue = f.send.getMockImplementation()!;
  let lost = true;
  f.send.mockImplementation(async (command, signal) => {
    if (command.kind === 'part' && command.partNumber === 2 && lost) {
      lost = false;
      throw new SyncRemoteError('transport');
    }
    if (command.kind === 'complete')
      return { full, response: new Response('<Error><Code>InternalError</Code></Error>') };
    return issue(command, signal);
  });
  f.verify.mockRejectedValue(new SyncRemoteError('missing'));
  await expect(f.run()).rejects.toMatchObject({ code: 'transport' });
  expect(f.saved()).toEqual(initial);
  await expect(f.run()).rejects.toMatchObject({ code: 'temporary' });
  expect(f.verify).toHaveBeenCalledOnce();
  expect(f.saved()?.parts).toEqual(['"1"', '"2"', '"3"']);
  expect(f.commands().filter((name) => name === 'initiate')).toHaveLength(1);
});
it.each(['authentication', 'access-denied', 'secrets-locked', 'cancelled', 'temporary'] as const)(
  'preserves the journal without cleanup after %s',
  async (code) => {
    const f = setup(initial);
    f.send.mockRejectedValueOnce(new SyncRemoteError(code));
    await expect(f.run()).rejects.toMatchObject({ code });
    expect(f.commands()).toEqual(['parts']);
    expect(f.saved()).toEqual(initial);
    expect(f.verify).not.toHaveBeenCalled();
  }
);
it('reconciles an expired upload by exact object read or lets the next attempt start fresh', async () => {
  for (const exists of [true, false]) {
    const f = setup(initial);
    f.send.mockRejectedValueOnce(new SyncRemoteError('missing'));
    if (!exists) f.verify.mockRejectedValueOnce(new SyncRemoteError('missing'));
    if (exists) await f.run();
    else await expect(f.run()).rejects.toMatchObject({ code: 'missing' });
    expect(f.verify).toHaveBeenCalledOnce();
    expect(f.saved()).toBeNull();
    expect(f.commands()).toEqual(['parts']);
  }
});

it('releases only the current multipart upload on explicit cancellation while access remains', async () => {
  for (const granted of [true, false]) {
    const f = setup(initial);
    f.send.mockRejectedValueOnce(new SyncUploadCancelled());
    if (!granted) f.send.mockRejectedValueOnce(new SyncRemoteError('access-denied'));
    await expect(f.run()).rejects.toMatchObject({ code: 'cancelled' });
    expect(f.commands()).toEqual(['parts', 'abort']);
    expect(f.saved()).toEqual(granted ? null : initial);
    expect(f.verify).not.toHaveBeenCalled();
  }
});
