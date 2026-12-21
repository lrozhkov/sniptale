import { randomUUID } from 'node:crypto';

// Only the same-origin Settings document receives a one-use challenge.
// The resulting grant is valid on one authenticated socket and one project opening.
export function settingsAccess(now = Date.now) {
  const challenges = new Map();
  const grants = new WeakMap();
  function challenge(req) {
    if (
      req.headers['sec-fetch-site'] !== 'same-origin' ||
      req.headers['sec-fetch-dest'] !== 'iframe'
    )
      throw Error('denied');
    for (const [id, expires] of challenges) if (expires <= now()) challenges.delete(id);
    if (challenges.size >= 32) throw Error('busy');
    const id = randomUUID();
    challenges.set(id, now() + 30000);
    return id;
  }
  function enter(socket, generation, challenge) {
    const expires = challenges.get(challenge);
    if (!challenges.delete(challenge) || expires <= now() || socket.readyState !== 1)
      throw Error('denied');
    const token = randomUUID();
    grants.set(socket, { token, generation, expires: now() + 15 * 60 * 1000 });
    return token;
  }
  function allowed(socket, generation, token) {
    const entry = grants.get(socket);
    return (
      !!entry &&
      entry.generation === generation &&
      entry.token === token &&
      entry.expires > now() &&
      socket.readyState === 1
    );
  }
  function revoke(socket, token) {
    if (token === undefined || grants.get(socket)?.token === token) grants.delete(socket);
  }
  return { challenge, enter, allowed, revoke };
}

export function needsSettings(packet) {
  const body = packet.type === 'read' ? packet.query : packet.change;
  if (!body) return false;
  if (body.kind === 'journal' || body.kind === 'journal-file') return true;
  if (body.kind === 'configure' || body.kind === 'ai-query')
    return body.input?.action !== 'ai' || body.input?.settings !== false;
  return body.kind === 'effect' || (body.kind === 'upload' && body.purpose === 'effect');
}
