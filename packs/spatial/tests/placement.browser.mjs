// Optional browser regression. Keep Playwright out of the installed skill.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { create, load } from '../.agents/skills/instafy-spatial/src/layout.mjs';
import { preview } from '../.agents/skills/instafy-spatial/src/preview.mjs';
import { triangle } from './fixtures.mjs';

const { chromium, webkit } = createRequire(import.meta.url)('@playwright/test');

for (const engine of [webkit, chromium]) test(engine.name() + ' accepts the first floor tap after an upload', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-placement-'));
  const dir = path.join(tmp, 'room');
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  create(dir);
  const server = preview(dir, { edit: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ hasTouch: true, viewport: { width: 360, height: 415 } });
  // A small upload can finish before the renderer is ready for taps.
  const stage = Promise.withResolvers();
  await page.route('**/stage.js', async route => {
    await stage.promise;
    await route.continue();
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/', { waitUntil: 'domcontentloaded' });
  const upload = async (button, buffer) => {
    await page.locator(button).tap();
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#addModel').tap();
    await (await chooser).setFiles({ name: 'chair.glb', mimeType: 'model/gltf-binary', buffer });
  };
  await upload('#start', triangle());
  const notice = page.locator('#notice');
  await page.getByText('Added to the layout.').waitFor();
  const place = page.locator('#place');
  assert.equal(await place.isDisabled(), true);
  const rendered = page.waitForResponse('**/assets/*.glb');
  stage.resolve();
  await rendered;
  const box = await notice.boundingBox();
  assert.ok(box);
  assert.equal(await notice.textContent(), 'Added to the layout.');
  const before = load(dir);
  await place.tap();
  // Tap the floor where the confirmation was, without waiting for it to time out.
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).id, [x, y]), 'stage');
  const [save] = await Promise.all([page.waitForResponse('**/edit'), page.touchscreen.tap(x, y)]);
  assert.equal(save.status(), 200);
  const moved = load(dir);
  assert.equal(moved.revision, before.revision + 1);
  assert.notEqual(moved.models[0].x, before.models[0].x);

  await page.reload();
  await page.locator('#editModel').tap();
  assert.equal(Number(await page.locator('#editor input[name=x]').inputValue()), moved.models[0].x);
  await page.locator('#editor .close').tap();

  await upload('#add', Buffer.from('not a model'));
  const error = page.locator('#notice.error');
  await error.waitFor();
  await place.tap();
  assert.equal(await error.isVisible(), true);
  assert.match(await error.textContent(), /GLB/);
  await page.keyboard.press('Escape');
  await place.waitFor();
  assert.deepEqual(load(dir), moved);
});
