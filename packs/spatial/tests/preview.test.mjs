import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { buffer } from 'node:stream/consumers';
import test from 'node:test';
import { create, load, update } from '../.agents/skills/instafy-spatial/src/layout.mjs';
import { preview } from '../.agents/skills/instafy-spatial/src/preview.mjs';
import { gaussianPly, spz, triangle } from './fixtures.mjs';

async function open(t, options = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-preview-'));
  const dir = path.join(tmp, 'layout');
  const registry = path.join(tmp, 'preview-state.json');
  create(dir, 'Workshop');
  const server = preview(dir, { registry, ...options });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(tmp, { recursive: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  // The TCP connection always stays on loopback, including the registry case.
  async function request(route, { method = 'GET', body, revision, host = '127.0.0.1:' + port, status = 200 } = {}) {
    const headers = { host };
    if (body !== undefined) {
      method = 'POST';
      if (!Buffer.isBuffer(body)) body = Buffer.from(JSON.stringify(body));
      headers.origin = (host.startsWith('127.') ? 'http://' : 'https://') + host;
      headers['content-length'] = body.length;
      headers['x-spatial-revision'] = revision;
    }
    const req = http.request({ hostname: '127.0.0.1', port, path: route, method, headers, agent: false });
    req.end(body);
    const [res] = await once(req, 'response');
    const data = await buffer(res);
    assert.equal(res.statusCode, status, method + ' ' + route + ' ' + data.toString('utf8', 0, 100));
    return res.headers['content-type'] === 'application/json' ? JSON.parse(data) : { headers: res.headers, data };
  }
  return { dir, port, registry, request };
}

test('preview defaults to a view-only page with local modules and a live scene', async t => {
  const { dir, request } = await open(t);
  const page = await request('/');
  await request('/.template.json', { status: 404 });
  assert.equal(page.headers['content-type'], 'text/html');
  assert.match(page.headers['cache-control'], /no-store/);
  assert.ok(page.data.length);
  for (const route of ['/viewer.js', '/vendor/three/three.module.js', '/vendor/spark.module.js']) {
    const { headers, data } = await request(route, { method: 'HEAD' });
    assert.equal(headers['content-type'], 'text/javascript');
    assert.ok(Number(headers['content-length']) > 0);
    assert.equal(data.length, 0);
  }
  const scene = await request('/scene.json');
  assert.deepEqual(scene, { ...load(dir), readOnly: true });
  const result = await request('/import/model?name=part.glb', { body: triangle(), revision: 0, status: 403 });
  assert.match(result.error, /view only/i);
  assert.deepEqual(await request('/scene.json'), scene);
});

test('imports, saves an edit, reports stale revisions and serves only current assets', async t => {
  const writes = [];
  const { dir, request } = await open(t, { edit: true, noteWrite: (file, bytes) => writes.push([file, bytes]) });
  const scan = spz(3), model = triangle();
  const first = await request('/import/room?name=oak%20study.spz', { body: scan, revision: 0 });
  assert.equal(first.readOnly, false);
  assert.equal(first.room.name, 'oak study.spz');
  assert.equal(first.room.up, 'y');
  assert.equal(first.room.count, 2);
  const second = await request('/import/model?name=seat.glb', { body: model, revision: first.revision });
  const [seat] = second.models;
  assert.equal(second.selected, seat.id);
  assert.deepEqual(writes.map(([file]) => path.relative(dir, file)), [first.room.url, 'scene.json', seat.url, 'scene.json']);
  assert.deepEqual(writes[0][1], scan);
  assert.deepEqual(writes[2][1], model);
  assert.deepEqual(JSON.parse(writes[3][1]), load(dir));
  const asset = await request('/' + seat.url);
  assert.equal(asset.headers['content-type'], 'model/gltf-binary');
  assert.deepEqual(asset.data, model);

  const body = { type: 'move', id: seat.id, x: 1, z: -2, yaw: 35 };
  const moved = await request('/edit', { body, revision: second.revision });
  assert.deepEqual(moved.models[0], { ...seat, x: 1, z: -2, yaw: 35 });
  const stale = await request('/edit', { body: { ...body, x: 7 }, revision: second.revision, status: 409 });
  assert.equal(writes.length, 5);
  assert.match(stale.error, /changed|current version/i);
  assert.deepEqual(moved, { ...load(dir), readOnly: false });
  const removed = await request('/edit', { body: { type: 'remove', id: seat.id }, revision: moved.revision });
  assert.deepEqual(removed.models, []);
  assert.equal(removed.selected, null);
  await request('/' + seat.url, { status: 404 });
  assert.deepEqual((await request('/' + first.room.url)).data, scan);
});

test('a reused revision cannot overwrite another pose or add a stale upload', async t => {
  const writes = [];
  const { dir, port, request } = await open(t, { edit: true, noteWrite: file => writes.push(file) });
  const scene = update(dir, { type: 'add' }, { name: 'chair.glb', bytes: triangle() });
  const file = path.join(dir, 'scene.json');
  const original = fs.readFileSync(file);
  const move = { type: 'move', id: scene.selected, yaw: 30 };
  update(dir, move);
  const read = async () => {
    const res = await fetch('http://127.0.0.1:' + port + '/scene.json');
    assert.deepEqual(await res.json(), { ...load(dir), readOnly: false });
    return res.headers.get('x-spatial-revision');
  };
  const stale = await read();
  assert.match(stale, /^2:[a-f0-9]{64}$/);
  fs.writeFileSync(file, original);
  const current = update(dir, { ...move, yaw: 75 });
  const fresh = await read();
  assert.notEqual(fresh, stale);
  await request('/edit', { body: move, revision: stale, status: 409 });
  await request('/import/room?name=stale.spz', { body: spz(3), revision: stale, status: 409 });
  assert.deepEqual(load(dir), current);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'assets')), [path.basename(scene.models[0].url)]);
  assert.deepEqual(writes, []);
  const saved = await request('/edit', { body: move, revision: fresh });
  assert.equal(saved.models[0].yaw, 30);
  assert.deepEqual(writes, [file]);
});

test('a registered private preview reads and updates the same layout', async t => {
  const { registry, port, request } = await open(t, { edit: true });
  const previewId = 'c0c5fca9-aec1-4f71-9133-6099e460c410';
  const host = 'p-' + 'a'.repeat(26) + '--' + previewId.replaceAll('-', '') + '.preview.test';
  fs.writeFileSync(registry, JSON.stringify({ previews: [{ previewId, localPort: port, hostSuffix: '.preview.test' }] }));
  const scene = await request('/scene.json', { host });
  const result = await request('/import/room?name=studio.ply', { host, body: gaussianPly(), revision: scene.revision });
  assert.equal(result.room.up, '-y');
  assert.deepEqual(await request('/scene.json'), result);
});

test('failed uploads explain what to change and leave the editor ready to retry', async t => {
  const { request } = await open(t, { edit: true });
  const route = '/import/model?name=chair.glb';
  const empty = await request(route, { body: Buffer.alloc(0), revision: 0, status: 413 });
  assert.match(empty.error, /empty|size/i);
  const malformed = await request(route, { body: Buffer.from('not a model'), revision: 0, status: 400 });
  assert.match(malformed.error, /GLB/);
  const result = await request(route, { body: triangle(), revision: 0 });
  assert.equal(result.revision, 1);
  assert.equal(result.models.length, 1);
});
