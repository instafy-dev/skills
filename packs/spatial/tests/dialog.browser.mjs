// Optional browser regression. Keep Playwright out of the installed skill.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { create, load, update } from '../.agents/skills/instafy-spatial/lib/layout.mjs';
import { preview } from '../.agents/skills/instafy-spatial/lib/preview.mjs';
import { spz, triangle } from './fixtures.mjs';

const { chromium, webkit } = createRequire(import.meta.url)('@playwright/test');

for (const engine of [webkit, chromium]) test(engine.name() + ' keeps the focused field in a short preview', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-dialog-'));
  const dir = path.join(tmp, 'room');
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  create(dir);
  update(dir, { type: 'room' }, { name: 'room.spz', bytes: spz(3) });
  const before = update(dir, { type: 'add' }, { name: 'chair.glb', bytes: triangle() });
  const server = preview(dir, { edit: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ hasTouch: true });
  await page.setContent('<iframe width="360" height="414" src="http://127.0.0.1:' + server.address().port + '/"></iframe>');
  const frame = page.mainFrame().childFrames()[0];
  const resize = async height => {
    await page.locator('iframe').evaluate((node, h) => { node.height = h; }, height);
    await frame.waitForFunction(h => innerHeight === h, height);
    await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  for (const [button, name] of [['editModel','x'], ['editModel','yaw'], ['align','floor']]) {
    await frame.locator('#' + button).tap();
    const field = frame.locator('dialog[open] input[name="' + name + '"]');
    await field.fill('-2.5');
    await field.evaluate(input => input.select());
    // A landscape keyboard can leave less room than a 44px control. Measure
    // the text line before a Playwright action can scroll it into view.
    for (const height of [91, 77, 29, 77, 40, 65, 90, 91]) {
      await resize(height);
      assert.equal(await field.evaluate(input => {
        const dialog = input.closest('dialog');
        const panel = dialog.getBoundingClientRect();
        const rect = input.getBoundingClientRect();
        const center = rect.y + rect.height / 2;
        const line = parseFloat(getComputedStyle(input).lineHeight);
        const half = (innerHeight >= rect.height ? rect.height : line) / 2;
        // A fractional field position can round to a whole pixel when scrolled.
        return input === document.activeElement && input.value === '-2.5' &&
          document.elementFromPoint(rect.x + rect.width / 2, center) === input &&
          Math.round(center - half) >= Math.max(0, panel.top + dialog.clientTop) &&
          Math.round(center + half) <= Math.min(innerHeight, panel.bottom - dialog.clientTop);
      }), true, name + ' at ' + height + 'px');
    }
    // Typing replaces the selection even after the host has resized the frame.
    await page.keyboard.type('8');
    assert.equal(await field.inputValue(), '8');
    const dialog = frame.locator('dialog[open]');
    for (const selector of ['.primary', '.close']) {
      await dialog.evaluate((node, end) => { node.scrollTop = end ? node.scrollHeight : 0; }, selector === '.primary');
      assert.equal(await dialog.locator(selector).evaluate(async button => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const rect = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }), true, selector);
    }
    await resize(414);
    assert.equal(await field.inputValue(), '8');
    await dialog.locator('.close').tap();
  }
  assert.deepEqual(load(dir), before);
});
