import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { modules } from '../.agents/skills/instafy-spatial/src/dependencies.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { create, load, update } from '../.agents/skills/instafy-spatial/src/layout.mjs';
import { gaussianPly, roomPoints, spz, triangle } from './fixtures.mjs';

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

test('camera estimation survives reopen, respects explicit alignment and can upgrade an older layout', t => {
  const { dir, write, run } = workspace(t);
  const bytes = gaussianPly(roomPoints());
  write('demo.ply', bytes);
  write('model.glb', triangle());
  const first = run('create', '--room', 'demo.ply', '--model', 'model.glb', '--x', '2');
  assert.equal(first.room.up, 'y');
  assert.equal(first.room.opening.up, 'y');
  const adjusted = run('align', '--scale', '0.5', '--floor', '0.1');
  assert.deepEqual(adjusted.room.opening, first.room.opening);
  const file = path.join(dir, 'scene.json');
  fs.writeFileSync(file, JSON.stringify({
    ...adjusted, room: { ...adjusted.room, opening: { up: 'y', eye: [3], target: [0] } }
  }));
  assert.throws(() => load(dir), /viewpoint/);
  delete adjusted.room.opening;
  fs.writeFileSync(file, JSON.stringify(adjusted));
  assert.deepEqual(run('show'), adjusted);
  const upgraded = run('align', '--up', 'y');
  assert.deepEqual(upgraded.room.opening, first.room.opening);
  const flipped = run('align', '--up', '-y');
  assert.equal(flipped.room.up, '-y');
  assert.ok(!flipped.room.opening || flipped.room.opening.up === '-y');
  assert.equal(flipped.selected, first.selected);
  assert.deepEqual(flipped.models, first.models);
  assert.deepEqual(fs.readFileSync(path.join(dir, flipped.room.url)), bytes);
});

test('resolve a saved instance by bytes and replace just that copy after a restart', t => {
  const { dir, write, run } = workspace(t);
  const original = triangle();
  const revised = triangle(doc => { doc.nodes[1].scale[0] = 4; });
  write('old.glb', original);
  const first = run('create', '--model', 'old.glb');
  run('add', 'old.glb', '--x', '2', '--z', '-1', '--yaw', '45', '--scale', '1.2');
  // Existing layouts persist a display label and asset, no editable source path.
  fs.unlinkSync(path.join(dir, '.template.json'));
  write('old.glb', revised);
  write('table.glb', original);
  const { model, glb, expect } = run('source', 'selected');
  assert.equal(glb, 'table.glb');
  assert.equal(model.id, run('show').selected);
  assert.throws(() => run('replace', first.selected, 'old.glb', '--expect', expect), /changed/);
  write('table-v2.glb', revised);
  const next = run('replace', model.id, 'table-v2.glb', '--expect', expect);
  assert.deepEqual(next.models[0], first.models[0]);
  assert.deepEqual(next.models[1], { ...model, name: 'table-v2.glb', url: next.models[1].url, bounds: next.models[1].bounds });
  assert.deepEqual(fs.readFileSync(path.join(dir, next.models[1].url)), revised);
  assert.deepEqual(fs.readFileSync(path.join(dir, model.url)), original);
  assert.deepEqual(fs.readFileSync(path.resolve(dir, '../../table.glb')), original);
  assert.equal(run('source', 'selected', '--glb', 'table-v2.glb').glb, 'table-v2.glb');
});

test('wait for an explicit source when absent or ambiguous, without recursing or following links', t => {
  const { dir, write, run } = workspace(t);
  const root = path.resolve(dir, '../..');
  fs.mkdirSync(path.join(root, 'models'));
  write('models/seat.glb', triangle());
  run('create', '--model', 'models/seat.glb');
  fs.symlinkSync('models/seat.glb', path.join(root, 'seat.glb'));
  fs.linkSync(path.join(root, 'models/seat.glb'), path.join(root, 'linked.glb'));
  assert.equal(run('source', 'selected').reason, 'missing');
  for (const glb of ['seat.glb', 'linked.glb', 'models/seat.glb', '../seat.glb']) {
    assert.throws(() => run('source', 'selected', '--glb', glb), /matching root GLB/);
  }
  write('one.glb', triangle());
  write('two.glb', triangle());
  const ambiguous = run('source', 'selected');
  assert.equal(ambiguous.reason, 'ambiguous');
  assert.equal(ambiguous.expect, undefined);
  assert.ok(run('source', 'selected', '--glb', 'one.glb').expect);
  run('select', 'none');
  assert.throws(() => run('source', 'selected'), /No selection/);
});

test('a bounded search never presents a partial match as unique', t => {
  const { write, run } = workspace(t);
  write('model.glb', triangle());
  run('create', '--model', 'model.glb');
  for (let i = 0; i < 1024; ++i) write('note-' + i, '');
  const result = run('source', 'selected');
  assert.equal(result.reason, 'limit');
  assert.equal(result.expect, undefined);
  assert.equal(run('source', 'selected', '--glb', 'model.glb').glb, 'model.glb');
});

test('checked replace stops on changed source, asset, selection or same-revision History restore', t => {
  const { dir, write, run } = workspace(t);
  const changed = triangle(doc => { doc.nodes[1].scale[0] = 4; });
  write('a.glb', triangle());
  write('next.glb', changed);
  const first = run('create', '--model', 'a.glb');
  const scene = run('add', 'a.glb');
  const { model, expect } = run('source', 'selected');
  const replace = () => run('replace', model.id, 'next.glb', '--expect', expect);
  write('a.glb', changed);
  assert.throws(replace, /matching root GLB/);
  write('a.glb', triangle());
  fs.writeFileSync(path.join(dir, model.url), changed);
  assert.throws(replace, /asset/);
  fs.writeFileSync(path.join(dir, model.url), triangle());
  run('select', first.selected);
  assert.throws(replace, /changed/);
  fs.writeFileSync(path.join(dir, 'scene.json'), JSON.stringify({ ...scene, title: 'Restored' }));
  assert.throws(replace, /changed/);
  assert.equal(run('show').title, 'Restored');
  assert.equal(fs.readdirSync(path.join(dir, 'assets')).length, 1);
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

test('new layouts record the exact viewer version and moving a model retains it', t => {
  const { dir, write, run } = workspace(t);
  write('model.glb', triangle());
  run('create', '--model', 'model.glb');
  const hash = data => createHash('sha256').update(data).digest('hex');
  const hashes = {};
  for (const file of ['client.js', 'index.html', 'stage.js', 'viewer.css', 'viewer.js']) {
    const source = fs.readFileSync(path.join(path.dirname(cli), 'viewer', file));
    assert.deepEqual(fs.readFileSync(path.join(dir, file)), source);
    hashes[file] = hash(source);
  }
  const receipt = fs.readFileSync(path.join(dir, '.template.json'));
  assert.deepEqual(JSON.parse(receipt), {
    schema: 1, generator: 'instafy-spatial', version: hash(JSON.stringify(hashes)), hashes
  });
  run('move', 'selected', '--x', '2');
  assert.deepEqual(fs.readFileSync(path.join(dir, '.template.json')), receipt);
});

test('a damaged viewer copy never publishes the layout', t => {
  const { dir, write, run } = workspace(t);
  const cwd = path.resolve(dir, '../..');
  write('damage.mjs', `
    import fs from 'node:fs';
    const copy = fs.copyFileSync;
    fs.copyFileSync = (src, dst, flags) => {
      copy(src, dst, flags);
      if (dst.endsWith('viewer.css')) fs.writeFileSync(dst, 'damaged');
    };
  `);
  assert.throws(() => execFileSync(process.execPath, [
    '--import', './damage.mjs', cli, 'create', 'sites/studio'
  ], { cwd, stdio: 'pipe' }), /verification/);
  assert.deepEqual(fs.readdirSync(path.dirname(dir)), []);
  assert.equal(run('create').revision, 0);
});

test('viewer updates pass explicit actions and only viewer files to the installed binder', t => {
  const { dir, write, run } = workspace(t);
  const cwd = fs.realpathSync(path.resolve(dir, '../..'));
  write('hook.mjs', `
    import { registerHooks } from 'node:module';
    registerHooks({ resolve(name, context, next) {
      return next(name === '/opt/instafy-cli/dist/bind/src/template.mjs'
        ? new URL('./binder.mjs', import.meta.url).href : name, context);
    } });
  `);
  const exec = (command, ...args) => execFileSync(process.execPath,
    ['--import', './hook.mjs', cli, command, 'sites/studio', ...args], { cwd, stdio: 'pipe', env: { PATH: '' } });
  assert.throws(() => exec('plan'), /requires a newer Instafy CLI/);
  write('binder.mjs', 'export function updateTemplate(options) { return options; }');
  const plan = JSON.parse(exec('plan'));
  assert.equal(plan.action, 'plan');
  assert.equal(plan.root, cwd);
  assert.equal(plan.site, path.join(cwd, 'sites/studio'));
  assert.equal(plan.generator, 'instafy-spatial');
  assert.equal(plan.source, path.join(path.dirname(cli), 'viewer'));
  assert.deepEqual(plan.files, ['client.js', 'index.html', 'stage.js', 'viewer.css', 'viewer.js']);
  run('create');
  const receipt = JSON.parse(fs.readFileSync(path.join(dir, '.template.json')));
  assert.equal(plan.versions.at(-1), receipt.version);
  assert.ok(plan.versions.includes('3844bd43c341e7154520aed7e6edcc7f29a10b980551f69b72549214eaba7511'));
  assert.ok(plan.versions.includes('36529abf54819e9709b3e3e58213934ccdad61e6c050f17b1fb2759562b6ce87'));
  assert.ok(plan.versions.includes('dd1032612d8ec84f444b841cc9747f531b5436f2be55e1a7127f40b8327dd7b4'));
  for (const action of ['apply', 'recover']) {
    assert.throws(() => exec(action), /argument count/);
    const planId = 'c'.repeat(64);
    assert.deepEqual(JSON.parse(exec(action, planId)), { ...plan, action, planId });
  }
});
