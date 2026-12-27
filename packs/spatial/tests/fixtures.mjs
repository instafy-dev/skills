import zlib from 'node:zlib';

export const fields = 'z x y opacity f_dc_0 f_dc_1 f_dc_2 scale_0 scale_1 scale_2 rot_0 rot_1 rot_2 rot_3';
export const floats = values => Buffer.from(Float32Array.from(values).buffer);
export function ply(rows, data) {
  const header = ['ply', 'format binary_little_endian 1.0', 'comment Gaussian', ...rows.flatMap(
    ([section, type, names]) => ['element ' + section, ...names.split(' ').map(k => 'property ' + type + ' ' + k)]
  ), 'end_header', ''].join('\n');
  return Buffer.concat([Buffer.from(header), data]);
}

export function spz(version, degree = 0) {
  const head = Buffer.alloc(version === 4 ? 32 : 16);
  head.write('NGSP');
  head[4] = version;
  head[8] = 2;
  head[12] = degree;
  head[13] = 12;
  const widths = [9, 1, 3, 3, version === 2 ? 3 : 4];
  if (degree) widths.push(3 * degree * (degree + 2));
  const parts = widths.map(n => Buffer.alloc(n * 2));
  [-1, 2, 3, 1, -2, -3].forEach((value, i) => parts[0].writeIntLE(value * 4096, 3 * i, 3));
  parts[1].fill(255);
  parts[2].fill(128);
  parts[3].fill(124);
  if (version === 2) parts[4].fill(128);
  else parts[4][3] = parts[4][7] = 0xc0;
  if (version !== 4) return zlib.gzipSync(Buffer.concat([head, ...parts]));
  head[15] = widths.length;
  head[16] = 32;
  const toc = Buffer.alloc(widths.length * 16);
  const streams = parts.map((p, i) => {
    const data = zlib.zstdCompressSync(p);
    toc.writeBigUInt64LE(BigInt(data.length), i * 16);
    toc.writeBigUInt64LE(BigInt(p.length), i * 16 + 8);
    return data;
  });
  return Buffer.concat([head, toc, ...streams]);
}

export function triangle(change = () => {}) {
  const bin = Buffer.alloc(72);
  for (const [i, v] of [[1, 1], [2, 1], [3, 999]]) bin.writeFloatLE(v, 16*i + (i === 2 ? 4 : 0));
  [0, 1, 2].forEach((v, i) => bin.writeUInt16LE(v, 64 + i*2));
  const doc = {
    asset: { version: '2.0' }, scenes: [{ nodes: [0] }],
    nodes: [{ children: [1], translation: [10, 0, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] },
      { mesh: 0, translation: [1, 0, 0], scale: [2, 3, 1] }],
    buffers: [{ byteLength: 70 }],
    bufferViews: [{ buffer: 0, byteLength: 64, byteStride: 16 }, { buffer: 0, byteOffset: 64, byteLength: 6 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [999, 1, 0] },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  };
  change(doc, bin);
  return glb(doc, bin);
}

function glb(doc, bin) {
  const json = Buffer.from(JSON.stringify(doc));
  const padded = Math.ceil(json.length/4)*4;
  const header = Buffer.alloc(28 + padded, 32);
  [0x46546c67, 2, header.length+bin.length, padded, 0x4e4f534a].forEach((v, i) => header.writeUInt32LE(v, 4*i));
  json.copy(header, 20);
  header.writeUInt32LE(bin.length, 20+padded);
  header.writeUInt32LE(0x004e4942, 24+padded);
  return Buffer.concat([header, bin]);
}

// One indexed cube instanced as four narrow feet and a broad tabletop.
// The translated root checks alignment independent of the authored origin.
export function table(material = {}) {
  const positions = floats([-.5,0,-.5, .5,0,-.5, .5,0,.5, -.5,0,.5,
    -.5,1,-.5, .5,1,-.5, .5,1,.5, -.5,1,.5]);
  const indices = Buffer.from([0,1,2, 0,2,3, 4,6,5, 4,7,6, 0,5,1, 0,4,5,
    1,6,2, 1,5,6, 2,7,3, 2,6,7, 3,4,0, 3,7,4]);
  const bin = Buffer.concat([positions, indices]);
  const nodes = [{ translation: [5, 3, -6], children: [1,2,3,4,5] },
    { mesh: 0, scale: [1, .08, .7], translation: [0, .64, 0] }];
  for (const x of [-.4, .4]) for (const z of [-.26, .26]) {
    nodes.push({ mesh: 0, scale: [.07, .64, .07], translation: [x, 0, z] });
  }
  return glb({
    asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes,
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteLength: positions.length },
      { buffer: 0, byteOffset: positions.length, byteLength: indices.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3',
      min: [-.5,0,-.5], max: [.5,1,.5] },
      { bufferView: 1, componentType: 5121, count: indices.length, type: 'SCALAR' }],
    materials: [material],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
  }, bin);
}

export function gaussianPly(points = [[-1, 0, 0], [1, 2, 1]]) {
  const values = points.flatMap(([x, y, z]) => [z, x, y, 1, 0, 0, 0, -3, -3, -3, 1, 0, 0, 0]);
  return ply([['vertex ' + points.length, 'float', fields]], floats(values));
}

export function roomPoints() {
  // A short central cylinder in an open room with a tall, sparse perimeter.
  const points = [];
  for (let i = 0; i < 80; i++) {
    const x = Math.cos(i * Math.PI / 40), z = Math.sin(i * Math.PI / 40);
    for (let j = 0; j < 20; j++) points.push([.65 * x, .4 + 1.4 * j / 20, .6 * z]);
    for (let j = 0; j < 8; j++) points.push([3 * x, 4 * j / 7, 3 * z]);
  }
  return points;
}
