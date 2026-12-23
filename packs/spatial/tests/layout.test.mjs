import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { modules } from '../.agents/skills/instafy-spatial/lib/dependencies.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { create, load, update } from '../.agents/skills/instafy-spatial/lib/layout.mjs';
import { gaussianPly, spz, triangle } from './fixtures.mjs';

const cli = fileURLToPath(new URL('../.agents/skills/instafy-spatial/spatial.mjs', import.meta.url));

function workspace(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }));
  return {
    dir: path.join(cwd, 'sites', 'studio'),
    write(name, bytes) { fs.writeFileSync(path.join(cwd, name), bytes); },
    run(command, ...args) {
      return JSON.parse(execFileSync(process.execPath, [cli, command, 'sites/studio', ...args], { cwd, stdio: 'pipe' }));
    }
  };
}

test('restart between commands, place a second instance and replace just the selection', t => {
  const { dir, write, run } = workspace(t);
  const original = triangle();
  write('model.glb', original);
  write('new.glb', triangle(doc => { doc.nodes[1].scale[0] = 4; }));
  write('hall.spz', spz(3));
  const first = run('create', '--room', 'hall.spz', '--model', 'model.glb', '--floor', '-1.5', '--x', '1');
  assert.equal(first.room.up, 'y');
  assert.equal(first.room.floor, -1.5);
  const next = run('add', 'model.glb', '--z', '-0.4');
  assert.equal(next.models[1].z, -0.4);
  assert.notEqual(first.selected, next.selected);
  assert.equal(fs.readdirSync(path.join(dir, 'assets')).length, 2);
  const moved = run('move', 'selected', '--x', '2', '--yaw', '450', '--scale', '1.2');
  const current = moved.models[1];
  assert.equal(current.x, 2);
  assert.equal(current.yaw, 90);
  assert.equal(current.scale, 1.2);
  const changed = run('replace', next.selected, 'new.glb');
  assert.deepEqual(changed.models[0], first.models[0]);
  assert.notEqual(changed.models[1].url, current.url);
  assert.deepEqual(changed.models[1], { ...current, name: 'new.glb', url: changed.models[1].url, bounds: changed.models[1].bounds });
  assert.deepEqual(run('show'), changed);
  assert.equal(run('select', first.selected).selected, first.selected);
  assert.equal(run('remove', 'selected').selected, null);
  assert.throws(() => run('move', 'selected', '--z', '1'), /No selection/);
  assert.deepEqual(fs.readFileSync(path.join(dir, first.models[0].url)), original);
});

test('reject partial creation and preserve the last good layout on a failed edit', t => {
  const { dir, write, run } = workspace(t);
  write('scan.PLY', gaussianPly());
  write('bad.glb', 'invalid');
  assert.throws(() => run('create', '--room', 'scan.PLY', '--model', 'bad.glb'), /Invalid Blender GLB/);
  assert.equal(fs.existsSync(dir), false);
  run('create');
  fs.rmdirSync(path.join(dir, 'assets')); // an empty directory is absent after checkout
  assert.equal(run('room', 'scan.PLY').room.up, '-y');
  const valid = run('align', '--up', '-z', '--floor=-1', '--scale', '0.5');
  assert.equal(valid.room.up, '-z');
  assert.equal(valid.room.scale, 0.5);
  assert.throws(() => run('align', '--scale', '0'), /scale/);
  assert.throws(() => run('room', 'scan.PLY'), /already has a scan/);
  assert.throws(() => run('create'), /exists/);
  assert.deepEqual(load(dir), valid);
});

test('bounded layouts, selected IDs, stable revision and regular files only', t => {
  const { dir } = workspace(t);
  fs.mkdirSync(path.dirname(dir));
  create(dir);
  const model = { name: 'chair.glb', bytes: triangle() };
  for (let i = 0; i < 12; i++) update(dir, { type: 'add' }, model, i);
  assert.throws(() => update(dir, { type: 'add' }, model), /12 models/);
  assert.throws(() => update(dir, { type: 'select', id: 'missing' }), /existing model/);
  assert.throws(() => update(dir, { type: 'select', id: null }, null, 2), /layout changed/);
  assert.equal(load(dir).revision, 12);
  fs.renameSync(path.join(dir, 'assets'), path.join(dir, 'old'));
  fs.symlinkSync('old', path.join(dir, 'assets'));
  assert.throws(() => load(dir), /local assets/);
});

test('restored skill uses the machine cache without writing dependencies to the workspace', t => {
  const { dir } = workspace(t);
  const home = path.resolve(dir, '../..');
  const copy = path.join(home, 'space', '.agents', 'skills', 'instafy-spatial');
  fs.cpSync(path.dirname(cli), copy, {
    recursive: true, filter: source => path.basename(source) !== 'node_modules'
  });
  const digest = createHash('sha256').update(fs.readFileSync(path.join(copy, 'package.json')))
    .update('\0').update(fs.readFileSync(path.join(copy, 'package-lock.json'))).digest('hex');
  const cached = path.join(home, '.cache', 'instafy-spatial', digest);
  fs.mkdirSync(cached, { recursive: true });
  fs.symlinkSync(modules, path.join(cached, 'node_modules'), 'junction');
  const created = execFileSync(process.execPath, [path.join(copy, 'spatial.mjs'), 'create', dir], {
    env: { ...process.env, HOME: home, USERPROFILE: home, INSTAFY_CACHE_DIR: '', PATH: '' }
  });
  assert.equal(JSON.parse(created).revision, 0);
  assert.equal(fs.existsSync(path.join(copy, 'node_modules')), false);
});
