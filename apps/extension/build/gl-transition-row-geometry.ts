// The pinned LightningFlash shader comes from gl-transitions, by gre (MIT).
const LIGHTNING_SOURCE = '28bcc4281624f3edddbb3aef6e37f3f7a34a77e860d184192bf46de616da129e';

function replaceFunctionBody(source: string, name: string, body: string) {
  const start = source.indexOf('\nfn ' + name + '(');
  const open = source.indexOf('{', start);
  const close = source.indexOf('\n}', open);
  if (start < 0 || open < start || close < open)
    throw new Error('Missing LightningFlash function ' + name);
  return source.slice(0, open + 1) + '\n' + body + source.slice(close);
}

/** Lower the pinned shader's x-independent stroke geometry to one compute invocation per scanline. */
export function lightningRowGeometry(source: string, sha256: string) {
  if (sha256 !== LIGHTNING_SOURCE) return null;
  const index = 'var<private> rowBase: u32;\nvar<private> nextStroke: u32;\n';
  const storage = '@group(0) @binding(4) var<storage, ';
  const rowOnly = replaceFunctionBody(
    replaceFunctionBody(source, 'getFromColor', '    return vec4<f32>(0.0);'),
    'getToColor',
    '    return vec4<f32>(0.0);'
  );
  const compute =
    storage +
    'read_write> curves: array<vec4<f32>>;\n' +
    index +
    replaceFunctionBody(
      rowOnly,
      'curveDist',
      `
    curves[rowBase + nextStroke] = vec4<f32>(*x, inverseSqrt(1f + (*slope) * (*slope)), max(*outside, 0f), 0f);
    nextStroke++;
    return 0f;`
    ) +
    `
@compute @workgroup_size(64) fn prepareRows(@builtin(global_invocation_id) id: vec3<u32>) {
    let height = arrayLength(&curves) / 12u;
    if (id.x >= height) { return; }
    rowBase = id.x * 12u;
    var uv = vec2<f32>(0.5, 1f - (f32(id.x) + 0.5f) / f32(height));
    _ = transition(&uv);
}`;
  const projected = replaceFunctionBody(
    source,
    'curveDist',
    `
    let curve = curves[rowBase + nextStroke];
    nextStroke++;
    let dx = abs((*q).x - curve.x);
    let d = dx * mix(curve.y, 1f, smoothstep(0f, 0.08f, dx));
    return length(vec2<f32>(d, curve.z));`
  );
  const fragment =
    storage +
    'read> curves: array<vec4<f32>>;\n' +
    index +
    projected
      .replace(
        'fn main(@location(0)',
        'fn main(@builtin(position) position: vec4<f32>, @location(0)'
      )
      .replace('    _uv_1 = _uv;', '    rowBase = u32(position.y) * 12u;\n    _uv_1 = _uv;');
  return { compute, fragment };
}
