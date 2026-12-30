import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  managedPreparationSchema,
  managedMp4Profile,
  sizeMp4Profile,
  sizeProbeSchema,
  sizeOpeningSchema,
  renderBlockFits,
  renderReceiptSchema,
  matchesRenderReceipt,
} from '@sniptale/runtime-contracts/video/render-jobs';
import {
  serverOffer,
  serverMp4Offer,
  serverSizeOffer,
  renderServerLimits,
} from '@sniptale/runtime-contracts/video/render-server';
import { decodeRenderBytes, encodeRenderBytes } from '@sniptale/platform/security/render-link';
import { openRenderDatabase } from './render-storage.mjs';
import { probeSize, renderSnapshot } from './render-job.mjs';

const day = 86_400_000;
const digest = (data) => createHash('sha256').update(data).digest('hex');
const failure = (code) => ({ op: 'error', code, retryable: code === 'busy' });
function storedPreparation(row) {
  const value = JSON.parse(row.preparation);
  return value.op === 'prepare'
    ? { prepare: managedPreparationSchema.parse(value) }
    : sizeOpeningSchema.parse(value);
}

function mp4Offer(input) {
  if (input.plan.profileId === sizeMp4Profile.id) return serverSizeOffer;
  return input.plan.profileId === managedMp4Profile.id ? serverMp4Offer : undefined;
}
const objects = (prepare) => [prepare.snapshot.recipe, prepare.snapshot.resources[0]];

function state(row) {
  const { phase, jobId, sequence } = row;
  if (phase === 'expired') return failure('expired');
  if (phase === 'released' || phase === 'acknowledged') return failure('stale');
  const view = { phase, jobId, sequence, progressPermille: phase === 'running' ? 250 : 0 };
  if (phase === 'ready') {
    view.progressPermille = 1000;
    view.result = renderReceiptSchema.parse(JSON.parse(row.receipt));
    view.expiresAtEpochMs = row.expires;
  }
  if (phase === 'failed') view.code = 'failed';
  return { op: 'state', state: view };
}

/** The host lock admits one writer, including restart recovery before the first pairing. */
export function createRenderState({ storage, engine, now = Date.now, run = renderSnapshot }) {
  const db = openRenderDatabase(storage);
  const grants = new Map();
  let active;
  let closed = false;
  let checking;
  let encoder;
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const update = (sql, ...args) => db.prepare(sql).run(...args);
  function atomic(write) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = write();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function clearMp4() {
    checking?.abort();
    encoder = undefined;
  }

  // A probe reserves one explicit MP4 profile for one session and at most one job.
  async function checkMp4(access, signal, deadline, until, size) {
    const denied = { op: 'denied' };
    if (closed || checking || active || signal.aborted || now() >= Math.min(deadline, until))
      return denied;
    const op = size ? 'size-v1' : 'mp4-v1';
    const offer = size ? serverSizeOffer : serverMp4Offer;
    const probe = size && sizeProbeSchema.parse({ ...size, op: 'probe-size' });
    if (encoder?.jobId && canEncode(access, encoder.jobId) && sameProbe(probe))
      return { op, expiresAt: encoder.expiresAt, offer };
    encoder = undefined;
    const controller = new AbortController();
    checking = controller;
    const check = AbortSignal.any([signal, controller.signal]);
    try {
      let encode;
      if (probe) {
        await probeSize(engine, probe, check);
      } else {
        const result = await engine.probeSystemMp4(check);
        if (result.status !== 'verified' || typeof result.encode !== 'function') return denied;
        encode = result.encode;
      }
      const time = now();
      if (check.aborted || time >= Math.min(deadline, until) || active) return denied;
      const expiresAt = Math.min(until, time + renderServerLimits.mp4Ms);
      encoder = { access, expiresAt, encode, probe };
      return { op, expiresAt, offer };
    } catch {
      return denied;
    } finally {
      checking = undefined;
    }
  }

  function sameProbe(probe) {
    return JSON.stringify(encoder?.probe) === JSON.stringify(probe);
  }

  function canEncode(access, jobId) {
    return encoder?.access === access && now() < encoder.expiresAt && encoder.jobId === jobId;
  }

  function discard(jobId, phase, until = now() + 7 * day) {
    if (encoder?.jobId === jobId || checking) clearMp4();
    for (const [ticket, grant] of grants) if (grant.jobId === jobId) grants.delete(ticket);
    update('DELETE FROM blocks WHERE jobId=?', jobId);
    update(
      `UPDATE jobs SET phase=?, expires=?, sequence=sequence+1, preparation=NULL, output=NULL,
      receipt=CASE WHEN ?='acknowledged' THEN receipt ELSE NULL END WHERE jobId=?`,
      phase,
      until,
      phase,
      jobId
    );
  }
  function collect() {
    const time = now();
    for (const [ticket, grant] of grants) if (grant.expiresAtEpochMs <= time) grants.delete(ticket);
    if (encoder && encoder.expiresAt <= time) encoder = undefined;
    const expired = db.prepare('SELECT jobId,phase,expires FROM jobs WHERE expires<=?').all(time);
    if (!expired.length) return;
    atomic(() => {
      for (const row of expired) {
        if (row.jobId === active?.jobId) active.controller.abort();
        if (['preparing', 'running', 'ready'].includes(row.phase)) {
          discard(row.jobId, 'expired', row.expires + 7 * day);
        }
      }
      update('DELETE FROM jobs WHERE expires<=?', time);
    });
  }

  let serverId;
  try {
    db.exec(`PRAGMA secure_delete=ON;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS instance (id INTEGER PRIMARY KEY, serverId TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs (
        jobId TEXT PRIMARY KEY, owner TEXT NOT NULL, requestKey TEXT NOT NULL,
        fingerprint TEXT NOT NULL, preparation TEXT, phase TEXT NOT NULL, sequence INTEGER NOT NULL,
        receipt TEXT, output BLOB, expires INTEGER NOT NULL, UNIQUE(owner,requestKey)
      );
      CREATE TABLE IF NOT EXISTS blocks (
        jobId TEXT NOT NULL, sha TEXT NOT NULL, pos INTEGER NOT NULL, data BLOB NOT NULL,
        PRIMARY KEY(jobId,sha,pos)
      );`);
    update('INSERT OR IGNORE INTO instance VALUES (1,?)', randomUUID());
    serverId = get('SELECT serverId FROM instance WHERE id=1').serverId;
    collect();
    atomic(() => {
      for (const row of db.prepare("SELECT jobId FROM jobs WHERE phase='running'").all())
        discard(row.jobId, 'failed');
    });
  } catch (error) {
    db.close();
    throw error;
  }

  const cleanup = setInterval(() => {
    try {
      collect();
    } catch {
      active?.controller.abort();
    }
  }, 30_000);
  cleanup.unref();

  const fetchJob = (owner, jobId) =>
    get(
      'SELECT jobId,phase,sequence,expires,preparation,receipt FROM jobs WHERE owner=? AND jobId=?',
      owner,
      jobId
    );
  const offset = (jobId, sha) =>
    get(
      'SELECT coalesce(sum(length(data)),0) AS size FROM blocks WHERE jobId=? AND sha=?',
      jobId,
      sha
    ).size;

  function prepare(access, input, bitrate) {
    const { owner } = access;
    const sized = input.plan.profileId === sizeMp4Profile.id;
    if (!sized && bitrate !== undefined) return failure('unsupported');
    const parsed = sized
      ? sizeOpeningSchema.safeParse({ prepare: input, bitrate })
      : managedPreparationSchema.safeParse(input);
    if (!parsed.success) return failure('unsupported');
    const json = JSON.stringify(parsed.data);
    const fingerprint = digest(json);
    const { key } = input;
    const existing = get(
      'SELECT jobId,fingerprint,phase FROM jobs WHERE owner=? AND requestKey=?',
      owner,
      key
    );
    if (existing && existing.fingerprint !== fingerprint) return failure('conflict');
    if (existing?.phase === 'expired') return failure('expired');
    if (existing && !['preparing', 'running', 'ready'].includes(existing.phase))
      return failure('stale');
    const binding = mp4Offer(input) && (!existing || existing.phase === 'preparing');
    if (binding) {
      const probe = sized
        ? sizeProbeSchema.parse({ op: 'probe-size', plan: input.plan, bitrate })
        : undefined;
      if (
        !sameProbe(probe) ||
        (!canEncode(access, undefined) && !canEncode(access, existing?.jobId))
      )
        return failure('unsupported');
    }
    const jobId = existing?.jobId ?? randomUUID();
    if (!existing) {
      if (active || get("SELECT 1 FROM jobs WHERE phase IN ('preparing','running','ready')"))
        return failure('busy');
      if (get('SELECT count(*) AS total FROM jobs').total >= 4096) return failure('quota');
      update(
        `INSERT INTO jobs (jobId,owner,requestKey,fingerprint,preparation,phase,sequence,expires)
        VALUES (?,?,?,?,?,'preparing',0,?)`,
        jobId,
        owner,
        key,
        fingerprint,
        json,
        now() + day
      );
    }
    if (binding) encoder.jobId = jobId;
    const missing = [];
    if (!existing || existing.phase === 'preparing') {
      for (const object of objects(input)) {
        const pos = offset(jobId, object.sha256);
        if (pos < object.bytes) missing.push({ sha256: object.sha256, offset: pos });
      }
    }
    return { op: 'prepared', key, jobId, missing };
  }

  function grant(access, row, request) {
    const { jobId, direction, sha256, length } = request;
    let object;
    let admission;
    if (direction === 'upload' && row.phase === 'preparing') {
      const { prepare: input } = storedPreparation(row);
      if (mp4Offer(input)) {
        if (!canEncode(access, jobId)) return failure('unsupported');
        admission = encoder;
      }
      object = objects(input).find((item) => item.sha256 === sha256);
      if (request.offset !== offset(jobId, sha256)) return failure('stale');
    } else if (direction === 'download' && row.phase === 'ready') {
      object = renderReceiptSchema.parse(JSON.parse(row.receipt));
    }
    if (
      !object ||
      !renderBlockFits(request, object, serverOffer) ||
      length !== Math.min(serverOffer.maxChunkBytes, object.bytes - request.offset)
    )
      return failure('invalid');
    if (grants.size >= 64) return failure('busy');
    const ticket = randomBytes(32).toString('base64url');
    const expiresAtEpochMs = Math.min(row.expires, now() + renderServerLimits.messageMs);
    grants.set(ticket, { ...request, access, expiresAtEpochMs, admission });
    return { ...request, op: 'granted', ticket, expiresAtEpochMs, port: access.port };
  }

  function block(access, body) {
    const item = grants.get(body.ticket);
    if (!item || item.access !== access || item.direction !== body.op) return { op: 'denied' };
    grants.delete(body.ticket);
    const { jobId, sha256, length } = item;
    const row = fetchJob(access.owner, jobId);
    if (!row || item.expiresAtEpochMs <= now()) return { op: 'denied' };
    if (body.op === 'download' && row.phase === 'ready') {
      const data = get(
        'SELECT substr(output,?,?) AS bytes FROM jobs WHERE jobId=?',
        item.offset + 1,
        length,
        jobId
      ).bytes;
      if (data.length !== length) return { op: 'denied' };
      return { op: 'block', bytes: encodeRenderBytes(data), digest: digest(data) };
    }
    if (item.admission && (item.admission !== encoder || !canEncode(access, jobId)))
      return { op: 'denied' };
    if (body.op !== 'upload' || row.phase !== 'preparing' || offset(jobId, sha256) !== item.offset)
      return { op: 'denied' };
    const data = decodeRenderBytes(body.bytes);
    if (data.length !== length || digest(data) !== body.digest) return { op: 'denied' };
    update('INSERT INTO blocks VALUES (?,?,?,?)', jobId, sha256, item.offset, data);
    return { op: 'stored' };
  }

  function start(access, row) {
    const { owner } = access;
    if (row.phase !== 'preparing') return state(row);
    if (active) return failure('busy');
    const { jobId } = row;
    const stored = storedPreparation(row);
    const input = stored.prepare;
    const mp4 = mp4Offer(input);
    if (mp4 && (!canEncode(access, jobId) || encoder.probe?.bitrate !== stored.bitrate))
      return failure('unsupported');
    const data = objects(input).map(({ sha256 }) =>
      Buffer.concat(
        db
          .prepare('SELECT data FROM blocks WHERE jobId=? AND sha=? ORDER BY pos')
          .all(jobId, sha256)
          .map((part) => part.data)
      )
    );
    if (objects(input).some((item, index) => data[index].length !== item.bytes))
      return failure('missing');
    if (objects(input).some((item, index) => digest(data[index]) !== item.sha256)) {
      atomic(() => discard(jobId, 'failed'));
      return failure('integrity');
    }
    atomic(() => {
      update('DELETE FROM blocks WHERE jobId=?', jobId);
      update(
        "UPDATE jobs SET phase='running', sequence=sequence+1, preparation=NULL WHERE jobId=?",
        jobId
      );
    });
    const controller = new AbortController();
    const encode = mp4 ? encoder.encode : undefined;
    clearMp4();
    const operation = { jobId, controller };
    active = operation;
    const timer = setTimeout(() => controller.abort(), 180_000);
    const current = () =>
      !closed && active === operation && fetchJob(owner, jobId)?.phase === 'running';
    operation.done = Promise.resolve()
      .then(() => {
        controller.signal.throwIfAborted();
        return run(
          engine,
          { ...stored, recipe: data[0], source: data[1] },
          controller.signal,
          encode
        );
      })
      .then(({ receipt, data: output }) => {
        if (!current()) return;
        controller.signal.throwIfAborted();
        const result = renderReceiptSchema.parse(receipt);
        if (
          !matchesRenderReceipt(mp4 ?? serverOffer, input, result) ||
          output.length !== result.bytes ||
          digest(output) !== result.sha256
        )
          throw new Error('invalid-result');
        update(
          `UPDATE jobs SET phase='ready', sequence=sequence+1, receipt=?, output=?, expires=?
          WHERE jobId=?`,
          JSON.stringify(result),
          output,
          now() + day,
          jobId
        );
      })
      .catch(() => {
        if (current()) atomic(() => discard(jobId, 'failed'));
      })
      .finally(() => {
        clearTimeout(timer);
        if (active === operation) active = undefined;
      });
    void operation.done.catch(() => controller.abort());
    return state(fetchJob(owner, jobId));
  }

  function command(access, request, bitrate) {
    const { owner } = access;
    if (request.op === 'capabilities') return { op: 'capabilities', offer: serverOffer };
    if (request.op === 'prepare') return prepare(access, request, bitrate);
    const { jobId } = request;
    const row = fetchJob(owner, jobId);
    if (!row) return failure('missing');
    switch (request.op) {
      case 'grant':
        return grant(access, row, request);
      case 'start':
        return start(access, row);
      case 'status':
        return state(row);
      case 'cancel':
        if (row.phase === 'cancelled') return state(row);
        if (!['preparing', 'running', 'ready'].includes(row.phase)) return failure('stale');
        if (active?.jobId === jobId) active.controller.abort();
        atomic(() => discard(jobId, 'cancelled'));
        return state(fetchJob(owner, jobId));
      case 'ack': {
        if (!['ready', 'acknowledged'].includes(row.phase)) return failure('stale');
        const result = renderReceiptSchema.parse(JSON.parse(row.receipt));
        if (!request.durable || result.sha256 !== request.sha256 || result.bytes !== request.bytes)
          return failure('integrity');
        if (row.phase === 'ready') atomic(() => discard(jobId, 'acknowledged'));
        return { op: 'acknowledged', jobId };
      }
      case 'release':
        if (!['cancelled', 'acknowledged', 'released'].includes(row.phase)) return failure('stale');
        if (row.phase !== 'released') atomic(() => discard(jobId, 'released', row.expires));
        return { op: 'released', jobId };
      default:
        return failure('invalid');
    }
  }

  return {
    serverId,
    checkMp4,
    exchange(access, body) {
      if (closed) throw new Error('closed');
      collect();
      if (body.op !== 'command') return block(access, body);
      const { message } = body;
      if (message.connectionId !== access.connectionId) throw new Error('denied');
      return {
        op: 'reply',
        message: {
          protocol: message.protocol,
          protocolVersion: message.protocolVersion,
          requestId: message.requestId,
          connectionId: access.connectionId,
          type: 'app.render.reply',
          reply: command(access, message.request, body.bitrate),
        },
      };
    },
    revoke(access) {
      if (closed) return;
      clearMp4();
      for (const [ticket, grant] of grants) if (grant.access === access) grants.delete(ticket);
      atomic(() => {
        for (const { jobId } of db
          .prepare(
            "SELECT jobId FROM jobs WHERE owner=? AND phase IN ('preparing','running','ready')"
          )
          .all(access.owner)) {
          if (jobId === active?.jobId) active.controller.abort();
          discard(jobId, 'cancelled');
        }
      });
    },
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(cleanup);
      clearMp4();
      grants.clear();
      active?.controller.abort();
      try {
        await active?.done;
      } finally {
        db.close();
      }
    },
  };
}
