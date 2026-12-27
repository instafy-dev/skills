import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspectScan, prepareScan } from '../.agents/skills/instafy-spatial/src/scan.mjs';
import { gaussianPly, spz } from './fixtures.mjs';

const cli = fileURLToPath(new URL('../.agents/skills/instafy-spatial/spatial.mjs', import.meta.url));

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = name => path.join(dir, name);
  const bytes = Buffer.alloc(96);
  for (let i = 0; i < 3; i++) {
    [i, -i, 1, 0.1, 0.2, 0.3].forEach((value, j) => bytes.writeFloatLE(value, i * 32 + j * 4));
    bytes.fill(255, i * 32 + 24, i * 32 + 29);
    bytes.fill(128, i * 32 + 29, i * 32 + 32);
  }
  const input = file('sample 1.splat'), output = file('result.spz');
  fs.writeFileSync(input, bytes);
  return { dir, file, input, output, bytes };
}

test('inspection distinguishes imported native axes from raw preparation hints', t => {
  const { file, input, bytes } = fixture(t);
  fs.writeFileSync(file('scene.PLY'), gaussianPly());
  fs.writeFileSync(file('scene.spz'), spz(3));
  assert.deepEqual(inspectScan(input), {
    format: 'splat', ready: false, count: 3, bytes: bytes.length, upHint: '-y',
    bounds: { min: [0, -2, 1], max: [2, -0, 1] }
  });
  const ply = inspectScan(file('scene.PLY'));
  assert.equal(ply.ready, true);
  assert.equal(ply.upHint, '-y');
  const scan = inspectScan(file('scene.spz'));
  assert.equal(scan.upHint, 'y');
  assert.equal(scan.count, 2);
  assert.deepEqual(scan.bounds.min, [-1, -2, -3]);
});

test('reject invalid raw records, bad targets and existing outputs before conversion', t => {
  const { file, input, output, bytes } = fixture(t);
  for (const n of [-1, 0, NaN, 1.5, 1_000_001]) assert.throws(() => prepareScan(input, output, n), /count/);
  assert.throws(() => prepareScan(input, file('result.ply')), /new .spz/);
  fs.writeFileSync(output, 'existing');
  assert.throws(() => prepareScan(input, output), /new SPZ/);
  assert.equal(fs.readFileSync(output, 'utf8'), 'existing');
  for (const [offset, value] of [[0, NaN], [12, 0], [52, Infinity], [28, 0x80808080]]) {
    const bad = Buffer.from(bytes);
    if (offset === 28) bad.writeUInt32LE(value, offset);
    else bad.writeFloatLE(value, offset);
    fs.writeFileSync(input, bad);
    assert.throws(() => inspectScan(input), /Invalid .splat/);
  }
  const far = Buffer.from(bytes);
  far.writeFloatLE(9000);
  fs.writeFileSync(input, far);
  assert.throws(() => prepareScan(input, file('far.spz')), /SPZ range/);
  fs.writeFileSync(input, bytes.subarray(1));
  assert.throws(() => inspectScan(input), /32-byte/);
});

test('prepare stages files privately, validates transformed bytes and preserves the original',
  { skip: process.platform === 'win32' }, t => {
    const { dir, file, input, output, bytes } = fixture(t);
    // Stand in for the optional npm tool without fetching packages in CI.
    fs.writeFileSync(file('npm'), `#!/bin/sh
set -eu
cmp input.splat "$SOURCE"
echo "$PWD" >> "$CALLS"
case "$*" in
  *"--decimate 2 reduced.ply") touch reduced.ply ;;
  *"reduced.ply --spz-version 3 output.spz") test -f reduced.ply; cp "$RESULT" output.spz ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
    const env = { HOME: dir, TMPDIR: dir, PATH: dir + ':' + process.env.PATH,
      SOURCE: input, CALLS: file('calls'), RESULT: file('converted') };
    const prepare = () => execFileSync(process.execPath, [cli, 'prepare', input, output, '--count', '2'],
      { cwd: dir, env, stdio: 'pipe' });
    fs.writeFileSync(env.RESULT, 'invalid');
    assert.throws(prepare, /Invalid SPZ/);
    assert.equal(fs.existsSync(output), false);
    fs.writeFileSync(env.RESULT, spz(3));
    const info = JSON.parse(prepare());
    assert.equal(info.sourceCount, 3);
    assert.equal(info.count, 2);
    assert.equal(info.upHint, '-y');
    assert.deepEqual(fs.readFileSync(output), spz(3));
    assert.deepEqual(fs.readFileSync(input), bytes);
    for (const folder of fs.readFileSync(env.CALLS, 'utf8').trim().split('\n')) {
      assert.equal(fs.existsSync(folder), false);
    }
  });
