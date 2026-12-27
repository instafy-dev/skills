import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { create, load, update } from '../.agents/skills/instafy-spatial/src/layout.mjs';
import { preview } from '../.agents/skills/instafy-spatial/src/preview.mjs';
import { addSite } from '../.agents/skills/instafy-spatial/src/site.mjs';
import { spz, triangle } from './fixtures.mjs';

const cli = path.resolve(import.meta.dirname, '../.agents/skills/instafy-spatial/spatial.mjs');
function setup(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }));
  const dir = path.join(cwd, 'demo');
  create(dir, 'Tour');
  update(dir, { type: 'room' }, { name: 'tour.spz', bytes: spz(3) });
  const scene = update(dir, { type: 'add' }, { name: 'model.glb', bytes: triangle() });
  return { dir, cwd, scene, root: path.join(dir, 'experience') };
}

async function serve(t, dir, site) {
  const server = preview(dir, { site });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return (route, init) => fetch('http://127.0.0.1:' + server.address().port + route, init);
}

test('adding a site and editing its code preserves the layout, viewer receipt and original editor', async t => {
  const { dir, cwd, scene, root } = setup(t);
  const old = fs.readFileSync(path.join(dir, '.template.json'));
  const init = () => execFileSync(process.execPath, [cli, 'site', 'demo'], { cwd, stdio: 'pipe' });
  assert.throws(() => preview(dir, { site: true }), /site command/);
  const files = JSON.parse(init()).files;
  assert.equal(files.length, 3);
  assert.deepEqual(load(dir), scene);
  fs.writeFileSync(path.join(root, 'main.js'), 'export const original = true;');
  assert.throws(init, /existing experience/);
  assert.throws(() => preview(dir, { site: true, edit: true }), /view only/);
  const site = await serve(t, dir, true);
  const editor = await serve(t, dir, false);
  assert.equal(await (await site('/?view=1')).text(), fs.readFileSync(path.join(root, 'index.html'), 'utf8'));
  assert.equal(await (await editor('/')).text(), fs.readFileSync(path.join(dir, 'index.html'), 'utf8'));
  assert.equal((await editor('/main.js')).status, 404);
  assert.equal((await site('/edit', { method: 'POST' })).status, 403);
  for (const route of ['/style.css','/client.js','/stage.js','/vendor/spark.module.js','/' + scene.room.url]) {
    assert.equal((await site(route, { method: 'HEAD' })).status, 200);
  }
  update(dir, { type: 'move', id: scene.selected, x: 2 });
  for (const get of [site, editor]) {
    assert.equal((await (await get('/scene.json')).json()).models[0].x, 2);
  }
  assert.equal(await (await site('/main.js')).text(), 'export const original = true;');
  assert.deepEqual(fs.readFileSync(path.join(dir, '.template.json')), old);
});

test('the authored site exposes only its three page files and shared dependencies', async t => {
  const { dir, root } = setup(t);
  addSite(dir);
  const site = await serve(t, dir, true);
  fs.writeFileSync(path.join(root, 'notes.txt'), 'working notes');
  for (const route of ['/chat-check','/notes.txt','/experience/notes.txt','/.template.json','/viewer.js','/viewer.css']) {
    assert.equal((await site(route)).status, 404);
  }
  fs.unlinkSync(path.join(root, 'main.js'));
  fs.linkSync(path.join(root, 'notes.txt'), path.join(root, 'main.js'));
  assert.equal((await site('/main.js')).status, 400);
  fs.renameSync(root, root + '-old');
  fs.symlinkSync(root + '-old', root, 'junction');
  assert.equal((await site('/')).status, 400);
});

test('the checker uses a temporary read-only server and propagates the Instafy checker result',
  { skip: process.platform === 'win32' }, t => {
    const { cwd, dir } = setup(t);
    addSite(dir);
    fs.writeFileSync(path.join(cwd, 'instafy'), `#!/usr/bin/env node
const args = process.argv.slice(2);
const url = 'http://127.0.0.1:' + args[args.indexOf('--port')+1];
Promise.all([fetch(url+'/main.js'), fetch(url+'/scene.json'), fetch(url+'/chat-check')]).then(async ([page,scene,chat]) => {
  console.log(JSON.stringify({args, status: page.status, frame: await chat.text(), readOnly: (await scene.json()).readOnly}));
  process.exitCode = 4;
});
`, { mode: 0o700 });
    const check = (...args) => execFileSync(process.execPath, [cli, 'check', 'demo', ...args], {
      cwd, stdio: 'pipe', env: { PATH: cwd + ':' + process.env.PATH, HOME: cwd }, timeout: 10000
    });
    assert.throws(() => check('--view', '0'), /starting at 1/);
    assert.throws(() => check('--desktop', '--phone'), /both size/);
    assert.throws(() => check('--chat', '--desktop'), /by itself/);
    assert.throws(() => check('--chat', '--phone'), /by itself/);
    assert.throws(() => check('--view', '3', '--chat'), error => {
      const { args, frame } = JSON.parse(error.stdout);
      assert.deepEqual(args.slice(4), ['--json','--path','/chat-check','--phone']);
      assert.match(frame, /width="360" height="415" src="\/\?view=3"/);
      return true;
    });
    assert.throws(() => check('--view', '2', '--phone'), error => {
      assert.equal(error.status, 4);
      const { args, status, readOnly } = JSON.parse(error.stdout);
      assert.equal(status, 200);
      assert.equal(readOnly, true);
      assert.deepEqual(args.slice(0, 3), ['preview','check','--port']);
      assert.deepEqual(args.slice(4), ['--json','--path','/?view=2','--phone']);
      return true;
    });
  });
