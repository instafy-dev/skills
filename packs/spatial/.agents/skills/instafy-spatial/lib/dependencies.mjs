import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const skill = fileURLToPath(new URL('../', import.meta.url));

function ready(dir) {
  return ['three/build/three.module.js', '@sparkjsdev/spark/dist/spark.module.min.js']
    .every(file => fs.existsSync(path.join(dir, 'node_modules', file)));
}

// An install inside a space can fill its conversation with unsaved files.
// Keep downloaded dependencies outside it. A new machine needs just the lock.
function prepare() {
  if (ready(skill)) return skill; // existing install, e.g. local development
  const lock = fs.readFileSync(path.join(skill, 'package-lock.json'));
  const cache = path.join(os.homedir(), '.cache', 'instafy-spatial');
  const target = path.join(cache, createHash('sha256').update(lock).digest('hex'));
  if (ready(target)) return target;
  fs.mkdirSync(cache, { recursive: true, mode: 0o700 });
  const dir = fs.mkdtempSync(path.join(cache, 'install-'));
  try {
    fs.copyFileSync(path.join(skill, 'package.json'), path.join(dir, 'package.json'));
    fs.writeFileSync(path.join(dir, 'package-lock.json'), lock);
    execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-fund', '--no-audit'], {
      cwd: dir, stdio: ['ignore', 'ignore', 'inherit'], timeout: 50000
    });
    try { fs.renameSync(dir, target); }
    catch (error) {
      // A parallel preview may have installed the same lock first.
      if (!ready(target)) throw error;
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return target;
}

export const modules = path.join(prepare(), 'node_modules');
