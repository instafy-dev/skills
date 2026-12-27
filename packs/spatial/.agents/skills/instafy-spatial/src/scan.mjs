import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectRoom, limits } from './inspect.mjs';
import { readFile } from './layout.mjs';

const rawLimit = 64 * 1024 ** 2;
const maxCount = 1_000_000;
const extension = file => path.extname(file).toLowerCase().slice(1);

// Classic headerless .splat records: XYZ, scales, RGBA and a byte quaternion.
// These checks establish plausible records, not a physical scale or up axis.
function rawScan(data) {
  if (!data.length || data.length % 32) throw new Error('Expected 32-byte .splat records.');
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < data.length; i += 32) {
    for (let j = 0; j < 3; j++) {
      const value = data.readFloatLE(i + j * 4), scale = data.readFloatLE(i + 12 + j * 4);
      if (!Number.isFinite(value) || !Number.isFinite(scale) || scale <= 0) {
        throw new Error('Invalid .splat position or scale.');
      }
      min[j] = Math.min(min[j], value);
      max[j] = Math.max(max[j], value);
    }
    if (data.readUInt32LE(i + 28) === 0x80808080) throw new Error('Invalid .splat quaternion.');
  }
  return { count: data.length / 32, bounds: { min, max } };
}

export function inspectScan(input, up) {
  const format = extension(input);
  const raw = format === 'splat';
  if (!raw && format !== 'spz' && format !== 'ply') throw new Error('Choose a .splat, .spz or Gaussian .ply file.');
  if (up !== undefined && (raw || !['y', '-y', 'z', '-z'].includes(up))) {
    throw new Error('Use --up y, -y, z or -z with an SPZ or Gaussian PLY.');
  }
  const data = readFile(input, raw ? rawLimit : limits.room);
  const info = raw ? rawScan(data) : inspectRoom(data, format, up, { suggestFloor: true });
  return { format, bytes: data.length, ready: !raw, upHint: info.opening?.up ?? up ?? (format === 'spz' ? 'y' : '-y'), ...info };
}

// Only this explicit conversion needs PlayCanvas. Keep npm outside the
// workspace and pass fixed private staging names, never user paths or flags.
export function prepareScan(input, output, count = maxCount) {
  if (extension(input) !== 'splat' || extension(output) !== 'spz') {
    throw new Error('Prepare a classic .splat file into a new .spz file.');
  }
  if (!Number.isInteger(count) || count < 1 || count > maxCount) {
    throw new Error('Choose a target count between 1 and 1,000,000.');
  }
  if (fs.lstatSync(output, { throwIfNoEntry: false })) throw new Error('Choose a new SPZ filename.');
  const data = readFile(input, rawLimit);
  const source = rawScan(data);
  // SPZ v3 here uses signed 24-bit coordinates with 12 fractional bits.
  // The encoder silently wraps positions outside this range.
  if (source.bounds.min.some(v => v < -2048) || source.bounds.max.some(v => v > 2048 - 1 / 4096)) {
    throw new Error('Recenter or rescale the scan before SPZ conversion. Its positions exceed the SPZ range.');
  }
  const project = process.env.INSTAFY_CACHE_DIR || '';
  const cache = path.isAbsolute(project) ? ['--cache', path.join(project, 'instafy-spatial', 'npm')] : [];
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-prepare-'));
  const transform = (...args) => execFileSync('npm', [
    'exec', ...cache, '--package=@playcanvas/splat-transform@3.13.1', '--prefer-offline',
    '--ignore-scripts', '--no-fund', '--no-audit', '--yes', '--', 'splat-transform', ...args
  ], { cwd, timeout: 600_000, stdio: ['ignore', 'ignore', 'inherit'] });
  try {
    fs.writeFileSync(path.join(cwd, 'package.json'), '{"private":true}');
    fs.writeFileSync(path.join(cwd, 'input.splat'), data, { mode: 0o600 });
    const reduce = source.count > count;
    // Decimation must write PLY first. Hosted machines may lack WebGPU.
    if (reduce) transform('input.splat', ...(process.platform === 'linux' ? ['--gpu', 'cpu'] : []),
      '--decimate', String(count), 'reduced.ply');
    transform(reduce ? 'reduced.ply' : 'input.splat', '--spz-version', '3', 'output.spz');
    const result = readFile(path.join(cwd, 'output.spz'), limits.room);
    const info = inspectRoom(result, 'spz', '-y', { suggestFloor: true });
    if (info.count > count) throw new Error('Converted scan exceeds the requested count.');
    fs.writeFileSync(output, result, { flag: 'wx', mode: 0o600 });
    return { format: 'spz', bytes: result.length, ready: true, upHint: '-y', ...info, sourceCount: source.count };
  } finally { fs.rmSync(cwd, { force: true, recursive: true }); }
}
