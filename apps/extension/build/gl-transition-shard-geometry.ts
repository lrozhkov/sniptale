// The pinned Shatter shader comes from gl-transitions, by lbl (MIT).
const SHATTER_SOURCE = 'af053874b54ea29190df3e8adca10cfd36e55cdc177887ac7f9fe10a0adf7d98';
const maximumShardsPerUnit = 8;
const gridRows = maximumShardsPerUnit + 2;
const columnPadding = 4;
// Two 112-byte Shard structs and a 268-byte Tile. Each Cell begins at a 16-byte boundary.
const cellBytes = 496;

function between(source: string, start: string, end: string) {
  const left = source.indexOf(start);
  const right = source.indexOf(end, left + start.length);
  if (left < 0 || right <= left) throw new Error('Missing Shatter shader section: ' + start);
  return source.slice(left, right);
}

const tableLayout = /* wgsl */ `
struct Shard {
  p01: vec4f,
  p2: vec2f,
  pos: vec3f,
  axisAngle: vec4f,
  normalRel: vec4f,
  cameraBounds: vec4f,
  shadowBounds: vec4f,
}
struct Tile {
  count: u32,
  candidates: array<u32, 66>,
}
struct Cell {
  shards: array<Shard, 2>,
  tile: Tile,
}
const GRID_ROWS = ${gridRows}u;
const RAY = 0x40000000u;
const SHADOW = 0x80000000u;
fn columns() -> u32 { return arrayLength(&cells) / GRID_ROWS; }
fn cellIndex(cell: vec2f) -> u32 {
  return u32(cell.y + 1f) * columns() + u32(cell.x + 2f);
}
`;

const shardBounds = /* wgsl */ `
fn rotated(vertex: vec2f, centre: vec2f, pos: vec3f, axis: vec3f, angle: f32) -> vec3f {
  var local = vec3f(vertex - centre, 0f);
  var k = axis;
  var theta = angle;
  return pos + rotate(&local, &k, &theta);
}
fn cameraPlane(vertex: vec3f, eye: vec3f) -> vec2f {
  return eye.xy + (vertex.xy - eye.xy) * (-eye.z / (vertex.z - eye.z));
}
fn lightPlane(vertex: vec3f, light: vec3f) -> vec2f {
  return vertex.xy - vertex.z * light.xy / light.z;
}
fn box(a: vec2f, b: vec2f, c: vec2f) -> vec4f {
  return vec4f(min(min(a, b), c) - vec2f(.002f), max(max(a, b), c) + vec2f(.002f));
}
fn overlaps(a: vec4f, b: vec4f) -> bool {
  return all(a.xy <= b.zw) && all(b.xy <= a.zw);
}
`;

const prepareTiles = /* wgsl */ `
fn prepareTile(index: u32) {
  let width = columns();
  let grid = vec2f(f32(index % width) - 2f, f32(index / width) - 1f);
  let cellSize = cellSize_u0028_();
  let gaze = 0.06f * uniforms.progress;
  let eye = vec3f(.5f * uniforms.ratio, .5f, -2.5f);
  let offset = gaze * impact_u0028_() / reach_u0028_() + gaze * eye.xy;
  let mapScale = 1f - gaze / reach_u0028_() - gaze;
  // Invert the original fragment's search map for this tile. Expand for float rounding.
  let low = ((grid + vec2f(1f)) * cellSize - offset) / mapScale - vec2f(.002f);
  let high = ((grid + vec2f(2f)) * cellSize - offset) / mapScale + vec2f(.002f);
  let corners = array<vec2f, 4>(low, vec2f(low.x, high.y), high, vec2f(high.x, low.y));
  let light = vec3f(-0.29319772f, 0.46073928f, -0.8377078f);
  let rows = ceil(1f / cellSize);
  var count = 0u;
  // Keep the original depth and shadow search order. The source tests at most 66 shards.
  for (var ri = 0; ri < 11; ri++) {
    let y = grid.y + f32(ri);
    if (y > rows) { break; }
    if (y < -1f) { continue; }
    for (var ci = 0; ci < 3; ci++) {
      let x = grid.x + f32(ci);
      if (x + 2f >= f32(width)) { break; }
      let cell = cellIndex(vec2f(x, y));
      for (var part = 0u; part < 2u; part++) {
        let shard = cells[cell].shards[part];
        let normal = shard.normalRel.xyz;
        if (all(shard.normalRel == vec4f(0f))) { continue; }
        var denMin = 1e9f;
        var denMax = -1e9f;
        for (var k = 0u; k < 4u; k++) {
          let den = dot(vec3f(corners[k], 0f) - eye, normal);
          denMin = min(denMin, den);
          denMax = max(denMax, den);
        }
        // The source clamps near-parallel denominators. A projection bound cannot cull those rays.
        let tangent = denMin <= 0.00015f && denMax >= -0.00015f;
        let tile = vec4f(low, high);
        let ray = overlaps(tile, shard.cameraBounds) || tangent;
        let shadow = overlaps(tile, shard.shadowBounds) || abs(dot(light, normal)) <= .0001f;
        if (ray || shadow) {
          cells[index].tile.candidates[count] = (2u * cell + part) |
            select(0u, RAY, ray) | select(0u, SHADOW, shadow);
          count++;
        }
      }
    }
  }
  cells[index].tile.count = count;
}
@compute @workgroup_size(128) fn prepareShards(@builtin(local_invocation_index) thread: u32) {
  for (var i = thread; i < arrayLength(&cells) * 2u; i += 128u) { prepareShard(i); }
  storageBarrier();
  for (var i = thread; i < arrayLength(&cells); i += 128u) { prepareTile(i); }
}
`;

/** Prepare the original shard trajectories and tile candidates once before drawing the full raster. */
export function shatterTileGeometry(source: string, sha256: string) {
  if (sha256 !== SHATTER_SOURCE) return null;
  const declarations = between(source, '    var ca: vec2<f32>;', '    var den: f32;').replace(
    '    var k_1: i32;',
    ''
  );
  const cellShape = between(
    source,
    '                    let _e497 = c_4;',
    '                    k_1 = 0i;'
  );
  const material = between(
    source,
    '                            let _e513 = k_1;',
    '                            let _e659 = ray;'
  ).replaceAll('continue;', 'return;');
  const helpers = source.slice(0, source.indexOf('\nfn getToColor('));
  const compute = `${helpers}${tableLayout}
@group(0) @binding(4) var<storage, read_write> cells: array<Cell>;
${shardBounds}
fn prepareShard(index: u32) {
  let width = columns();
  let cell = index / 2u;
  let part = index % 2u;
  let c_4 = vec2f(f32(cell % width) - 2f, f32(cell / width) - 1f);
  let k_1 = i32(part);
  ${declarations}
  let s_1 = cellSize_u0028_();
  let imp = impact_u0028_();
  let rch = reach_u0028_();
  let g_1 = 12f * clamp(uniforms.gravity, 0.5f, 3f);
  let margin_1 = fallMargin_u0028_();
  cells[cell].shards[part].normalRel = vec4f(0f);
  ${cellShape}
  ${material}
  let eye = vec3f(.5f * uniforms.ratio, .5f, -2.5f);
  let light = vec3f(-0.29319772f, 0.46073928f, -0.8377078f);
  let a = rotated(p0_1, mid_1, pos, axis, angle_1);
  let b = rotated(p1_1, mid_1, pos, axis, angle_1);
  let c = rotated(p2_1, mid_1, pos, axis, angle_1);
  // Shards crossing the camera plane have no finite projection bounds.
  var screen = vec4f(vec2f(-1e9f), vec2f(1e9f));
  if (min(min(a.z, b.z), c.z) > eye.z) {
    screen = box(cameraPlane(a, eye), cameraPlane(b, eye), cameraPlane(c, eye));
  }
  let shadow = box(lightPlane(a, light), lightPlane(b, light), lightPlane(c, light));
  cells[cell].shards[part] = Shard(vec4f(p0_1, p1_1), p2_1, pos, vec4f(axis, angle_1), vec4f(n_1, rel), screen, shadow);
}
${prepareTiles}`;
  const search = between(source, '    ri = 0i;', '    let _e909 = (*uv_2);');
  const ray = between(
    search,
    '                            let _e659 = ray;',
    '                            let _e829 = light;'
  );
  const shadow = between(
    search,
    '                            let _e829 = light;',
    '                            continue;\n                        } else {\n                            break;'
  );
  const fragment =
    tableLayout +
    `
@group(0) @binding(4) var<storage, read> cells: array<Cell>;
fn inBox(point: vec2f, bounds: vec4f) -> bool {
  return all(point >= bounds.xy) && all(point <= bounds.zw);
}
` +
    source.replace(
      search,
      `
  let tile = cellIndex(g0_);
  let count = cells[tile].tile.count;
  for (var index = 0u; index < count; index++) {
    let candidate = cells[tile].tile.candidates[index];
    let shardIndex = candidate & 0x3fffffffu;
    let shard = cells[shardIndex / 2u].shards[shardIndex % 2u];
    n_1 = shard.normalRel.xyz;
    let rayCandidate = ((candidate & RAY) != 0u) &&
      (inBox(a_2, shard.cameraBounds) || abs(dot(ray, n_1)) <= .0001f);
    let shadowCandidate = ((candidate & SHADOW) != 0u) &&
      (inBox(a_2, shard.shadowBounds) || abs(dot(light, n_1)) <= .0001f);
    if (!rayCandidate && !shadowCandidate) { continue; }
    p0_1 = shard.p01.xy;
    p1_1 = shard.p01.zw;
    p2_1 = shard.p2;
    mid_1 = ((p0_1 + p1_1) + p2_1) / vec2f(3f);
    pos = shard.pos;
    axis = shard.axisAngle.xyz;
    angle_1 = shard.axisAngle.w;
    rel = shard.normalRel.w;
    if (rayCandidate) {
      ${ray}
    }
    if (shadowCandidate) {
      ${shadow}
    }
  }
`
    );
  return {
    compute,
    fragment,
    layout: {
      kind: 'shard-tiles' as const,
      gridRows,
      cellBytes,
      maximumShardsPerUnit,
      columnPadding,
    },
  };
}
