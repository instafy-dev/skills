import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { create, load, update } from '../.agents/skills/instafy-spatial/src/layout.mjs';
import { preview } from '../.agents/skills/instafy-spatial/src/preview.mjs';
import { addSite } from '../.agents/skills/instafy-spatial/src/site.mjs';
import { table, triangle } from './fixtures.mjs';

const { chromium, webkit } = createRequire(import.meta.url)('@playwright/test');

for (const engine of [webkit, chromium]) test(engine.name() + ' keeps floor contact separate from picking and storage', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-shadows-'));
  const dir = path.join(tmp, 'scene');
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  create(dir);
  const scene = update(dir, { type: 'add', yaw: 25, x: -1, scale: 1.5 }, { name: 'table.glb', bytes: table() });
  const id = scene.selected;
  addSite(dir);
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 415 }, hasTouch: true });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const open = async site => {
    const server = preview(dir, { site, edit: !site });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    await page.goto('http://127.0.0.1:' + server.address().port);
  };
  await page.route(/\/(viewer|main)\.js$/, async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace('= createStage(', '= window.testStage = createStage(');
    await route.fulfill({ response, body });
  });
  await open(false);
  await page.waitForFunction(id => window.testStage?.modelGroup(id)?.children.length, id);
  const shadow = await page.evaluateHandle(id => window.testStage.modelGroup(id).children.find(m => m.material?.map?.isCanvasTexture), id);
  const info = await shadow.evaluate(m => {
    const surface = m.material.map.image;
    const ctx = surface.getContext('2d');
    const alpha = (x, z) => ctx.getImageData(surface.width * (.5 + x / m.geometry.parameters.width),
      surface.height * (.5 + z / m.geometry.parameters.height), 1, 1).data[3];
    return { feet: [-.4, .4].flatMap(x => [-.26, .26].map(z => alpha(x, z))), center: alpha(0, 0),
      depthWrite: m.material.depthWrite, order: m.renderOrder, visible: m.visible };
  });
  assert.equal(info.center, 0, 'no broad shadow between legs');
  assert.ok(info.feet.every(a => a > 20));
  assert.equal(info.depthWrite, false);
  assert.equal(info.order, 1);
  assert.equal(info.visible, true);
  await page.locator('#help').tap();
  assert.ok(await page.locator('#shadows').evaluate(button =>
    button.getBoundingClientRect().bottom <= button.closest('dialog').getBoundingClientRect().bottom));
  for (const active of [false, true]) {
    await page.locator('#shadows').tap();
    assert.equal(await page.locator('#shadows').getAttribute('aria-pressed'), String(active));
    assert.equal(await shadow.evaluate(m => m.visible), active);
  }
  await page.locator('#guide .close').tap();
  assert.deepEqual(load(dir), scene);

  // The plane extends beyond the table. Tapping that border must deselect,
  // then tapping the actual top must select the model again.
  for (const [point, selection] of [[[.69, 0, 0], null], [[0, .72, 0], id]]) {
    const [x, y] = await page.evaluate(([id, point]) => {
      const { camera, modelGroup } = window.testStage;
      const p = camera.position.clone().fromArray(point);
      modelGroup(id).localToWorld(p).project(camera);
      return [(p.x + 1) * innerWidth / 2, (1 - p.y) * innerHeight / 2];
    }, [id, point]);
    assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, [x, y]), 'stage');
    const edit = page.waitForResponse('**/edit');
    await page.touchscreen.tap(x, y);
    assert.ok((await edit).ok());
    assert.equal(load(dir).selected, selection);
    await page.waitForFunction(id => document.getElementById('models').value === (id ?? ''), selection);
  }
  await shadow.evaluate(m => {
    m.material.map.addEventListener('dispose', () => { window.shadowReleased = true; });
  });
  const old = await page.evaluate(id => window.testStage.modelGroup(id).uuid, id);
  update(dir, { type: 'replace', id }, { name: 'flat.glb', bytes: triangle() });
  await page.waitForFunction(([id, old]) => {
    const group = window.testStage.modelGroup(id);
    return window.shadowReleased && group?.uuid !== old && group?.children.length;
  }, [id, old]);
  assert.equal(await page.evaluate(id => window.testStage.modelGroup(id).children.length, id), 1);

  update(dir, { type: 'replace', id }, { name: 'table.glb', bytes: table() });
  await open(true);
  const check = async expected => {
    await page.waitForFunction(() => document.documentElement.dataset.instafyReady === 'true');
    assert.equal(await page.evaluate(id => window.testStage.modelGroup(id).children.some(m =>
      m.material?.map?.isCanvasTexture), id), expected);
  };
  await check(true);
  // A masked primitive below its cutoff disappears. Opaque alpha is ignored.
  for (const [alphaMode, alpha, expected] of [
    ['MASK', .2, false], ['MASK', .5, true], ['BLEND', .8, false], ['OPAQUE', 0, true]
  ]) {
    const bytes = table({ alphaMode, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, alpha] } });
    update(dir, { type: 'replace', id }, { name: 'table.glb', bytes });
    await page.reload();
    await check(expected);
  }
  const main = path.join(dir, 'experience', 'main.js');
  const starter = fs.readFileSync(main, 'utf8');
  for (const option of ['contactShadows: false,', '']) {
    fs.writeFileSync(main, starter.replace('contactShadows: true,', option));
    await page.reload();
    await check(false);
  }
  assert.deepEqual(errors, []);
});
