import { setImmediate as nextTurn } from 'node:timers/promises';
import { RENDER_JOBS_PROTOCOL } from '@sniptale/runtime-contracts/video/render-jobs';
import { renderHttpsOriginSchema } from '@sniptale/runtime-contracts/video/render-server';
import { startRenderHost } from './render-host.mjs';

const usage =
  'sniptale-editor render-server [--port N]\n' +
  'sniptale-editor render-server --port N --https-origin https://host[:port]\n' +
  'Run the server on 127.0.0.1 in the foreground. Use a port from 1024 to 65535.\n' +
  'Only local mode can omit --port to let the OS select a port.\n' +
  'HTTPS requires a canonical origin without a trailing slash and a trusted TLS proxy.\n' +
  'Set SNIPTALE_RENDER_PROXY_TOKEN to 64 random lowercase hex digits for HTTPS.\n' +
  'On the TLS listener, the proxy must overwrite X-Sniptale-Render-Proxy with that secret\n' +
  'and set Host to the canonical hostname and optional port of the HTTPS origin.\n' +
  'Compare the extension ID and code in the terminal and extension. Check the HTTPS origin too.\n';

function parsePort(value) {
  if (typeof value === 'string' && value.startsWith('--')) throw new Error('invalid-input');
  if (typeof value !== 'string' || !/^[1-9][0-9]{3,4}$/.test(value))
    throw new Error('invalid-port');
  const port = Number(value);
  if (port < 1024 || port > 65535) throw new Error('invalid-port');
  return port;
}

function httpsOptions(port, origin) {
  const parsed = renderHttpsOriginSchema.safeParse(origin);
  if (!parsed.success || parsed.data !== origin) throw new Error('invalid-input');
  return { port: parsePort(port), httpsOrigin: parsed.data };
}

function parseOptions(argv) {
  if (!Array.isArray(argv)) throw new Error('invalid-input');
  if (argv.length === 0) return { port: 0 };
  const [first, value, second, other] = argv;
  if (argv.length === 2 && first === '--port') return { port: parsePort(value) };
  if (argv.length === 4) {
    if (first === '--port' && second === '--https-origin') return httpsOptions(value, other);
    if (first === '--https-origin' && second === '--port') return httpsOptions(other, value);
  }
  throw new Error('invalid-input');
}

function takeProxy(env, httpsOrigin) {
  const token = httpsOrigin ? env.SNIPTALE_RENDER_PROXY_TOKEN : undefined;
  // Even the local host can start a browser that inherits this environment.
  delete env.SNIPTALE_RENDER_PROXY_TOKEN;
  if (!httpsOrigin) return {};
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token))
    throw new Error('render-startup-failed');
  return { proxy: { httpsOrigin, token } };
}

async function writeOutput(stream, text) {
  const done = Promise.withResolvers();
  const fail = () => done.resolve(false);
  stream.once('error', fail);
  stream.once('close', fail);
  try {
    stream.write(text, (error) => {
      // A failed write can notify its callback before the stream emits the error.
      if (error) setImmediate(fail);
      else done.resolve(true);
    });
    if (!(await done.promise)) throw new Error('render-startup-failed');
  } finally {
    stream.off('error', fail);
    stream.off('close', fail);
  }
}

function validQuestion(request) {
  if (!request || typeof request !== 'object') return false;
  const { extensionId, comparison, expiresAt, signal } = request;
  return (
    typeof extensionId === 'string' &&
    /^[a-p]{32}$/.test(extensionId) &&
    typeof comparison === 'string' &&
    /^[A-F0-9]{16}$/.test(comparison) &&
    Number.isSafeInteger(expiresAt) &&
    signal instanceof AbortSignal &&
    !signal.aborted
  );
}

function live(input, output) {
  return (
    input.isTTY === true &&
    output.isTTY === true &&
    input.readable &&
    output.writable &&
    !input.destroyed &&
    !output.destroyed
  );
}

// A terminal can keep an unfinished line in its driver after an earlier question ended.
// Expose any queued bytes before showing the prompt. Restore line mode for the answer.
async function prepareInput(input) {
  try {
    input.setRawMode(true);
    if (!input.isRaw) return false;
    input.resume();
    // Entry can be in an I/O callback. Let the poll phase run before accepting input.
    await nextTurn();
    await nextTurn();
  } finally {
    input.setRawMode(false);
  }
  return !input.isRaw;
}

function promptFor(extensionId, comparison, httpsOrigin) {
  const code = comparison.match(/.{4}/g).join(' ');
  const endpoint = httpsOrigin ? `HTTPS origin ${httpsOrigin}\n` : '';
  const fields = httpsOrigin ? 'HTTPS origin, extension ID and code' : 'extension ID and code';
  const count = httpsOrigin ? 'all three' : 'both';
  return (
    `${endpoint}Extension ${extensionId}\nComparison code ${code}\n` +
    `Compare the ${fields} with those in the extension.\n` +
    `Type yes only if ${count} match and you approve this pairing. Press Enter.\n`
  );
}

async function ask({ extensionId, comparison, expiresAt, signal }, input, output, httpsOrigin) {
  const opened = Date.now();
  const remaining = expiresAt - opened;
  if (remaining <= 0 || remaining > 60_000 || signal.aborted || !live(input, output)) return false;
  if (input.isRaw || input.readableFlowing) return false;
  if (input.readableLength) {
    input.read(input.readableLength);
    return false;
  }
  const answer = Promise.withResolvers();
  let stopped = false;
  let shown = false;
  let line = '';
  function refuse() {
    stopped = true;
    answer.resolve(false);
  }
  function receive(chunk) {
    if (!shown || stopped || chunk.length > 5 - line.length) return refuse();
    line += chunk.toString('utf8');
    if (line === 'yes\n' || line === 'yes\r\n') answer.resolve(true);
    else if (!'yes\r\n'.startsWith(line)) refuse();
  }

  const timeout = setTimeout(refuse, remaining);
  try {
    signal.addEventListener('abort', refuse, { once: true });
    input.once('end', refuse);
    input.once('close', refuse);
    input.once('error', refuse);
    output.once('close', refuse);
    output.once('error', refuse);
    input.on('data', receive);
    if (!(await prepareInput(input)) || stopped || signal.aborted || Date.now() >= expiresAt)
      return false;
    output.write(promptFor(extensionId, comparison, httpsOrigin), (error) => {
      if (error) setImmediate(refuse);
      else shown = true;
    });
    const approved = await answer.promise;
    const now = Date.now();
    return (
      approved &&
      !stopped &&
      !signal.aborted &&
      now >= opened &&
      now < expiresAt &&
      live(input, output)
    );
  } finally {
    stopped = true;
    clearTimeout(timeout);
    signal.removeEventListener('abort', refuse);
    input.off('data', receive);
    input.off('end', refuse);
    input.off('close', refuse);
    input.off('error', refuse);
    output.off('close', refuse);
    output.off('error', refuse);
    input.pause();
  }
}

function pairingTerminal(io, httpsOrigin) {
  let active = false;
  return async function confirmPairing(request) {
    if (active || !validQuestion(request)) return false;
    active = true;
    try {
      return await ask(request, io.stdin, io.stderr, httpsOrigin);
    } catch {
      return false;
    } finally {
      active = false;
    }
  };
}

// A caller can print this error. Keep private causes and paths inside the host.
function publicStartupError(error) {
  const code = error instanceof Error ? error.message : '';
  const known = ['invalid-input', 'invalid-port', 'render-port-in-use', 'render-storage-in-use'];
  return new Error(known.includes(code) ? code : 'render-startup-failed');
}

/** Run only the standalone foreground command. The service owns revocation and trust. */
export async function runRenderCommand(
  argv,
  createRenderService,
  { io = process, startHost = startRenderHost, env = process.env } = {}
) {
  let host;
  try {
    if (Array.isArray(argv) && argv.length === 1 && argv[0] === '--help') {
      await writeOutput(io.stdout, usage);
      return;
    }
    const { port, httpsOrigin } = parseOptions(argv);
    const endpoint = httpsOrigin ? { httpsOrigin } : {};
    const confirmPairing = pairingTerminal(io, httpsOrigin);
    host = await startHost({
      port,
      ...takeProxy(env, httpsOrigin),
      createRenderService: ({ storage, engine, httpsOrigin: origin }) => {
        if (origin !== httpsOrigin) throw new Error('render-startup-failed');
        return createRenderService({ storage, engine, confirmPairing, ...endpoint });
      },
    });
    await writeOutput(
      io.stdout,
      JSON.stringify({
        ready: true,
        command: 'render-server',
        host: '127.0.0.1',
        port: host.port,
        ...endpoint,
        protocol: RENDER_JOBS_PROTOCOL,
        pid: process.pid,
      }) + '\n'
    );
    return host;
  } catch (error) {
    if (host)
      await Promise.resolve()
        .then(() => host.close())
        .catch(() => undefined);
    throw publicStartupError(error);
  }
}
