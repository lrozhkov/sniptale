import path from 'node:path';

const AUTH_PATTERN =
  /\b((?:authorization|proxy-authorization)\s*[:=]\s*)(?:basic|bearer)\s+[^\s,;]+/giu;
const COOKIE_PATTERN = /\b((?:set-)?cookie\s*:\s*)[^\r\n]+/giu;
const SECRET_ASSIGNMENT_PATTERNS = [
  /\b(api[-_]?key|password|passwd|secret|token)\s*[:=]\s*([^\s,;]+)/giu,
  /\b((?:access|refresh)[-_]?token|client[-_]?secret)\s*[:=]\s*([^\s,;]+)/giu,
];
const SECRET_QUERY_PATTERNS = [
  /([?&](?:api[-_]?key|password|secret|token|signature|sig)=)[^&#\s]+/giu,
  /([?&](?:(?:access|refresh)[-_]?token|x-(?:amz|goog)-signature)=)[^&#\s]+/giu,
  /([?&]x-amz-credential=)[^&#\s]+/giu,
];
const JSON_QUOTED_SECRET_PATTERNS = [
  /(["'](?:authorization|proxy-authorization|(?:set-)?cookie)["']\s*:\s*)(["'])(?:\\.|[^\\\r\n])*?\2/giu,
  /(["'](?:api[-_]?key|password|passwd|secret|token)["']\s*:\s*)(["'])(?:\\.|[^\\\r\n])*?\2/giu,
  /(["'](?:(?:access|refresh)[-_]?token|client[-_]?secret)["']\s*:\s*)(["'])(?:\\.|[^\\\r\n])*?\2/giu,
];
const KNOWN_TOKEN_PATTERN = /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/gu;
const URL_CREDENTIAL_PATTERN = /(https?:\/\/)[^/@\s:]+:[^/@\s]+@/giu;

function collectRecognizedSecretShapes(text, collect, matches) {
  const offset = matches.length;
  for (const pattern of JSON_QUOTED_SECRET_PATTERNS) {
    collect(pattern, '<redacted>', { prefixGroups: 2, suffixLength: 1 });
  }
  // An embedded header must not consume the rest of a JSON record.
  const quotedValues = matches.slice(offset).sort((a, b) => a.start - b.start);
  let afterQuotes = '';
  let cursor = 0;
  for (const { start, end } of quotedValues) {
    if (end <= cursor) continue;
    const from = Math.max(cursor, start);
    afterQuotes += text.slice(cursor, from) + '*'.repeat(end - from);
    cursor = end;
  }
  afterQuotes += text.slice(cursor);
  const collectOutsideQuotes = (pattern, replacement, options) =>
    collect(pattern, replacement, { ...options, source: afterQuotes });
  collectOutsideQuotes(AUTH_PATTERN, '<redacted>', { prefixGroups: 1 });
  collectOutsideQuotes(COOKIE_PATTERN, '<redacted>', { prefixGroups: 1 });
  collectOutsideQuotes(KNOWN_TOKEN_PATTERN, '<redacted>');
  collectOutsideQuotes(URL_CREDENTIAL_PATTERN, '<redacted>', { prefixGroups: 1, suffixLength: 1 });
  for (const pattern of SECRET_ASSIGNMENT_PATTERNS) {
    collectOutsideQuotes(pattern, '=<redacted>', { prefixGroups: 1 });
  }
  for (const pattern of SECRET_QUERY_PATTERNS) {
    collectOutsideQuotes(pattern, '<redacted>', { prefixGroups: 1 });
  }
}

const SECRET_ENVIRONMENT_KEY_PARTS = [
  'apikey',
  'authorization',
  'authtoken',
  'cookie',
  'credential',
  'password',
  'passwd',
  'privatekey',
  'secret',
  'token',
];
const PRIVATE_ENVIRONMENT_KEYS = new Set([
  'COMPUTERNAME',
  'HOSTNAME',
  'LOGNAME',
  'SNIPTALE_QA_CLOSEOUT_BUILD_LOCK',
  'USER',
  'USERNAME',
]);

function normalizedEnvironmentKey(key) {
  return key.toLowerCase().replaceAll(/[^a-z0-9]/gu, '');
}

function isSensitiveEnvironmentKey(key) {
  if (PRIVATE_ENVIRONMENT_KEYS.has(key.toUpperCase())) return true;
  const normalized = normalizedEnvironmentKey(key);
  return SECRET_ENVIRONMENT_KEY_PARTS.some((part) => normalized.includes(part));
}

function normalizeSensitiveValues(values) {
  return [
    ...new Set(values.filter((value) => typeof value === 'string' && value.length >= 3)),
  ].sort((left, right) => right.length - left.length || left.localeCompare(right));
}

export function collectSensitiveEnvironmentValues(environment = process.env) {
  return normalizeSensitiveValues(
    Object.entries(environment)
      .filter(([key]) => isSensitiveEnvironmentKey(key))
      .map(([, value]) => value)
  );
}

function stripAnsiSequences(value) {
  let result = '';
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) !== 27 || value[index + 1] !== '[') {
      result += value[index];
      continue;
    }
    let cursor = index + 2;
    while (
      cursor < value.length &&
      value.charCodeAt(cursor) >= 48 &&
      value.charCodeAt(cursor) <= 63
    )
      cursor += 1;
    while (
      cursor < value.length &&
      value.charCodeAt(cursor) >= 32 &&
      value.charCodeAt(cursor) <= 47
    )
      cursor += 1;
    const finalCode = value.charCodeAt(cursor);
    if (finalCode >= 64 && finalCode <= 126) index = cursor;
    else result += value[index];
  }
  return result;
}

function stripUnsafeControls(value) {
  let result = '';
  for (const character of value) {
    const code = character.charCodeAt(0);
    const preservedWhitespace = code === 9 || code === 10 || code === 13;
    if (preservedWhitespace || code > 31) {
      if (code !== 127) result += character;
    }
  }
  return result;
}

function homePrefixLength(value, index) {
  if (value.startsWith('/home/', index)) return 6;
  if (value.startsWith('/Users/', index)) return 7;
  const driveCode = value.charCodeAt(index);
  const isDriveLetter =
    (driveCode >= 65 && driveCode <= 90) || (driveCode >= 97 && driveCode <= 122);
  return isDriveLetter && value.slice(index + 1, index + 9) === ':\\Users\\' ? 9 : 0;
}

function collectHomePaths(text, matches) {
  const checkoutRoots = [...matches];
  for (let index = 0; index < text.length; index += 1) {
    const prefixLength = homePrefixLength(text, index);
    if (!prefixLength || checkoutRoots.some(({ start, end }) => start <= index && index < end)) {
      continue;
    }
    let end = index + prefixLength;
    while (end < text.length && text[end].trim() !== '') end += 1;
    matches.push({ start: index, end, replacement: '<home>' });
    index = end - 1;
  }
}

const ROOT_START = /(?<![\p{L}\p{M}\p{N}._-])/uy;
const ROOT_END = /(?![\p{L}\p{M}\p{N}_-]|\.(?!$|\s|["'](?=$|\s)))/uy;
const PATH_FLAG = /-(?:[BILo]|MF|isystem|iquote|idirafter)/uy;
const FLAG_START = /(?<=^|[\s"'(])|(?<=(?<=^|[\s"'(])[A-Za-z_][A-Za-z0-9_]*=)/uy;

function followsAttachedPathFlag(text, start) {
  const searchStart = Math.max(0, start - '-idirafter'.length);
  const hyphen = text.slice(searchStart, start).lastIndexOf('-');
  if (hyphen < 0) return false;
  const flagStart = searchStart + hyphen;
  PATH_FLAG.lastIndex = flagStart;
  FLAG_START.lastIndex = flagStart;
  return PATH_FLAG.test(text) && PATH_FLAG.lastIndex === start && FLAG_START.test(text);
}

function isRepositoryRootMatch(start, end, text) {
  ROOT_START.lastIndex = start;
  ROOT_END.lastIndex = end;
  return ROOT_END.test(text) && (ROOT_START.test(text) || followsAttachedPathFlag(text, start));
}

function collectLiteralSpans(text, literal, replacement, matches, acceptsMatch = () => true) {
  let offset = 0;
  while (offset < text.length) {
    const start = text.indexOf(literal, offset);
    if (start < 0) return;
    const end = start + literal.length;
    if (acceptsMatch(start, end, text)) {
      matches.push({ start, end, replacement });
      offset = end;
    } else {
      offset = start + 1;
    }
  }
}

function redactSensitiveSpans(text, repositoryRoots, sensitiveValues) {
  const matches = [];
  const collect = (
    pattern,
    replacement,
    { prefixGroups = 0, suffixLength = 0, source = text } = {}
  ) => {
    for (const match of source.matchAll(pattern)) {
      const prefixLength = match.slice(1, 1 + prefixGroups).join('').length;
      matches.push({
        start: match.index + prefixLength,
        end: match.index + match[0].length - suffixLength,
        replacement,
      });
    }
  };
  for (const root of repositoryRoots.filter(Boolean)) {
    const normalized = path.resolve(root);
    for (const spelling of new Set([normalized, normalized.replaceAll('/', '\\')])) {
      collectLiteralSpans(text, spelling, '<repo>', matches, isRepositoryRootMatch);
    }
  }
  collectHomePaths(text, matches);
  for (const value of normalizeSensitiveValues(sensitiveValues)) {
    collectLiteralSpans(text, value, '<redacted>', matches);
  }
  collectRecognizedSecretShapes(text, collect, matches);
  // Prefer the outer match so a username inside a checkout root keeps its <repo> label.
  matches.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged = [];
  for (const match of matches) {
    const previous = merged.at(-1);
    if (!previous || match.start >= previous.end) {
      merged.push(match);
    } else if (match.end > previous.end) {
      previous.end = match.end;
      if (
        match.replacement.includes('<redacted>') &&
        !previous.replacement.includes('<redacted>')
      ) {
        previous.replacement = '<redacted>';
      }
    }
  }
  let result = '';
  let offset = 0;
  for (const match of merged) {
    result += text.slice(offset, match.start) + match.replacement;
    offset = match.end;
  }
  return result + text.slice(offset);
}

export function sanitizeLogText(
  value,
  { repositoryRoot = process.cwd(), repositoryRoots = [repositoryRoot], sensitiveValues = [] } = {}
) {
  const source = typeof value === 'string' ? value : String(value);
  const text = stripUnsafeControls(stripAnsiSequences(source));
  return redactSensitiveSpans(text, repositoryRoots, sensitiveValues);
}

function sanitizeBoundedText(value, options, maximum) {
  if (value === null || value === undefined) return null;
  const sanitized = sanitizeLogText(value, options);
  return sanitized.slice(0, maximum) || '<redacted>';
}

export function sanitizeDiagnostic(diagnostic, options = {}) {
  if (diagnostic === null || diagnostic === undefined) return null;
  return {
    summary: sanitizeBoundedText(diagnostic.summary, options, 2000),
    locations: (diagnostic.locations ?? []).slice(0, 100).map((location) => ({
      file: sanitizeBoundedText(location.file, options, 4096),
      line: location.line ?? null,
      message: sanitizeBoundedText(location.message, options, 4096),
    })),
    remediation: sanitizeBoundedText(diagnostic.remediation, options, 4096),
    ruleDoc: sanitizeBoundedText(diagnostic.ruleDoc, options, 4096),
    evidence: (diagnostic.evidence ?? []).slice(0, 10),
  };
}

export function truncateUtf8(value, maximumBytes) {
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length <= maximumBytes) return { text: value, truncated: false };
  let end = maximumBytes;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return { text: bytes.subarray(0, end).toString('utf8'), truncated: true };
}

export function sanitizeBoundedConsoleOutput(value, options = {}, maximumBytes = 16 * 1024) {
  const marker = '\n[qa-observability: console output truncated]\n';
  const sanitized = sanitizeLogText(value, options);
  const bounded = truncateUtf8(sanitized, maximumBytes);
  if (!bounded.truncated) return bounded.text;
  const contentBytes = Math.max(0, maximumBytes - Buffer.byteLength(marker));
  return truncateUtf8(sanitized, contentBytes).text + marker;
}

export function sanitizeBoundedConsoleTail(value, options = {}, maximumBytes = 32 * 1024) {
  const marker = '[qa-observability: earlier failure output omitted]\n';
  const sanitized = sanitizeLogText(value, options);
  const bytes = Buffer.from(sanitized, 'utf8');
  if (bytes.length <= maximumBytes) return sanitized;
  const contentBytes = Math.max(0, maximumBytes - Buffer.byteLength(marker));
  let start = bytes.length - contentBytes;
  while (start < bytes.length && (bytes[start] & 0xc0) === 0x80) start += 1;
  return marker + bytes.subarray(start).toString('utf8');
}
