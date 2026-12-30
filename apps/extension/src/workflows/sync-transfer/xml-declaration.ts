/** Match the ordered XML 1.0 declaration before reading UTF-8 data from either provider. */
export function validXmlDeclaration(body: string) {
  const version = /^version\s*=\s*(?:"1\.0"|'1\.0')/u.exec(body);
  if (!version) return false;
  let rest = body.slice(version[0].length);
  const encoding = /^\s+encoding\s*=\s*(?:"[Uu][Tt][Ff]-8"|'[Uu][Tt][Ff]-8')/u.exec(rest);
  if (encoding) rest = rest.slice(encoding[0].length);
  const standalone = /^\s+standalone\s*=\s*(?:"(?:yes|no)"|'(?:yes|no)')/u.exec(rest);
  if (standalone) rest = rest.slice(standalone[0].length);
  return rest.trim() === '';
}
