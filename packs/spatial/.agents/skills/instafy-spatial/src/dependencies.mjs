import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const skill = fileURLToPath(new URL('../', import.meta.url));

export const vendors = new Map([
  ['/vendor/spark.module.js', '@sparkjsdev/spark/dist/spark.module.min.js'],
  ['/vendor/three/three.module.js', 'three/build/three.module.js'],
  ['/vendor/three/three.core.js', 'three/build/three.core.js'],
  ...['controls/OrbitControls', 'loaders/GLTFLoader', 'postprocessing/Pass',
      'utils/BufferGeometryUtils', 'utils/SkeletonUtils'].map(name =>
    ['/vendor/addons/' + name + '.js', 'three/examples/jsm/' + name + '.js'])
]);

function ready(dir) {
  return [...vendors.values()].every(file => {
    const stat = fs.statSync(path.join(dir, 'node_modules', file), { throwIfNoEntry: false });
    return stat?.isFile() && stat.size > 0;
  });
}

// Local development can still use npm ci in the checkout. Skip stale installs
// when switching branches, even if the same filenames are present.
function localInstallMatches(manifest, lock) {
  if (!ready(skill)) return false;
  try {
    const installed = JSON.parse(fs.readFileSync(path.join(skill, 'node_modules/.package-lock.json'))).packages;
    const pinned = JSON.parse(lock).packages;
    return Object.entries(JSON.parse(manifest).dependencies).every(([name, version]) => {
      const key = 'node_modules/' + name;
      return installed[key]?.version === version && pinned[key]?.version === version &&
        installed[key].integrity === pinned[key].integrity;
    });
  } catch { return false; }
}

// Isolated turns can have different home directories on the same machine.
// Keep installs in the supplied project cache and out of workspace history.
function prepare() {
  const manifest = fs.readFileSync(path.join(skill, 'package.json'));
  const lock = fs.readFileSync(path.join(skill, 'package-lock.json'));
  const project = process.env.INSTAFY_CACHE_DIR || '';
  const managed = path.isAbsolute(project);
  if (!managed && localInstallMatches(manifest, lock)) return skill;
  const cache = path.join(managed ? project : path.join(os.homedir(), '.cache'), 'instafy-spatial');
  const digest = createHash('sha256').update(manifest).update('\0').update(lock).digest('hex');
  // A partial cache may still be serving an older preview. Leave it in
  // place and let concurrent recoveries converge on the same fresh path.
  let target = path.join(cache, digest);
  for (let i = 1; fs.existsSync(target); ++i) {
    if (ready(target)) return target;
    target = path.join(cache, digest + '-' + i);
  }
  fs.mkdirSync(cache, { recursive: true, mode: 0o700 });
  const dir = fs.mkdtempSync(path.join(cache, 'install-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), manifest);
    fs.writeFileSync(path.join(dir, 'package-lock.json'), lock);
    execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-fund', '--no-audit'], {
      cwd: dir, stdio: ['ignore', 'ignore', 'inherit'], timeout: 50000
    });
    if (!ready(dir)) throw new Error('npm did not install all Spatial renderer files.');
    try { fs.renameSync(dir, target); }
    catch (error) {
      // A parallel preview may have installed the same lock first.
      if (!ready(target)) throw error;
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return target;
}

export const modules = path.join(prepare(), 'node_modules');
