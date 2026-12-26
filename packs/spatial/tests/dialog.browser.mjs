// Optional browser regression. Keep Playwright out of the installed skill.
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
  // A phone can briefly give the preview more space before the keyboard
  // covers most of it. Keep the initial scroll unless the user moved it.
  await page.locator('iframe').evaluate(node => { node.width = 700; });
  await resize(142);
  await frame.locator('#editModel').tap();
  const x = frame.locator('#editor input[name=x]');
  await x.fill('-2.5');
  await x.evaluate(input => input.select());
  const scroll = () => x.evaluate(input => input.closest('dialog').scrollTop);
  const original = await scroll();
  await resize(146);
  await resize(29);
  assert.notEqual(await scroll(), original);
  // Safari can scroll the dialog during layout, before ResizeObserver.
  await frame.evaluate(() => window.addEventListener('resize', () => {
    document.getElementById('editor').scrollTop -= 5;
  }, { once: true }));
  await resize(142);
  assert.equal(await scroll(), original, 'restore scroll after a stepped resize');
  // During a stepped recovery X already fits at 77px without another scroll.
  for (const height of [146, 29, 65, 77]) await resize(height);
  const editor = frame.locator('#editor');
  await editor.evaluate(dialog => { dialog.scrollTop = dialog.scrollHeight; });
  await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await resize(142);
  assert.equal(await editor.locator('.primary').evaluate(button => {
    const rect = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  }), true, 'preserve a deliberate scroll to Apply');
  assert.equal(await x.evaluate(input => input === document.activeElement), true);
  await page.keyboard.type('8');
  assert.equal(await x.inputValue(), '8');
  await frame.locator('#editor .close').tap();
  await page.locator('iframe').evaluate(node => { node.width = 360; });
  await resize(414);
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
  for (const [button, name] of [['editModel', 'Scale factor'], ['align', 'Metres per unit']]) {
    const originalScene = load(dir);
    const open = frame.locator('#' + button);
    await open.tap();
    const dialog = frame.locator('dialog[open]');
    const scale = dialog.getByRole('spinbutton', { name, exact: true });
    // Safari can return focus without showing its validation bubble. Check
    // the visible explanation before an action can scroll it into view.
    const explained = () => scale.evaluate(input => {
      const hint = document.getElementById(input.getAttribute('aria-describedby'));
      if (!hint || !hint.textContent.includes(input.min) || !hint.textContent.includes(input.max)) return false;
      const bounds = hint.getBoundingClientRect();
      const panel = input.closest('dialog').getBoundingClientRect();
      const field = input.getBoundingClientRect();
      return input === document.activeElement && !input.validity.valid &&
        document.elementFromPoint(field.x + field.width / 2, field.y + field.height / 2) === input &&
        getComputedStyle(hint).visibility === 'visible' && bounds.height > 0 &&
        bounds.top >= panel.top && bounds.bottom <= panel.bottom;
    });
    await scale.focus();
    await resize(91);
    await scale.fill('0');
    assert.equal(await explained(), true, name + ' shows the allowed range while typing');
    await resize(414);
    await dialog.locator('.primary').tap();
    for (const [width, height] of [[360, 91], [320, 110], [320, 91], [320, 90], [320, 77]]) {
      await page.locator('iframe').evaluate((node, w) => { node.width = w; }, width);
      await resize(height);
      assert.equal(await explained(), true, name + ' shows the range at ' + width + ' × ' + height);
    }
    // Keep the keyboard up while submitting. Native validation may scroll
    // the field back into view without its explanation.
    for (const [width, height] of [[360, 67], [780, 29]]) {
      await page.locator('iframe').evaluate((node, w) => { node.width = w; }, width);
      await resize(height);
      assert.equal(await explained(), true, name + ' shows the range before submission at ' + height);
      await dialog.locator('.primary').tap({ timeout: 4000 });
      await resize(height);
      assert.equal(await explained(), true, name + ' shows the range after submission at ' + height);
    }
    assert.deepEqual(load(dir), originalScene);
    await scale.fill('1.5');
    assert.equal(await dialog.getByText(/0\.0001/).isVisible(), false);
    await page.locator('iframe').evaluate(node => { node.width = 360; });
    await resize(414);
    await scale.fill('1001');
    assert.equal(await dialog.getByText(/0\.0001/).isVisible(), true);
    await dialog.locator('.close').tap();
    assert.deepEqual(load(dir), originalScene);
    await open.tap();
    assert.equal(await scale.inputValue(), '1');
    assert.equal(await dialog.getByText(/0\.0001/).isVisible(), false);
    await scale.fill('1.5');
    const [saved] = await Promise.all([page.waitForResponse('**/edit'), dialog.locator('.primary').tap()]);
    assert.equal(saved.status(), 200);
    const scene = load(dir);
    assert.equal((button === 'align' ? scene.room : scene.models[0]).scale, 1.5);
  }
});
