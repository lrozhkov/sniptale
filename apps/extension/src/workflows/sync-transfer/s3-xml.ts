import sax from 'sax';
import { validXmlDeclaration } from './xml-declaration';
import { SyncRemoteError } from './remote-store';

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_NODES = 32000;
const MAX_ATTRIBUTES = 32;
const S3_NAMESPACE = 'http://s3.amazonaws.com/doc/2006-03-01/';

/** A bounded element. Single-valued fields must be leaves and must not repeat. */
export interface S3Xml {
  name: string;
  text: string;
  children: S3Xml[];
}

function invalid(): never {
  throw new SyncRemoteError('invalid-response');
}
function limit(): never {
  throw new SyncRemoteError('metadata-limit');
}

export function field(node: S3Xml, name: string): string | undefined {
  const values = node.children.filter((child) => child.name === name);
  if (values.length > 1 || values[0]?.children.length) invalid();
  return values[0]?.text;
}

export function decimal(value: string | null | undefined): number {
  if (typeof value !== 'string' || !/^\d+$/u.test(value) || !Number.isSafeInteger(Number(value)))
    invalid();
  return Number(value);
}

export function truncated(node: S3Xml): boolean {
  const value = field(node, 'IsTruncated');
  if (value !== 'true' && value !== 'false') invalid();
  return value === 'true';
}

// S3 protocol fields are ASCII element names. Attributes can only declare the S3 namespace.
const XML_NAME = /^[A-Za-z_][A-Za-z0-9._-]*$/u;

/** The stream parser normalizes some invalid tag boundaries and character references.
 * Check the original syntax in the offscreen document only after all resource and DTD guards.
 */
function checkDocumentSyntax(xml: string) {
  const checked = new DOMParser().parseFromString(xml, 'application/xml');
  if (
    checked.doctype ||
    !checked.documentElement ||
    checked.getElementsByTagNameNS('*', 'parsererror').length
  )
    invalid();
}

function xmlTree() {
  const parser = sax.parser(true, { xmlns: true, strictEntities: true });
  const document: S3Xml = { name: '', text: '', children: [] };
  const stack: S3Xml[] = [document];
  let namespace: string | undefined;
  let nodes = 0;
  let markup = 0;
  const blocks: string[] = [];
  const chunks: string[] = [];
  let declaration = false;
  const attributes = new Set<string>();
  parser.ondoctype = parser.onsgmldeclaration = parser.onerror = invalid;
  parser.onprocessinginstruction = ({ name, body }) => {
    if (nodes || declaration || name !== 'xml' || !validXmlDeclaration(body)) invalid();
    declaration = true;
  };
  parser.onopentagstart = () => {
    attributes.clear();
  };
  parser.onattribute = ({ name, local, value }) => {
    if (name === 'xmlns') {
      if (value !== '' && value !== S3_NAMESPACE) invalid();
    } else if (
      name !== 'xmlns:' + local ||
      !XML_NAME.test(local) ||
      value !== S3_NAMESPACE ||
      local === 'xmlns' ||
      local === 'xml'
    )
      invalid();
    if (attributes.has(name)) invalid();
    attributes.add(name);
    if (attributes.size > MAX_ATTRIBUTES) limit();
  };
  parser.onopentag = ({ name, prefix, local, uri }) => {
    if (
      !XML_NAME.test(local) ||
      (prefix && !XML_NAME.test(prefix)) ||
      name !== (prefix ? prefix + ':' + local : local)
    )
      invalid();
    if (++nodes > MAX_NODES || stack.length > 12 || local.length > 128) limit();
    if (stack.length === 1 && document.children.length) invalid();
    namespace ??= uri;
    if ((uri !== '' && uri !== S3_NAMESPACE) || uri !== namespace) invalid();
    const child: S3Xml = { name: local, text: '', children: [] };
    stack.at(-1)!.children.push(child);
    stack.push(child);
  };
  const text = (part: string) => {
    const current = stack.at(-1)!;
    if (current.text.length + part.length > 16384) limit();
    current.text += part;
  };
  parser.ontext = parser.oncdata = text;
  parser.onclosetag = () => {
    if (stack.length < 2) invalid();
    const current = stack.pop()!;
    if (current.children.length && current.text.trim()) invalid();
  };
  return {
    add(chunk: string) {
      for (const char of chunk) {
        const code = char.charCodeAt(0);
        // Allow one pair of tags per node and a declaration. Count comments and CDATA too.
        if (char === '<' && ++markup > MAX_NODES * 2 + 1) limit();
        if (
          (code < 32 && code !== 9 && code !== 10 && code !== 13) ||
          code === 65534 ||
          code === 65535
        )
          invalid();
      }
      parser.write(chunk);
      // In namespace mode sax collects attributes before it emits them at the end of the tag.
      if (parser.tag && Object.keys(parser.tag.attributes).length > MAX_ATTRIBUTES) limit();
      // Keep at most one small group of fragments, including on one-byte network chunks.
      if (chunk) chunks.push(chunk);
      if (chunks.length === 256) {
        blocks.push(chunks.join(''));
        chunks.length = 0;
      }
    },
    finish() {
      parser.close();
      if (document.children.length !== 1 || stack.length !== 1 || document.text.trim()) invalid();
      blocks.push(chunks.join(''));
      checkDocumentSyntax(blocks.join(''));
      return document.children[0]!;
    },
  };
}

/** Consume all metadata before accepting a list, an upload ID or a completion response. */
export async function readS3Xml(response: Response, signal: AbortSignal): Promise<S3Xml> {
  const body = response.body;
  if (!body) return invalid();
  try {
    const raw = response.headers.get('content-length');
    const declared = raw === null ? null : decimal(raw);
    if (declared !== null && declared > MAX_BYTES) limit();
    const tree = xmlTree();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0;
    await body.pipeTo(
      new WritableStream<Uint8Array>({
        write(chunk) {
          size += chunk.byteLength;
          if (size > MAX_BYTES) limit();
          for (let i = 0; i < chunk.byteLength; i += 8192) {
            tree.add(decoder.decode(chunk.subarray(i, i + 8192), { stream: true }));
          }
        },
      }),
      { signal }
    );
    signal.throwIfAborted();
    if (declared !== null && !response.headers.get('content-encoding') && size !== declared)
      invalid();
    tree.add(decoder.decode());
    return tree.finish();
  } catch (error) {
    await body.cancel().catch(() => undefined);
    if (signal.aborted) throw new SyncRemoteError('cancelled');
    if (error instanceof SyncRemoteError) throw error;
    return invalid();
  }
}

const authenticationFailures: readonly string[] = Object.freeze([
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
  'ExpiredToken',
  'ExpiredTokenException',
  'InvalidToken',
  'TokenRefreshRequired',
  'RequestExpired',
]);
const configurationFailures: readonly string[] = Object.freeze([
  'NoSuchBucket',
  'AuthorizationHeaderMalformed',
  'PermanentRedirect',
  'InvalidEndpoint',
  'IncorrectEndpoint',
]);

/** XML error details are untrusted. Only a fixed code can leave this boundary. */
export function s3Failure(status: number, code?: string): SyncRemoteError {
  if (status === 401 || authenticationFailures.includes(code ?? ''))
    return new SyncRemoteError('authentication', status);
  if (status === 403 || code === 'AccessDenied')
    return new SyncRemoteError('access-denied', status);
  if (status === 301 || status === 307 || configurationFailures.includes(code ?? ''))
    return new SyncRemoteError('invalid-configuration', status);
  if (status === 404 || code === 'NoSuchUpload') return new SyncRemoteError('missing', status);
  if (status === 409 || status === 412 || code === 'ConditionalRequestConflict')
    return new SyncRemoteError('collision', status);
  if (status === 507 || code === 'QuotaExceeded')
    return new SyncRemoteError('storage-full', status);
  if (
    status >= 500 ||
    status === 408 ||
    status === 429 ||
    code === 'SlowDown' ||
    code === 'InternalError' ||
    code === 'RequestTimeout'
  )
    return new SyncRemoteError('temporary', status);
  return new SyncRemoteError('invalid-response', status);
}

export async function s3Result(response: Response, expected: string, signal: AbortSignal) {
  const result = await readS3Xml(response, signal);
  if (result.name === 'Error') throw s3Failure(response.status, field(result, 'Code'));
  if (result.name !== expected) invalid();
  return result;
}
