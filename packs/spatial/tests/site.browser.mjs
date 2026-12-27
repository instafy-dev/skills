// Optional WebGL checks use the same Playwright installation as the editor tests.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { create, update } from '../.agents/skills/instafy-spatial/src/layout.mjs';
import { preview } from '../.agents/skills/instafy-spatial/src/preview.mjs';
import { addSite, chatFrame } from '../.agents/skills/instafy-spatial/src/site.mjs';
import { gaussianPly, roomPoints, triangle } from './fixtures.mjs';

const { chromium, webkit } = createRequire(import.meta.url)('@playwright/test');

for (const engine of [chromium, webkit]) test(engine.name() + ' renders and reopens an authored tour', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-browser-'));
  const dir = path.join(tmp, 'scene');
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  create(dir, 'Small tour');
  update(dir, { type: 'room', up: 'y' }, { name: 'tour.ply', bytes: gaussianPly([[0, 0, 0], [1, 0, 0]]) });
  const scene = update(dir, { type: 'add' }, { name: 'art.glb', bytes: triangle() });
  addSite(dir);
  const script = path.join(dir, 'experience', 'main.js');
  const authored = fs.readFileSync(script, 'utf8').replace('const views = [];', `const views = [
    {label:'Overview', eye:[2,2,4], target:[0,0,0], fov:50, portraitFov:67},
    {label:'Detail', eye:[0,1,1], target:[0,0,0]}
  ];`).replace('light.position.set', 'window.testCamera = camera; window.testStage = stage; light.position.set');
  fs.writeFileSync(script, authored);
  const server = preview(dir, { site: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 640 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const gate = Promise.withResolvers();
  await page.route(/\.glb$/, async route => { await gate.promise; await route.continue(); });
  const ready = () => page.locator('html[data-instafy-ready="true"]').waitFor({ state: 'attached' });
  await page.goto('http://127.0.0.1:' + server.address().port + '/?view=2');
  await page.getByRole('button', { name: 'Detail', pressed: true }).waitFor();
  assert.equal(await page.locator('html').getAttribute('data-instafy-ready'), 'false');
  gate.resolve();
  await ready();
  assert.ok(await page.evaluate(() => window.testCamera.fov > 52));
  const original = await page.evaluate(() => window.testCamera.position.toArray());
  await page.setViewportSize({ width: 360, height: 415 });
  await page.waitForFunction(() => {
    const canvas = document.querySelector('canvas');
    return canvas.clientHeight < 415 && window.testCamera.aspect === 360 / canvas.clientHeight;
  });
  const layout = await page.evaluate(() => ({
    nav: document.querySelector('nav').getBoundingClientRect().top,
    stage: document.querySelector('canvas').getBoundingClientRect().bottom,
    title: document.querySelector('h1').getBoundingClientRect().height,
    position: window.testCamera.position.toArray(),
    width: document.documentElement.scrollWidth,
  }));
  assert.ok(layout.nav >= layout.stage);
  assert.ok(layout.title <= 1);
  assert.equal(layout.width, 360);
  assert.deepEqual(layout.position, original);
  await page.mouse.move(110, 180);
  await page.mouse.down();
  await page.mouse.move(340, 210, { steps: 5 });
  await page.mouse.up();
  const offset = await page.evaluate(() => window.testCamera.position.x);
  assert.ok(Math.abs(offset) > .05 && Math.abs(offset) < .7);
  await page.getByRole('button', { name: 'Detail' }).click();
  assert.deepEqual(await page.evaluate(() => window.testCamera.position.toArray()), original);
  const detail = await page.screenshot();
  await page.getByRole('button', { name: 'Overview' }).click();
  await page.getByRole('button', { name: 'Overview', pressed: true }).waitFor();
  assert.notDeepEqual(await page.screenshot(), detail);
  assert.equal(await page.evaluate(() => window.testCamera.fov), 67);
  await page.setViewportSize({ width: 900, height: 480 });
  await page.waitForFunction(() => window.testCamera.aspect === 900 / 480 && window.testCamera.fov === 50);
  const projected = await page.evaluate(() => {
    const m = window.testCamera.projectionMatrix.elements;
    return m[5] / m[0];
  });
  assert.ok(Math.abs(projected - 900 / 480) < 1e-6, 'Projection must follow the resized canvas.');
  await page.route(/scene\.json$/, route => route.fulfill({ status: 503 }), { times: 1 });
  await page.locator('html[data-instafy-ready="false"]').waitFor({ state: 'attached' });
  await ready();
  await page.getByRole('button', { name: 'Overview', pressed: true }).waitFor();
  const changed = page.waitForResponse(async r => r.url().endsWith('/scene.json') &&
    r.status() === 200 && (await r.json()).revision > scene.revision);
  update(dir, { type: 'move', id: scene.selected, x: 1.5 });
  const result = await (await changed).json();
  assert.equal(result.models[0].x, 1.5);
  await page.waitForFunction(id => window.testStage.modelGroup(id)?.position.x === 1.5, scene.selected);
  const old = await page.evaluate(id => window.testStage.modelGroup(id).uuid, scene.selected);
  update(dir, { type: 'replace', id: scene.selected }, {
    name: 'revised.glb', bytes: triangle(d => { d.nodes[1].scale[0] = 4; })
  });
  await page.waitForFunction(([id, previous]) => {
    const group = window.testStage.modelGroup(id);
    return group?.children.length && group.uuid !== previous && group.position.x === 1.5;
  }, [scene.selected, old]);
  await page.reload();
  await ready();
  await page.getByRole('button', { name: 'Detail', pressed: true }).waitFor();
  // An embedded tour follows authored stops across origins. The host
  // relays the number, and the site's own visit() handles the framing.
  const site = new URL(page.url()).origin;
  const host = createServer((_, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<iframe width="390" height="420" src="${site}/?instafy_host=studio&view=2"></iframe>`);
  });
  host.listen(0, '127.0.0.1');
  await once(host, 'listening');
  t.after(() => host.close());
  await page.goto('http://127.0.0.1:' + host.address().port);
  const frame = page.frameLocator('iframe');
  await frame.getByRole('button', { name: 'Detail', pressed: true }).waitFor();
  await page.evaluate(() => {
    window.received = [];
    addEventListener('message', e => window.received.push(e.data));
  });
  const send = message => page.evaluate(({ site, message }) => {
    frames[0].postMessage({ source: 'instafy-host', v: 1, ...message }, site);
  }, { site, message });
  await send({ type: 'layout' });
  await send({ type: 'present', on: true });
  await page.waitForFunction(() => window.received.length >= 2);
  assert.deepEqual(await page.evaluate(() => window.received), [
    { source: 'instafy-spatial', v: 1, type: 'layout-ack', payload: { supports: ['view'] } },
    { source: 'instafy-spatial', v: 1, type: 'view', seq: 1, payload: { stop: 2 } }
  ]);
  await frame.getByRole('button', { name: 'Overview' }).click();
  await page.waitForFunction(() => window.received[2]?.payload.stop === 1);
  await send({ type: 'apply-view', payload: { stop: 2 } }); // never take over the presenter
  await send({ type: 'present', on: false });
  await send({ type: 'apply-view', payload: { stop: '2' } });
  await send({ type: 'layout' }); // wait for the preceding messages too
  await page.waitForFunction(() => window.received[3]?.type === 'layout-ack');
  assert.equal(await frame.getByRole('button', { name: 'Overview' }).getAttribute('aria-pressed'), 'true');
  await send({ type: 'apply-view', payload: { stop: 2 } });
  await frame.getByRole('button', { name: 'Detail', pressed: true }).waitFor();
  await frame.getByRole('button', { name: 'Overview' }).click();
  await page.waitForFunction(() => window.received[4]?.type === 'interact');
  assert.equal(fs.readFileSync(script, 'utf8'), authored);
  assert.deepEqual(errors, []);
});

for (const engine of [chromium, webkit]) test(engine.name() + ' updates framing and readiness in a chat preview', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-chat-'));
  const dir = path.join(tmp, 'scene');
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  create(dir, 'First view');
  const scene = update(dir, { type: 'room', up: 'y' }, { name: 'room.ply', bytes: gaussianPly(roomPoints()) });
  delete scene.room.opening;
  fs.writeFileSync(path.join(dir, 'scene.json'), JSON.stringify(scene));
  addSite(dir);
  const script = path.join(dir, 'experience', 'main.js');
  fs.writeFileSync(script, fs.readFileSync(script, 'utf8').replace('stage.sync(state);', `
    window.stage = stage;
    stage.sync(state);
    const group = stage.modelGroup(state.selected);
    if (group) group.add(stage.light.clone());
  `));
  const server = preview(dir, { site: true, checkFrame: chatFrame(1) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(15000);
  await page.goto('http://127.0.0.1:' + server.address().port + '/chat-check');
  const ready = () => page.waitForFunction(() => document.documentElement.dataset.instafyReady === 'true');
  await ready();
  const frame = page.frames().find(f => f.url().endsWith('/?view=1'));
  assert.equal(await frame.evaluate(() => window.stage.camera.fov), 46);
  const aligned = update(dir, { type: 'align', up: 'y' });
  await frame.waitForFunction(() => window.stage.camera.fov >= 60);
  assert.deepEqual(await frame.evaluate(() => window.stage.orbit.target.toArray()), aligned.room.opening.target);
  await ready();

  const gate = Promise.withResolvers();
  await page.route(/\.glb$/, async route => { await gate.promise; await route.continue(); });
  update(dir, { type: 'add', x: 8 }, { name: 'art.glb', bytes: triangle() });
  await frame.waitForFunction(() => window.stage.orbit.target.x === 8);
  await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.locator('html').getAttribute('data-instafy-ready'), 'false');
  gate.resolve();
  await ready();

  // An authored page can omit the marker and use the checker's normal network-idle fallback.
  fs.writeFileSync(path.join(dir, 'experience', 'index.html'), '<!doctype html><title>Still view</title>');
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-instafy-ready'), null);
});

for (const engine of [chromium, webkit]) test(engine.name() + ' waits for the editor scan and each model before capture', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-check-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const dir = path.join(tmp, 'scene');
  create(dir, 'Editor check');
  update(dir, { type: 'room' }, { name: 'room.ply', bytes: gaussianPly(roomPoints()) });
  const server = preview(dir, { checkFrame: chatFrame() });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(15000);
  const frame = page.frameLocator('iframe');
  const ready = () => page.waitForFunction(() => document.documentElement.dataset.instafyReady === 'true');
  const hold = async pattern => {
    const gate = Promise.withResolvers();
    t.after(() => gate.resolve());
    await page.route(pattern, async route => { await gate.promise; await route.continue(); }, { times: 1 });
    return gate.resolve;
  };
  const releaseScan = await hold(/\.ply$/);
  await page.goto('http://127.0.0.1:' + server.address().port + '/chat-check');
  await frame.getByText('Opening room scan…').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-instafy-ready'), 'false');
  releaseScan();
  await ready();
  const releaseModel = await hold(/\.glb$/);
  update(dir, { type: 'add' }, { name: 'art.glb', bytes: triangle() });
  await frame.locator('#name').getByText('art.glb').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-instafy-ready'), 'false');
  releaseModel();
  await ready();
  await page.route(/\.ply$/, route => route.abort());
  await page.reload();
  await frame.locator('#notice.error').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-instafy-ready'), 'false');
});
