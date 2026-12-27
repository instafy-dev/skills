import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import { inspectModel, inspectRoom } from '../.agents/skills/instafy-spatial/src/inspect.mjs';

import { fields, floats, gaussianPly, ply, roomPoints, spz, triangle } from './fixtures.mjs';

const expected = { count: 2, bounds: { min: [-1, -2, -3], max: [1, 2, 3] } };
test('Gaussian PLY reads actual field offsets and leaves native axes intact', () => {
  const record = [3, 1, 2, 1, 0, 0, 0, -3, -3, -3, 1, 0, 0, 0];
  const bytes = ply([['vertex 2', 'float', fields]], floats([...record, ...record.map(x => -x)]));
  assert.deepEqual(inspectRoom(new Uint8Array(bytes), 'ply'), expected);
  assert.throws(() => inspectRoom(bytes.subarray(0, -1), 'ply'), /length/);
  assert.throws(() => inspectRoom(bytes, 'splat'), /spz/);
  const ordinary = ply([['vertex 1', 'float', 'x y z red green blue']], floats(Array(6).fill(0)));
  assert.throws(() => inspectRoom(ordinary, 'ply'), /Gaussian/);
  for (const [field, value] of [['rot_0', 0], ['scale_0', 200], ['z', NaN]]) {
    const row = record.with(fields.split(' ').indexOf(field), value);
    assert.throws(() => inspectRoom(ply([['vertex 1', 'float', fields]], floats(row)), 'ply'), /PLY/);
  }
  for (const n of [0, 1000001]) {
    assert.throws(() => inspectRoom(ply([['vertex ' + n, 'float', fields]], Buffer.alloc(0)), 'ply'), /splats/);
  }
});

test('camera focus trims remote splats without losing true bounds', () => {
  const points = Array.from({ length: 4096 }, (_, i) => [i % 7, i % 4, -(i % 5)]);
  assert.equal(inspectRoom(gaussianPly(points), 'ply').focusBounds, undefined);
  const scan = inspectRoom(gaussianPly([...points, [200, -210, 220]]), 'ply');
  assert.deepEqual(scan.bounds, { min: [0, -210, -4], max: [200, 3, 220] });
  assert.deepEqual(scan.focusBounds, { min: [0, 0, -4], max: [6, 3, -0] });
});

test('SuperSplat PLY decodes 11/10/11 positions across a chunk boundary', () => {
  const rows = [
    ['chunk 2', 'float', 'min_x min_y min_z max_x max_y max_z min_scale_x min_scale_y min_scale_z max_scale_x max_scale_y max_scale_z'],
    ['vertex 257', 'uint', 'packed_color packed_rotation packed_position packed_scale'],
    ['sh 257', 'uchar', Array.from({ length: 9 }, (_, i) => 'f_rest_' + i).join(' ')],
  ];
  const data = Buffer.alloc(257 * (16 + 9));
  data.writeUInt32LE(0xffffffff, 16 * 256 + 8);
  const ranges = floats([-1, -2, -3, 9, 9, 9, -5, -5, -5, 0, 0, 0, -9, -9, -9, 1, 2, 3, -5, -5, -5, 0, 0, 0]);
  const file = ply(rows, Buffer.concat([ranges, data]));
  assert.deepEqual(inspectRoom(file, 'ply'), { ...expected, count: 257 });
  file.writeFloatLE(-2, file.length - data.length - ranges.length + 12);
  assert.throws(() => inspectRoom(file, 'ply'), /range/);
});

test('gzip SPZ 2/3 validates count, format, signed fixed-point centers and decoded size', () => {
  for (const v of [2, 3]) for (const d of [0, 1, 2, 3]) assert.deepEqual(inspectRoom(spz(v, d), 'spz'), expected);
  const valid = spz(3);
  assert.throws(() => inspectRoom(valid.subarray(0, -1), 'spz'), /SPZ/);
  for (const [offset, value] of [[0, 0], [4, 4], [8, 3], [8, 0], [12, 4], [13, 32], [14, 128], [15, 1]]) {
    const data = zlib.gunzipSync(valid);
    data[offset] = value;
    assert.throws(() => inspectRoom(zlib.gzipSync(data), 'spz'), /SPZ/);
  }
  valid.writeUInt32LE(66_000_000, valid.length - 4);
  assert.throws(() => inspectRoom(valid, 'spz'), /decoded size/);
  const mismatched = zlib.gzipSync(Buffer.alloc(1024 * 1024));
  mismatched.writeUInt32LE(64, mismatched.length - 4);
  assert.throws(() => inspectRoom(mismatched, 'spz'), /SPZ/);
});

test('SPZ 4 validates every Zstd stream and the complete unextended directory', {
  skip: !zlib.zstdCompressSync,
}, () => {
  for (const d of [0, 1, 2, 3]) assert.deepEqual(inspectRoom(spz(4, d), 'spz'), expected);
  const file = spz(4);
  for (const i of [15, 16, 20, 32, 40, 112]) {
    const bad = Buffer.from(file);
    bad[i] ^= 1;
    assert.throws(() => inspectRoom(bad, 'spz'), /SPZ/);
  }
  assert.throws(() => inspectRoom(file.subarray(0, -1), 'spz'), /SPZ/);
  assert.throws(() => inspectRoom(Buffer.concat([file, Buffer.alloc(4)]), 'spz'), /SPZ/);
  const expanded = zlib.zstdCompressSync(Buffer.alloc(1024 * 1024));
  const tooLarge = Buffer.concat([file.subarray(0, 112), expanded, file.subarray(112 + file.readUInt32LE(32))]);
  tooLarge.writeUInt32LE(expanded.length, 32);
  assert.throws(() => inspectRoom(tooLarge, 'spz'), /SPZ/);
});

test('GLB follows indexed corners, stride, hierarchy, TRS and matrix transforms', () => {
  const { bounds, parts } = inspectModel(triangle());
  assert.equal(parts, 1);
  assert.deepEqual([...bounds.min,...bounds.max].map(Math.round),[7, 1, 0, 10, 3, 0]);
  const matrix = triangle(d => {
    d.nodes = [{ mesh: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 7, 5, 4, 1] }];
    d.meshes[0].primitives.push(d.meshes[0].primitives[0]);
  });
  assert.deepEqual(inspectModel(matrix),{ parts: 1, bounds: { min: [7, 5, 4], max: [8, 6, 4] } });
});

test('GLB rejects external resources, non-static or malformed data and excessive input', () => {
  for (const mutate of [
    d => d.buffers[0].uri = 'remote.bin', d => d.images = [{}], d => d.animations = [{}],
    d => d.materials = [{ pbrMetallicRoughness: { baseColorFactor: [1, 2, 3] } }],
    d => d.nodes[1].extensions = {}, d => d.nodes[1].children = [0], d => d.nodes[0].children = [1, 1],
    d => d.accessors[0].count = 9, d => d.bufferViews[0].byteStride = 8,
    d => d.meshes[0].primitives[0].mode = 1, d => d.nodes[0].rotation = [0, 0, 0, 0],
    (_, bin) => bin.writeUInt16LE(4, 64), (_, bin) => bin.writeFloatLE(NaN, 0),
  ]) assert.throws(() => inspectModel(triangle(mutate)), /GLB/);
  assert.throws(() => inspectModel(triangle().subarray(1)), /GLB/);
  assert.throws(() => inspectModel(Buffer.alloc(12 * 1024 * 1024 + 1)), /12 MiB/);
});

test('room imports must fit the hosted workspace blob limit', () => {
  assert.throws(() => inspectRoom(Buffer.alloc(20 * 1024 ** 2 + 1), 'spz'), /20 MiB/);
});

test('the opening camera uses detail above the floor, skips near obstructions and respects requested axes', () => {
  const points = roomPoints();
  const camera = (sample, up) => inspectRoom(gaussianPly(sample), 'ply', up).opening;
  const { up, eye, target } = camera(points);
  assert.equal(up, 'y');
  assert.ok(Math.hypot(target[0], target[2]) < .2 && target[1] > .4 && target[1] < 1.8);
  assert.ok(Math.hypot(eye[0], eye[2]) < 3 && eye[1] > target[1]);
  const moved = camera([...points, ...Array(80).fill(eye), [500, -200, 300]]);
  assert.ok(Math.hypot(moved.eye[0] - eye[0], moved.eye[2] - eye[2]) > 1);
  assert.ok(Math.hypot(moved.target[0], moved.target[2]) < .2);
  assert.equal(camera(points.map(([x, y, z]) => [x + 20, 2 - y, -z])).up, '-y');
  for (const sign of [-1, 1]) {
    const axis = sign === 1 ? 'z' : '-z';
    const rotated = points.map(([x, y, z]) => [x, -sign * z, sign * y]);
    assert.deepEqual(camera(rotated, axis), { up: axis, eye, target });
  }
  assert.equal(camera(points.slice(0, 100)), undefined);
  assert.equal(camera(points.map(([x, , z]) => [x, 0, z])), undefined);
});
