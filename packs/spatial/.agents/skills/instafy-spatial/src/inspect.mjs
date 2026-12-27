import zlib from 'node:zlib';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { floorHint, openingView } from './camera.mjs';
import { modules } from './dependencies.mjs';

const { Matrix4, Quaternion, Vector3 } = await import(pathToFileURL(path.join(modules, 'three/build/three.module.js')));

const MiB = 1024 * 1024;
export const limits = Object.freeze({ room: 20 * MiB, model: 12 * MiB });
const MAX_SPLATS = 1_000_000;
const utf8 = new TextDecoder('utf-8', { fatal: true });

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function bytesOf(bytes, limit) {
  check(bytes instanceof Uint8Array && bytes.length && bytes.length <= limit,
    `Provide a nonempty file up to ${limit / MiB} MiB.`);
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function bounds() {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  function add(x, y, z) {
    check(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z), 'Non-finite coordinates.');
    min[0] = Math.min(min[0], x); min[1] = Math.min(min[1], y); min[2] = Math.min(min[2], z);
    max[0] = Math.max(max[0], x); max[1] = Math.max(max[1], y); max[2] = Math.max(max[2], z);
  }
  return { add, range: { min, max } };
}

function checkCount(n) {
  check(Number.isInteger(n) && n > 0 && n <= MAX_SPLATS, 'Choose a room with 1 to 1,000,000 splats.');
}

// Match Spark's LF terminator and fixed-width records. A mesh with XYZ/RGB
// alone is not a Gaussian scene. Never allocate using an unchecked count.
function ply(file, add) {
  const end = file.subarray(0, 65536).indexOf('end_header\n');
  check(end > 0 && file[end - 1] === 10, 'Missing binary PLY header. Export with LF line endings.');
  const lines = utf8.decode(file.subarray(0, end)).split('\n').map(line => line.trim())
    .filter(line => line && !/^(comment|obj_info)(\s|$)/.test(line));
  check(lines.shift() === 'ply' && lines.shift() === 'format binary_little_endian 1.0',
    'Expected a binary little-endian Gaussian PLY.');
  const elements = [];
  let pos = end + 11;
  for (const line of lines) {
    const [kind, type, name, extra] = line.split(/\s+/);
    check(name && !extra, 'Malformed PLY header.');
    if (kind === 'element' && /^\d+$/.test(name)) {
      checkCount(Number(name));
      elements.push({ type, count: Number(name), offset: pos, stride: 0, props: new Map() });
    } else {
      const row = elements.at(-1);
      check(kind === 'property' && row && !row.props.has(name) && row.props.size < 96 &&
        ['float', 'uint', 'uchar'].includes(type), 'Unsupported or duplicate PLY property.');
      row.props.set(name, { type, offset: row.stride });
      const size = type === 'uchar' ? 1 : 4;
      row.stride += size;
      pos += size * row.count;
    }
  }
  const layout = elements.map(e => e.type).join(' ');
  check(['vertex', 'chunk vertex', 'chunk vertex sh'].includes(layout), 'Unsupported Gaussian PLY elements.');
  check(pos === file.length, 'PLY byte length does not match its header.');
  const [chunk, vertex, sh] = layout === 'vertex' ? [null, elements[0]] : elements;
  const { count } = vertex;
  const harmonics = [...(sh ?? vertex).props.keys()].filter(k => k.startsWith('f_rest_'));
  check([0, 9, 24, 45].includes(harmonics.length) &&
    harmonics.every((_, i) => (sh ?? vertex).props.has('f_rest_' + i)), 'Invalid PLY harmonics.');
  function field(row, name, type = 'float') {
    const p = row.props.get(name);
    check(p?.type === type, `Expected Gaussian PLY property ${type} ${name}.`);
    return p.offset;
  }
  function floats(row) {
    check([...row.props.values()].every(p => p.type === 'float'), 'Expected float PLY attributes.');
    for (let i = row.offset; i < row.offset + row.stride * row.count; i += 4) {
      check(Number.isFinite(file.readFloatLE(i)), 'Non-finite PLY attributes.');
    }
  }
  if (!chunk) {
    const [x, y, z] = 'x y z f_dc_0 f_dc_1 f_dc_2 opacity'.split(' ').map(k => field(vertex, k));
    const scales = [0, 1, 2].map(n => field(vertex, 'scale_' + n));
    const quat = [0, 1, 2, 3].map(n => field(vertex, 'rot_' + n));
    floats(vertex);
    for (let i = vertex.offset; i < file.length; i += vertex.stride) {
      // Spark exponentiates scales and normalizes quaternions in float32.
      for (const k of scales) check(file.readFloatLE(i + k) <= 88, 'Invalid PLY log scale.');
      let norm = 0;
      for (const k of quat) norm += file.readFloatLE(i + k) ** 2;
      check(Math.fround(norm) > 0 && Number.isFinite(Math.fround(norm)), 'Invalid PLY quaternion.');
      add(file.readFloatLE(i + x), file.readFloatLE(i + y), file.readFloatLE(i + z), count);
    }
    return count;
  }

  // PlayCanvas / SuperSplat packs 256 positions per range as 11/10/11 bits.
  check(chunk.count === Math.ceil(count / 256) && vertex.props.size === 4 &&
    (!sh || (sh.count === count && sh.props.size === harmonics.length && harmonics.length &&
      harmonics.every(k => sh.props.get(k).type === 'uchar'))), 'Invalid packed PLY layout.');
  const [packed] = ['position', 'rotation', 'scale', 'color'].map(k => field(vertex, 'packed_' + k, 'uint'));
  const ranges = ['x', 'y', 'z', 'scale_x', 'scale_y', 'scale_z'].map(k =>
    [field(chunk, 'min_' + k), field(chunk, 'max_' + k)]);
  floats(chunk);
  for (let c = 0; c < chunk.count; c++) {
    const base = chunk.offset + c * chunk.stride;
    const [x, y, z] = ranges.map(([lo, hi], axis) => {
      const min = file.readFloatLE(base + lo), max = file.readFloatLE(base + hi);
      check(min <= max && Number.isFinite(Math.fround(max - min)) && (axis < 3 || max <= 88),
        'Invalid packed PLY range.');
      return t => min + t * (max - min);
    });
    for (let i = c * 256; i < Math.min(count, (c+1) * 256); i++) {
      const p = file.readUInt32LE(vertex.offset + vertex.stride * i + packed);
      add(x((p >>> 21) / 2047), y(((p >>> 11) & 1023) / 1023), z((p & 2047) / 2047), count);
    }
  }
  return count;
}

// Niantic SPZ v2/v3 use one gzip member. V4 has an uncompressed directory
// and one Zstd stream per attribute. Limit both output and decoder window.
function unpack(data, size, gzip) {
  const decode = gzip ? zlib.gunzipSync : zlib.zstdDecompressSync;
  check(decode, 'SPZ v4 needs Node 22.15+ with Zstd.');
  const params = gzip ? undefined : { [zlib.constants.ZSTD_d_windowLogMax]: 26 };
  const { buffer, engine } = decode(data, { params, maxOutputLength: size, info: true });
  check(engine.bytesWritten === data.length && buffer.length === size, 'Invalid compressed SPZ stream.');
  return buffer;
}

function spz(file, add) {
  check(file.length >= 16, 'Truncated SPZ file.');
  const gzip = file.readUInt16LE(0) === 0x8b1f;
  if (gzip) {
    const size = file.readUInt32LE(file.length - 4);
    check(size >= 16 && size <= 16 + 65 * MAX_SPLATS, 'SPZ exceeds the decoded size limit.');
    file = unpack(file, size, true);
  }
  const version = file.readUInt32LE(4), count = file.readUInt32LE(8), degree = file[12], bits = file[13];
  check(file.readUInt32LE(0) === 0x5053474e && (gzip ? [2, 3].includes(version) : version === 4)
    && degree <= 3 && bits <= 24 && file[14] <= 1, 'Use standard SPZ v2–4 without extensions or LOD.');
  checkCount(count);
  const widths = [9, 1, 3, 3, version === 2 ? 3 : 4];
  if (degree) widths.push(3 * degree * (degree + 2));
  let positions;
  if (gzip) {
    check(!file[15] && file.length === 16 + count * widths.reduce((a, b) => a+b),
      'SPZ byte length does not match its header.');
    positions = file.subarray(16);
  } else {
    let pos = 32 + widths.length * 16;
    check(file.length > pos && file[15] === widths.length && file.readUInt32LE(16) === 32 &&
      file.subarray(20, 32).every(b => b === 0), 'Invalid SPZ v4 directory.');
    for (let i = 0; i < widths.length; i++) {
      const entry = 32 + 16 * i, size = widths[i] * count;
      const length = Number(file.readBigUInt64LE(entry));
      check(file.readBigUInt64LE(entry+8) === BigInt(size) && length > 4 && length <= file.length - pos
        && file.readUInt32LE(pos) === 0xfd2fb528, 'Invalid SPZ v4 stream size or signature.');
      const decoded = unpack(file.subarray(pos, pos + length), size, false);
      if (!i) positions = decoded;
      pos += length;
    }
    check(pos === file.length, 'Trailing SPZ data.');
  }
  const scale = 2 ** -bits;
  const coord = i => positions.readIntLE(i, 3) * scale;
  for (let i = 0; i < 9 * count; i += 9) add(coord(i), coord(i+3), coord(i+6), count);
  return count;
}

// Center bounds in native file axes. Spark does not flip either format.
// Typical SPZ is +Y up, while many COLMAP-derived PLYs use -Y up.
export function inspectRoom(bytes, extension, up, { suggestFloor = false } = {}) {
  const file = bytesOf(bytes, limits.room), box = bounds();
  check(extension === 'ply' || extension === 'spz', 'Choose a .ply or .spz room.');
  // A few very remote splats can dwarf a room. Sample for visual hints only,
  // keeping exact bounds and every splat for rendering and measurement.
  const sample = [];
  let index = 0;
  function add(x, y, z, count) {
    box.add(x, y, z);
    if (count >= 256 && index++ % Math.ceil(count / 8192) === 0) {
      sample.push([x, y, z]);
    }
  }
  try {
    const count = (extension === 'ply' ? ply : spz)(file, add);
    const room = { count, bounds: box.range };
    if (sample.length) {
      const opening = openingView(sample, extension, up);
      if (opening) room.opening = opening;
      if (suggestFloor) {
        const floor = floorHint(sample, opening?.up ?? up ?? (extension === 'spz' ? 'y' : '-y'));
        if (floor !== undefined && Math.abs(floor) <= 10000) room.floorHint = floor;
      }
      const axes = [0, 1, 2].map(i => sample.map(p => p[i]).sort((a, b) => a - b));
      const tail = Math.floor(sample.length * 0.05);
      const focus = { min: axes.map(a => a[tail]), max: axes.map(a => a.at(-1 - tail)) };
      const span = b => Math.hypot(...b.max.map((v, i) => v - b.min[i]));
      if (span(focus) > 0 && span(room.bounds) > 3 * span(focus)) room.focusBounds = focus;
    }
    return room;
  } catch (e) {
    throw new Error(`Invalid ${extension.toUpperCase()} room. ${e.message}`, { cause: e });
  }
}

const valid = ok => check(ok, 'Expected a self-contained, static triangle GLB.');
const offset = n => Number.isSafeInteger(n) && n >= 0;
const vector = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
const factor = n => Number.isFinite(n) && n >= 0 && n <= 1;

function localMatrix(node) {
  const { matrix, translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] } = node;
  if (matrix !== undefined) {
    valid(vector(matrix, 16) && matrix[3] === 0 && matrix[7] === 0 && matrix[11] === 0 && matrix[15] === 1 &&
      !('translation' in node || 'rotation' in node || 'scale' in node));
    return new Matrix4().fromArray(matrix);
  }
  valid(vector(translation, 3) && vector(rotation, 4) && vector(scale, 3) &&
    Math.abs(Math.hypot(...rotation) - 1) < 0.0001);
  return new Matrix4().compose(new Vector3(...translation), new Quaternion(...rotation), new Vector3(...scale));
}

// Same limits and scene policy as Instafy's AR viewer, with only the solid
// material subset exported by the Blender skill. No network-capable loader.
function model(file) {
  const u32 = n => file.readUInt32LE(n);
  valid(file.length >= 32 && file.length % 4 === 0 && u32(0) === 0x46546c67 && u32(4) === 2 &&
    u32(8) === file.length && u32(16) === 0x4e4f534a);
  const length = u32(12), bin = 28 + length;
  valid(length <= 2 * MiB && length % 4 === 0 && bin < file.length && u32(bin-4) === 0x004e4942 &&
    u32(bin-8) === file.length - bin);
  const banned = new Set(['uri', 'extensions', 'extensionsRequired', 'extensionsUsed', 'images', 'textures',
    'animations', 'skins', 'skin', 'targets', 'weights', 'sparse', 'cameras', 'camera', '__proto__', 'constructor', 'prototype']);
  const doc = JSON.parse(utf8.decode(file.subarray(20, 20 + length)), (k, v) => {
    valid(!banned.has(k) && !k.endsWith('Texture') && (typeof v !== 'number' || Number.isFinite(v))
      && (k !== 'name' || typeof v === 'string'));
    return v;
  });
  const { buffers, bufferViews, accessors, scenes, nodes, meshes, materials = [] } = doc;
  valid([buffers, bufferViews, accessors, scenes, nodes, meshes, materials].every(Array.isArray) &&
    doc.asset.version === '2.0' && buffers.length === 1 && scenes.length === 1 && (doc.scene ?? 0) === 0 &&
    nodes.length <= 2048 && Array.isArray(scenes[0].nodes));
  const size = buffers[0].byteLength;
  valid(offset(size) && size <= file.length - bin && size >= file.length - bin - 3);
  for (const mat of materials) {
    const pbr = mat.pbrMetallicRoughness ?? {};
    const color = pbr.baseColorFactor ?? [1, 1, 1, 1];
    valid(vector(color, 4) && color.every(factor) && factor(pbr.metallicFactor ?? 1)
      && factor(pbr.roughnessFactor ?? 1) && ['OPAQUE', 'BLEND', 'MASK'].includes(mat.alphaMode ?? 'OPAQUE')
      && (mat.emissiveFactor === undefined || vector(mat.emissiveFactor, 3) && mat.emissiveFactor.every(factor)));
  }
  let total = 0;
  for (const { buffer, byteOffset: start = 0, byteLength: bytes, byteStride: stride } of bufferViews) {
    valid(buffer === 0 && offset(start) && offset(bytes) && bytes && start + bytes <= size &&
      (stride === undefined || (offset(stride) && stride >= 4 && stride <= 252 && stride % 4 === 0)));
    total += bytes;
  }
  valid(total <= 32 * MiB);
  let covered = 0;
  const data = accessors.map(({ bufferView, count, type, componentType, byteOffset = 0, normalized }) => {
    valid(offset(bufferView) && offset(count) && count && offset(byteOffset) && !normalized);
    const view = bufferViews[bufferView];
    const index = type === 'SCALAR';
    const unit = index ? { 5121: 1, 5123: 2, 5125: 4 }[componentType] : 4;
    valid(Number.isInteger(componentType) && (index ? unit && !view.byteStride :
      componentType === 5126 && ['VEC2', 'VEC3', 'VEC4'].includes(type)));
    const width = index ? unit : unit * Number(type[3]);
    const start = bin + (view.byteOffset ?? 0) + byteOffset, stride = view.byteStride ?? width;
    const span = (count - 1) * stride + width;
    covered += span;
    valid(start % unit === 0 && byteOffset % unit === 0 && stride >= width &&
      byteOffset + span <= view.byteLength && covered <= 32 * MiB);
    if (!index) {
      for (let i = start; i < start + span; i += stride) {
        for (let j = 0; j < width; j += 4) valid(Number.isFinite(file.readFloatLE(i+j)));
      }
    }
    return { type, start, count, stride };
  });

  // Count mesh nodes, not primitives. Traverse only drawn vertices so an
  // unused outlier or an inaccurate accessor min/max can't distort framing.
  const box = bounds(), point = new Vector3(), seen = new Set();
  let parts = 0, corners = 0;
  function draw(p, transform) {
    const { attributes, indices, material, mode = 4 } = p;
    valid(mode === 4 && offset(attributes.POSITION) && (indices === undefined || offset(indices) && data[indices]) &&
      (material === undefined || offset(material) && materials[material]));
    const pos = data[attributes.POSITION], idx = data[indices];
    for (const [k, v] of Object.entries(attributes)) {
      const expected = { POSITION: 'VEC3', NORMAL: 'VEC3', TEXCOORD_0: 'VEC2', TANGENT: 'VEC4' }[k];
      valid(offset(v) && data[v].type === expected && data[v].count === pos.count);
    }
    const n = idx?.count ?? pos.count;
    corners += n;
    valid((!idx || idx.type === 'SCALAR') && n % 3 === 0 && corners <= 3_000_000);
    for (let i = 0; i < n; i++) {
      const v = idx ? file.readUIntLE(idx.start + i * idx.stride, idx.stride) : i;
      valid(v < pos.count);
      const j = pos.start + v * pos.stride;
      point.set(file.readFloatLE(j), file.readFloatLE(j+4), file.readFloatLE(j+8)).applyMatrix4(transform);
      box.add(point.x, point.y, point.z);
    }
  }
  function visit(index, parent, depth) {
    valid(offset(index) && !seen.has(index) && depth <= 64);
    seen.add(index);
    const node = nodes[index], world = localMatrix(node).premultiply(parent);
    if (node.mesh !== undefined) {
      valid(offset(node.mesh));
      const { primitives } = meshes[node.mesh];
      valid(Array.isArray(primitives) && primitives.length);
      for (const primitive of primitives) draw(primitive, world);
      parts++;
    }
    valid(node.children === undefined || Array.isArray(node.children));
    for (const child of node.children ?? []) visit(child, world, depth + 1);
  }
  for (const root of scenes[0].nodes) visit(root, new Matrix4(), 0);
  valid(parts && seen.size === nodes.length && box.range.min.some((v, i) => box.range.max[i] > v));
  return { bounds: box.range, parts };
}

export function inspectModel(bytes) {
  const file = bytesOf(bytes, limits.model);
  try {
    return model(file);
  } catch (e) {
    throw new Error(`Invalid Blender GLB. ${e.message}`, { cause: e });
  }
}
