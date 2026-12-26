import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { modules } from '../.agents/skills/instafy-spatial/src/dependencies.mjs';

const run = promisify(execFile);
const source = fileURLToPath(new URL('../.agents/skills/instafy-spatial/', import.meta.url));

// Replace npm only in the disposable child's PATH. Reuse the real renderer
// files so each invocation also exercises the CLI's actual ESM imports.
function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-cache-')));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const copy = path.join(root, 'space', '.agents', 'skills', 'instafy-spatial');
  fs.cpSync(source, copy, {
    recursive: true, filter: file => path.basename(file) !== 'node_modules'
  });
  const calls = path.join(root, 'calls');
  const project = path.join(root, 'project');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npm'), `#!/bin/sh
set -eu
echo "$*" >> "$CALLS"
if [ "$FAIL" = yes ]; then exit 1; fi
if [ "$FAIL" = incomplete ]; then exit 0; fi
ln -s "$MODULES" node_modules
`, { mode: 0o755 });
  async function load(home, extra = {}) {
    const { stdout } = await run(process.execPath, ['--input-type=module', '-e',
      "import './src/inspect.mjs'; import { modules } from './src/dependencies.mjs'; console.log(modules);"], {
      cwd: copy, env: { HOME: path.join(root, home), PATH: bin + path.delimiter + process.env.PATH,
        INSTAFY_CACHE_DIR: project, CALLS: calls, MODULES: modules, FAIL: '', ...extra }
    });
    return stdout.trim();
  }
  return { copy, root, project, load, calls: () => fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n') : [] };
}

const posix = { skip: process.platform === 'win32' };

test('isolated turns reuse a project install across homes and rebuild after a cold restore', posix, async t => {
  const { copy, load, calls, project, root } = fixture(t);
  assert.deepEqual(calls(), []);
  const first = await load('home1');
  assert.ok(first.startsWith(project + path.sep));
  assert.equal(await load('home2'), first);
  assert.deepEqual(calls(), ['ci --omit=dev --ignore-scripts --no-fund --no-audit']);
  assert.notEqual(await load('home2', { INSTAFY_CACHE_DIR: path.join(root, 'another') }), first);
  fs.rmSync(project, { recursive: true });
  assert.equal(await load('home3'), first);
  assert.equal(calls().length, 3);
  assert.equal(fs.existsSync(path.join(copy, 'node_modules')), false);
});

test('project installs follow both input files and ignore a stale workspace install', posix, async t => {
  const { copy, load, calls, project } = fixture(t);
  fs.symlinkSync(modules, path.join(copy, 'node_modules'), 'junction');
  const first = await load('home');
  assert.ok(first.startsWith(project + path.sep));
  const manifest = path.join(copy, 'package.json');
  fs.writeFileSync(manifest, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifest)), private: false }));
  const second = await load('home');
  assert.notEqual(second, first);
  const lock = path.join(copy, 'package-lock.json');
  const data = JSON.parse(fs.readFileSync(lock));
  data.packages['node_modules/three'].resolved = 'https://example.invalid/three.tgz';
  fs.writeFileSync(lock, JSON.stringify(data));
  assert.notEqual(await load('home'), second);
  assert.equal(calls().length, 3);
  assert.equal(fs.realpathSync(path.join(copy, 'node_modules')), fs.realpathSync(modules));
});

test('a failed or incomplete install publishes nothing and a later start can retry', posix, async t => {
  const { load, calls, project } = fixture(t);
  for (const FAIL of ['yes', 'incomplete']) {
    await assert.rejects(load('home', { FAIL }), FAIL === 'yes' ? /Command failed: npm ci/ : /did not install all/);
    assert.deepEqual(fs.readdirSync(path.join(project, 'instafy-spatial')), []);
  }
  const done = await load('home');
  assert.equal(await load('other'), done);
  assert.equal(calls().length, 3);
});

test('concurrent starts leave a single complete renderer and no staging folders', posix, async t => {
  const { load, project } = fixture(t);
  const installs = await Promise.all([load('one'), load('two')]);
  assert.equal(installs[0], installs[1]);
  assert.equal(fs.readdirSync(path.join(project, 'instafy-spatial')).length, 1);
});

test('local use skips stale npm metadata and ignores a relative cache path', posix, async t => {
  const { copy, root, calls, load } = fixture(t);
  const local = path.join(copy, 'node_modules');
  fs.symlinkSync(modules, local, 'junction');
  const env = { INSTAFY_CACHE_DIR: './project' };
  assert.equal(await load('dev', env), local);
  assert.deepEqual(calls(), []);
  const lock = path.join(copy, 'package-lock.json');
  const data = JSON.parse(fs.readFileSync(lock));
  data.packages['node_modules/three'].integrity += 'changed';
  fs.writeFileSync(lock, JSON.stringify(data));
  assert.ok((await load('dev', env)).startsWith(path.join(root, 'dev', '.cache') + path.sep));
  assert.equal(calls().length, 1);
  assert.equal(fs.existsSync(path.join(copy, 'project')), false);
});

test('concurrent starts recover from an incomplete cache without replacing live files', posix, async t => {
  const { load, project, calls } = fixture(t);
  const old = await load('first');
  fs.unlinkSync(old); // Only the fixture link. The real modules remain untouched.
  const [a, b] = await Promise.all([load('one'), load('two')]);
  assert.equal(a, b);
  assert.notEqual(a, old);
  assert.equal(fs.readdirSync(path.join(project, 'instafy-spatial')).length, 2);
  const count = calls().length;
  assert.equal(await load('next'), a);
  assert.equal(calls().length, count);
});

test('a zero-byte renderer file triggers a fresh install without disturbing the old one', posix, async t => {
  const { load, calls } = fixture(t);
  const old = await load('first');
  // Replace only the fixture link with a private copy before damaging a file.
  fs.unlinkSync(old);
  fs.cpSync(modules, old, { recursive: true, dereference: true });
  const loader = 'three/examples/jsm/loaders/GLTFLoader.js';
  fs.truncateSync(path.join(old, loader));

  const next = await load('second');
  assert.notEqual(next, old);
  assert.equal(fs.statSync(path.join(old, loader)).size, 0);
  assert.ok(fs.statSync(path.join(next, loader)).size > 0);
  assert.equal(await load('third'), next);
  assert.equal(calls().length, 2);
});
