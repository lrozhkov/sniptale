// The pinned BloomDissolve shader comes from gl-transitions, by gre (MIT).
const BLOOM_SOURCE = '5beebb9e2dd011c455f342b55fe66fe34cf96cf3e0f0dd8fd73da8db9cd9a063';

/** Prepare the premultiplied dissolve once before sampling it at each bloom offset. */
export function bloomEndpointMix(source: string, sha256: string) {
  if (sha256 !== BLOOM_SOURCE) return null;
  const start = source.indexOf('\nfn image(');
  const open = source.indexOf('{', start);
  const close = source.indexOf('\n}', open);
  if (start < 0 || open < start || close < open)
    throw new Error('Missing BloomDissolve image function.');
  const compute = `
struct Control { progress: f32, ratio: f32 }
@group(0) @binding(0) var<uniform> control: Control;
@group(0) @binding(2) var outgoing: texture_2d<f32>;
@group(0) @binding(3) var incoming: texture_2d<f32>;
@group(0) @binding(4) var mixed: texture_storage_2d<rgba8unorm, write>;
@compute @workgroup_size(8, 8)
fn prepareMix(@builtin(global_invocation_id) id: vec3<u32>) {
    if (any(id.xy >= textureDimensions(mixed))) { return; }
    let point = vec2<i32>(id.xy);
    let blend = smoothstep(0.44f, 0.56f, control.progress);
    let outgoingPixel = textureLoad(outgoing, point, 0);
    let incomingPixel = textureLoad(incoming, point, 0);
    textureStore(mixed, point, mix(outgoingPixel, incomingPixel, vec4f(blend)));
}
`;
  const fragment =
    '@group(0) @binding(4) var mixedImage: texture_2d<f32>;\n' +
    source.slice(0, open + 1) +
    `
    let uv = *st;
    return textureSampleLevel(mixedImage, _sampler, vec2f(uv.x, 1f - uv.y), 0f);
` +
    source.slice(close);
  return { compute, fragment, layout: { kind: 'endpoint-mix' } as const };
}
