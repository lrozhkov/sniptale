import { createHash } from 'node:crypto';

const EXPECTED_SOURCE = 'fd334aa2da229d401b8f58a11644cd1ae520d8a2418a74905988f2db940ffd4b';

/** Build axe-core 4.14.1 from the reviewed npm file. Keep its precompiled rules and messages. */
export function transformAxeSource(source) {
  if (createHash('sha256').update(source).digest('hex') !== EXPECTED_SOURCE) {
    throw new Error('Review the changed axe-core source before building the extension.');
  }
  // Three global lookups and six optional compilers in the pinned file. A string supplied to
  // a check or template must fail at the call site, even outside the extension's CSP.
  return source
    .replaceAll("Function('return this')()", 'globalThis')
    .replaceAll(
      'new Function(',
      '(function () { throw new TypeError("The extension does not compile axe strings."); })('
    );
}
