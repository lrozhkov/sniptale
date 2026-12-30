import sax from 'sax';
import { validXmlDeclaration } from './xml-declaration';
import {
  MAX_CATALOG_HISTORY_ENTRIES,
  MAX_CATALOG_METADATA_BYTES,
} from '../../composition/persistence/sync-catalog/limits';
import { SyncRemoteError } from './remote-store';

/** Maximum uncommitted DAV metadata before a validated response boundary. */
export const WEBDAV_METADATA_LIMIT = 8 * 1024 * 1024;
const SLICE_BYTES = 16 * 1024;
// In namespace mode sax retains attributes until the open tag is complete.
const MAX_ATTRIBUTES = 256;

/** Only the calling adapter can validate and publish keys under its authorized root. */
export interface WebdavListingTarget {
  accept(href: string, directory: boolean, contentLength: string | undefined): void;
  deny(status: number): never;
}
interface Properties {
  directory?: boolean;
  length?: string;
  status?: number;
}
interface Entry extends Properties {
  href?: string;
  failed?: number;
  successful?: true;
}

function invalid(): never {
  throw new SyncRemoteError('invalid-response');
}
function tooLarge(): never {
  throw new SyncRemoteError('metadata-limit');
}
function statusCode(line: string) {
  const status = line.trim();
  const [protocol, code] = status.split(/[ \t]+/u, 2);
  if (
    /[\r\n]/u.test(status) ||
    !protocol ||
    !/^HTTP\/(?:\d+|\d+\.\d+)$/u.test(protocol) ||
    !code ||
    !/^[1-5]\d\d$/u.test(code)
  )
    return invalid();
  return Number(code);
}

const children: Readonly<Record<string, readonly string[]>> = Object.freeze({
  multistatus: ['response', 'responsedescription', 'sync-token'],
  response: ['href', 'status', 'propstat', 'responsedescription', 'error'],
  propstat: ['prop', 'status', 'responsedescription', 'error'],
  prop: ['resourcetype', 'getcontentlength'],
  resourcetype: ['collection'],
});

function allowsChild(parent: string, local: string) {
  return Object.hasOwn(children, parent) && children[parent]!.includes(local);
}

/** Keep only the two requested properties from the current response. */
function davResponses(target: WebdavListingTarget) {
  const parser = sax.parser(true, { xmlns: true, strictEntities: true });
  const path: string[] = [];
  const attributes = new Map<string, Set<string>>();
  let attributeCount = 0;
  let closed = false;
  let count = 0;
  let boundary = 0;
  let entry: Entry = {};
  let stat: Properties & { prop?: true } = {};
  let collection = false;
  let text = '';
  let skipped = 0;
  let declaration = false;

  parser.onerror = invalid;
  parser.ondoctype = invalid;
  parser.onsgmldeclaration = invalid;
  parser.onprocessinginstruction = ({ name, body }) => {
    if (name.toLowerCase() !== 'xml') return;
    if (closed || path.length || declaration || name !== 'xml') invalid();
    if (!validXmlDeclaration(body)) invalid();
    declaration = true;
  };
  parser.onopentagstart = () => {
    attributes.clear();
    attributeCount = 0;
  };
  parser.onattribute = ({ name, uri, local }) => {
    if (name.startsWith(':') || name.endsWith(':') || name.indexOf(':') !== name.lastIndexOf(':'))
      invalid();
    if (++attributeCount > MAX_ATTRIBUTES) tooLarge();
    const names = attributes.get(uri);
    if (!names) attributes.set(uri, new Set([local]));
    else if (names.has(local)) invalid();
    else names.add(local);
  };
  parser.onopentag = ({ name, prefix, uri, local }) => {
    if (closed || name !== (prefix ? `${prefix}:${local}` : local)) invalid();
    const parent = path.at(-1);
    if (skipped || parent === 'error' || (parent === 'prop' && !allowsChild('prop', local))) {
      if (local === 'response' || local === 'multistatus') invalid();
      if (++skipped > 32) tooLarge();
      return;
    }
    if (uri !== 'DAV:') invalid();
    if (parent ? !allowsChild(parent, local) : local !== 'multistatus') invalid();
    path.push(local);
  };
  const content = (part: string) => {
    if (skipped) return;
    const node = path.at(-1);
    if (node === 'href' || node === 'getcontentlength' || node === 'status') text += part;
    else if (node !== 'responsedescription' && node !== 'sync-token' && part.trim()) invalid();
  };
  parser.ontext = content;
  parser.onopencdata = () => {
    if (!path.length) invalid();
  };
  parser.oncdata = content;

  function finishProperties() {
    if (!stat.prop || stat.status === undefined || entry.status !== undefined) return invalid();
    if (stat.status >= 300) entry.failed ??= stat.status;
    else {
      if (stat.status !== 200) invalid();
      entry.successful = true;
      if (stat.directory !== undefined) {
        if (entry.directory !== undefined) invalid();
        entry.directory = stat.directory;
      }
      if (stat.length !== undefined) {
        if (entry.length !== undefined) invalid();
        entry.length = stat.length;
      }
    }
    stat = {};
  }

  function finishResponse() {
    if (!entry.href) return invalid();
    if (entry.status !== undefined) {
      if (entry.successful || entry.failed !== undefined || entry.status < 300) invalid();
      target.deny(entry.status);
    }
    if (!entry.successful && entry.failed !== undefined) target.deny(entry.failed);
    if (entry.directory === undefined || (!entry.directory && entry.length === undefined))
      return invalid();
    // The adapter also requires exactly one collection entry, independent of its position.
    if (++count > MAX_CATALOG_HISTORY_ENTRIES + 1) tooLarge();
    target.accept(entry.href, entry.directory, entry.length);
    entry = {};
    boundary = parser.position;
  }

  parser.onclosetag = () => {
    if (skipped) {
      skipped--;
      return;
    }
    const node = path.pop();
    if (node === 'href') {
      if (entry.href !== undefined) invalid();
      entry.href = text;
    } else if (node === 'status') {
      const owner = path.at(-1) === 'response' ? entry : stat;
      if (owner.status !== undefined) invalid();
      owner.status = statusCode(text);
    } else if (node === 'collection') {
      if (collection) invalid();
      collection = true;
    } else if (node === 'resourcetype') {
      if (stat.directory !== undefined) invalid();
      stat.directory = collection;
      collection = false;
    } else if (node === 'getcontentlength') {
      if (stat.length !== undefined) invalid();
      stat.length = text;
    } else if (node === 'prop') {
      if (stat.prop) invalid();
      stat.prop = true;
    } else if (node === 'propstat') finishProperties();
    else if (node === 'response') finishResponse();
    else if (node === 'multistatus') closed = true;
    text = '';
  };

  return {
    parser,
    lastBoundary: () => boundary,
    finish() {
      parser.close();
      if (!closed || !count || path.length) invalid();
    },
  };
}

function validateXmlCharacters(source: string) {
  for (let index = 0; index < source.length; index++) {
    const code = source.charCodeAt(index);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code > 0xfffd) invalid();
  }
}

function boundedXml(target: WebdavListingTarget, expected: number | null) {
  const xml = davResponses(target);
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const encoder = new TextEncoder();
  let received = 0;
  let decoded = 0;
  let committed = 0;
  return {
    write(chunk: unknown) {
      if (!(chunk instanceof Uint8Array)) return invalid();
      if (chunk.byteLength > MAX_CATALOG_METADATA_BYTES - received) tooLarge();
      for (let offset = 0; offset < chunk.byteLength;) {
        const remaining = WEBDAV_METADATA_LIMIT - (received - committed);
        if (remaining <= 0) tooLarge();
        const slice = chunk.subarray(offset, offset + Math.min(SLICE_BYTES, remaining));
        const source = decoder.decode(slice, { stream: true });
        validateXmlCharacters(source);
        const start = xml.parser.position;
        xml.parser.write(source);
        if (xml.parser.tag && Object.keys(xml.parser.tag.attributes).length > MAX_ATTRIBUTES)
          tooLarge();
        // sax positions are UTF-16 indices. Account for actual UTF-8 bytes, including split input.
        const end = xml.lastBoundary() - start;
        if (end > 0) committed = decoded + encoder.encode(source.slice(0, end)).byteLength;
        decoded += encoder.encode(source).byteLength;
        received += slice.byteLength;
        offset += slice.byteLength;
      }
    },
    close() {
      if (expected !== null && expected !== received) invalid();
      xml.parser.write(decoder.decode());
      xml.finish();
    },
  };
}

/** Consume an entire HTTP 207. The caller must not expose accumulated entries before success. */
export async function readWebdavListing(
  response: Response,
  signal: AbortSignal,
  target: WebdavListingTarget
): Promise<void> {
  const declared = response.headers.get('content-length');
  const length = declared === null ? null : Number(declared);
  if (length !== null && length > MAX_CATALOG_METADATA_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    tooLarge();
  }
  if (
    response.status !== 207 ||
    !response.body ||
    (declared !== null && !/^\d+$/u.test(declared)) ||
    !response.headers.get('content-type')?.toLowerCase().includes('xml')
  ) {
    await response.body?.cancel().catch(() => undefined);
    return invalid();
  }
  const encoding = response.headers.get('content-encoding')?.toLowerCase();
  const xml = boundedXml(target, encoding && encoding !== 'identity' ? null : length);
  try {
    await response.body.pipeTo(new WritableStream<Uint8Array>(xml), { signal });
  } catch (error) {
    if (signal.aborted) throw new SyncRemoteError('cancelled');
    if (error instanceof SyncRemoteError) throw error;
    return invalid();
  }
}
