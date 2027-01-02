// Optional browser regressions. Use the same preview process across restores.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { create, load, update } from '../.agents/skills/instafy-spatial/src/layout.mjs';
import { preview } from '../.agents/skills/instafy-spatial/src/preview.mjs';
import { spz, triangle } from './fixtures.mjs';

const { chromium, webkit } = createRequire(import.meta.url)('@playwright/test');

async function open(t, engine, { clock = false } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-history-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const dir = path.join(tmp, 'room');
  create(dir);
  update(dir, { type: 'room' }, { name: 'room.spz', bytes: spz(3) });
  const scene = update(dir, { type: 'add' }, { name: 'chair.glb', bytes: triangle() });
  const file = path.join(dir, 'scene.json');
  const original = fs.readFileSync(file);
  const move = yaw => update(dir, { type: 'move', id: scene.selected, yaw });
  move(30);
  const server = preview(dir, { edit: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 640 } });
  page.setDefaultTimeout(7500);
  if (clock) await page.clock.install();
  await page.goto('http://127.0.0.1:' + server.address().port + '/');
  await page.locator('#angle').getByText('30°').waitFor();
  return { page, dir, restore: () => fs.writeFileSync(file, original), move };
}

// Capture the server's reply now and deliver it after an intervening edit.
async function holdPoll(t, page) {
  const held = Promise.withResolvers(), resume = Promise.withResolvers();
  t.after(() => resume.resolve());
  await page.route('**/scene.json', async route => {
    const response = await route.fetch();
    held.resolve();
    await resume.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  await held.promise;
  return resume.resolve;
}

for (const engine of [webkit, chromium]) {
  test(engine.name() + ' follows History backward and detects a reused revision', { timeout: 30000 }, async t => {
    const { page, dir, restore, move } = await open(t, engine);
    await page.locator('#editModel').tap();
    await page.locator('#editor input[name=x]').fill('2');
    restore();
    await page.locator('#editor').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#angle').textContent(), '0°');
    move(60);
    await page.locator('#angle').getByText('60°').waitFor();

    await page.locator('#align').tap();
    await page.locator('#calibration input[name=floor]').fill('3');
    await page.route('**/scene.json', route => route.abort(), { times: 1 });
    await page.locator('#notice').getByText(/Retrying/).waitFor();
    restore();
    const latest = move(90);
    await page.locator('#calibration').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#angle').textContent(), '90°');
    assert.match(await page.locator('#notice').textContent(), /layout changed/i, 'recovery kept the draft warning');
    assert.deepEqual(load(dir), latest);
    await page.locator('#left').tap();
    await page.locator('#angle').getByText('105°').waitFor();
    assert.equal(load(dir).models[0].yaw, 105);
  });

  test(engine.name() + ' follows a restore even when an earlier read stalls', { timeout: 30000 }, async t => {
    const { page, dir, restore, move } = await open(t, engine, { clock: true });
    await page.locator('#editModel').tap();
    const field = page.locator('#editor input[name=x]');
    await field.fill('2');
    const release = await holdPoll(t, page);
    // Keep the old response outstanding through the next successful read.
    await page.clock.fastForward(15000);
    const notice = page.locator('#notice');
    await notice.getByText(/timed out/).waitFor();
    await notice.waitFor({ state: 'hidden' });
    assert.equal(await notice.textContent(), '', 'recovery cleared the timeout before its timer');
    assert.equal(await field.inputValue(), '2');
    assert.equal(await field.isVisible(), true);
    restore();
    const latest = move(75);
    await page.locator('#angle').getByText('75°').waitFor();
    assert.equal(await field.isVisible(), false);
    release();
    await page.locator('#left').tap();
    await page.locator('#angle').getByText('90°').waitFor();
    assert.equal(load(dir).revision, latest.revision + 1);
    assert.equal(load(dir).models[0].yaw, 90);
  });

  test(engine.name() + ' refuses an unseen edit with the same revision and ignores a late poll', { timeout: 30000 }, async t => {
    const { page, dir, restore, move } = await open(t, engine);
    await page.locator('#editModel').tap();
    await page.locator('#editor input[name=x]').fill('2');
    const release = await holdPoll(t, page);
    restore();
    const latest = move(75);
    const pending = page.waitForResponse('**/edit');
    await page.locator('#editor .primary').tap();
    const status = (await pending).status();
    release();
    assert.equal(status, 409);
    assert.deepEqual(load(dir), latest);
    await page.locator('#angle').getByText('75°').waitFor();

    const finish = await holdPoll(t, page);
    await page.locator('#left').tap();
    await page.locator('#angle').getByText('90°').waitFor();
    await page.locator('#editModel').tap();
    const poll = page.waitForResponse('**/scene.json');
    finish();
    await (await poll).finished();
    await (await page.waitForResponse('**/scene.json')).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
    // Neither the delayed read nor the next identical poll should discard the fresh draft.
    assert.equal(await page.locator('#editor').isVisible(), true);
    assert.equal(await page.locator('#angle').textContent(), '90°');
    assert.equal(load(dir).models[0].yaw, 90);
  });
}
