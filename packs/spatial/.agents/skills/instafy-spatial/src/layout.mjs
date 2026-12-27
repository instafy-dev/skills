import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { copyViewer } from './template.mjs';
import { inspectRoom, inspectModel, limits } from './inspect.mjs';

export { viewerFiles } from './template.mjs';
export { limits };
const modelLimit = 12;
const axes = ['y', '-y', 'z', '-z'];

function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}

export function readFile(file, max) {
  const stat = fs.lstatSync(file);
  requireValue(stat.isFile() && stat.size <= max, 'Choose a regular file within the size limit.');
  return fs.readFileSync(file, { flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW });
}

function label(value) {
  requireValue(typeof value === 'string' && value.trim() && value.length <= 160 &&
    !/[\x00-\x1f\x7f/\\]/.test(value), 'Use a short name without paths.');
  return value.trim();
}

function number(value, min, max, field) {
  requireValue(Number.isFinite(value) && value >= min && value <= max,
    'Enter ' + field + ' between ' + min + ' and ' + max + '.');
  return value;
}

function adjust(object, params, fields) {
  let changed = false;
  for (const key of fields) {
    if (!Object.hasOwn(params, key)) continue;
    const value = params[key];
    if (key === 'up') {
      requireValue(axes.includes(value), 'Use y, -y, z or -z for the up axis.');
      object.up = value;
    } else if (key === 'yaw') {
      number(value, -36000, 36000, 'rotation');
      object.yaw = ((value % 360 + 540) % 360) - 180;
    } else if (key === 'scale') object.scale = number(value, 0.0001, 1000, key);
    else object[key] = number(value, -10000, 10000, key);
    changed = true;
  }
  requireValue(changed, 'Supply at least one adjustment.');
}

function assertScene(scene) {
  requireValue(scene?.version === 1 && Number.isSafeInteger(scene.revision) && scene.revision >= 0 &&
    Array.isArray(scene.models) && scene.models.length <= modelLimit, 'Open a valid Spatial layout.');
  label(scene.title);
  const ids = new Set();
  for (const item of [...scene.models, ...(scene.room ? [scene.room] : [])]) {
    const room = item === scene.room;
    label(item.name);
    requireValue(/^assets\/[a-f0-9]{64}\.(spz|ply|glb)$/.test(item.url) &&
      item.url.endsWith('.glb') !== room, 'Invalid asset reference.');
    for (const box of [item.bounds, item.focusBounds ?? item.bounds]) {
      for (const key of ['min', 'max']) {
        const v = box?.[key];
        requireValue(Array.isArray(v) && v.length === 3 && v.every(Number.isFinite), 'Invalid bounds.');
      }
      requireValue(box.min.every((v,i) => v <= box.max[i]), 'Inverted bounds.');
    }
    if (room && item.opening !== undefined) {
      const view = item.opening;
      requireValue(axes.includes(view?.up) && [view.eye, view.target].every(v =>
        Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)) &&
        (view.eye[0] !== view.target[0] || view.eye[2] !== view.target[2]), 'Invalid room viewpoint.');
    }
    const fields = room ? ['up','scale','floor'] : ['x','z','yaw','scale'];
    requireValue(fields.every(key => Object.hasOwn(item, key)), 'Missing placement values.');
    adjust(item, item, fields);
    if (!room) {
      requireValue(typeof item.id === 'string' && /^m-[0-9a-f]{12}$/.test(item.id) && !ids.has(item.id), 'Invalid model ID.');
      ids.add(item.id);
    }
  }
  requireValue(scene.selected === null || ids.has(scene.selected), 'The selected model is no longer available.');
  return scene;
}

export function load(dir) {
  const scene = assertScene(JSON.parse(readFile(path.join(dir, 'scene.json'), 128 * 1024)));
  // A fresh checkout of an empty layout has no assets directory yet.
  const assets = fs.lstatSync(path.join(dir, 'assets'), { throwIfNoEntry: false });
  requireValue(assets ? assets.isDirectory() : !scene.room && !scene.models.length, 'Expected a local assets folder.');
  return scene;
}

export function create(dir, title = 'Room layout') {
  requireValue(!fs.existsSync(dir), 'Choose a new folder. Use show to open an existing layout.');
  const scene = { version: 1, revision: 0, title: label(title), room: null, models: [], selected: null };
  fs.mkdirSync(dir, { mode: 0o700 });
  fs.mkdirSync(path.join(dir, 'assets'));
  copyViewer(dir);
  fs.writeFileSync(path.join(dir, 'scene.json'), JSON.stringify(scene, null, 2) + '\n');
  return scene;
}

function importAsset(dir, kind, file, writes, up) {
  const name = label(file.name);
  const ext = path.extname(name).slice(1).toLowerCase();
  const bytes = file.bytes;
  requireValue(kind === 'room' ? ['spz','ply'].includes(ext) : ext === 'glb',
    kind === 'room' ? 'Choose a Gaussian .spz or .ply scan.' : 'Choose a Blender .glb model.');
  const metadata = kind === 'room' ? inspectRoom(bytes, ext, up) : inspectModel(bytes);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const url = 'assets/' + digest + '.' + ext;
  const target = path.join(dir, url);
  if (fs.existsSync(target)) {
    requireValue(readFile(target, limits[kind]).equals(bytes), 'Saved asset does not match the import.');
  } else {
    // Replacing a model retains the original for history. Bound storage
    // across repeated replacements and removals, including off-turn edits.
    const folder = path.dirname(target);
    fs.mkdirSync(folder, { recursive: true });
    const names = fs.readdirSync(folder);
    const total = names.reduce((sum, f) => sum + fs.lstatSync(path.join(folder, f)).size, bytes.length);
    requireValue(names.length < 256 && total <= 256 * 1024 ** 2, 'This layout is full. Start a new layout.');
    fs.writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
    writes.push([target, bytes]);
  }
  return { name, url, ...metadata };
}

// A layout stores a display name and its own copy. Only a byte match can
// identify a possible original. Blender verifies the editable scene separately.
export function source(dir, scene, id, glb) {
  const model = scene.models.find(m => m.id === id);
  requireValue(model, 'Choose an existing model ID.');
  const bytes = readFile(path.join(dir, model.url), limits.model);
  const digest = createHash('sha256').update(bytes).digest('hex');
  requireValue(model.url === 'assets/' + digest + '.glb', 'The saved model asset has changed.');

  function candidate(name) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,76}\.glb$/.test(name)) return false;
    const stat = fs.lstatSync(name, { throwIfNoEntry: false });
    return stat?.isFile() && stat.nlink === 1 && stat.size === bytes.length;
  }
  if (glb !== undefined) {
    requireValue(candidate(glb) && readFile(glb, limits.model).equals(bytes), 'Choose a matching root GLB.');
  } else {
    // Bound both the directory walk and the bytes read. Never infer a unique
    // match from a partial search. An explicit --glb skips discovery entirely.
    const root = fs.opendirSync('.');
    let entries = 0, compared = 0;
    try {
      for (let item; (item = root.readSync());) {
        if (++entries > 1024) return { model, reason: 'limit' };
        if (!item.isFile() || !candidate(item.name)) continue;
        compared += bytes.length;
        if (compared > 64 * 1024 ** 2) return { model, reason: 'limit' };
        if (!readFile(item.name, limits.model).equals(bytes)) continue;
        if (glb) return { model, reason: 'ambiguous' };
        glb = item.name;
      }
    } finally { root.closeSync(); }
    if (!glb) return { model, reason: 'missing' };
  }
  const key = JSON.stringify([path.relative('.', dir), revisionTag(scene), id, glb]);
  return { model, glb, expect: glb + ':' + createHash('sha256').update(key).digest('hex') };
}

function apply(dir, scene, action, file, writes) {
  const { type, id } = action;
  if (type === 'room') {
    requireValue(!scene.room, 'This layout already has a scan. Start another layout to use a different room.');
    const room = { scale: 1, floor: 0, up: /\.ply$/i.test(file.name) ? '-y' : 'y' };
    adjust(room, { ...room, ...action }, ['up','floor','scale']);
    const scan = importAsset(dir, 'room', file, writes, action.up);
    if (scan.opening) room.up = scan.opening.up;
    scene.room = { ...scan, ...room };
  } else if (type === 'align') {
    requireValue(scene.room, 'First import a room scan.');
    const room = scene.room;
    adjust(room, action, ['up','floor','scale']);
    // Reuse the estimate for scale and floor changes. An explicit up
    // adjustment can also frame an older layout without reimporting.
    if (action.up && room.opening?.up !== room.up) {
      const bytes = readFile(path.join(dir, room.url), limits.room);
      const { opening } = inspectRoom(bytes, path.extname(room.url).slice(1), room.up);
      if (opening) room.opening = opening;
      else delete room.opening;
    }
  } else if (type === 'add') {
    requireValue(scene.models.length < modelLimit, 'Use up to 12 models in one layout.');
    const model = { id: 'm-' + randomUUID().replaceAll('-', '').slice(0,12), x: 0, z: 0, yaw: 0, scale: 1 };
    adjust(model, { ...model, ...action }, ['x','z','yaw','scale']);
    scene.models.push({ ...model, ...importAsset(dir, 'model', file, writes) });
    scene.selected = model.id;
  } else if (type === 'select' && id === null) scene.selected = null;
  else {
    const model = scene.models.find(m => m.id === id);
    requireValue(model, 'Choose an existing model ID.');
    if (type === 'remove') {
      scene.models = scene.models.filter(m => m.id !== id);
      if (scene.selected === id) scene.selected = null;
      return;
    }
    if (type === 'replace') {
      if (action.expect !== undefined) {
        const checked = source(dir, scene, id, action.expect.split(':')[0]);
        requireValue(checked.expect === action.expect, 'The layout or selection changed. Review it before replacing.');
      }
      Object.assign(model, importAsset(dir, 'model', file, writes));
    } else if (type === 'move') adjust(model, action, ['x','z','yaw','scale']);
    else requireValue(type === 'select', 'Unknown layout action.');
    scene.selected = id;
  }
}

// History can restore an older counter and the next edit can reuse a number.
// Bind the preview's precondition to the scene without changing saved layouts.
export function revisionTag(scene) {
  return scene.revision + ':' + createHash('sha256').update(JSON.stringify(scene)).digest('hex');
}

// Chat and direct manipulation can race. Acquire the lock before checking
// the version, and publish the next complete scene with one atomic rename.
export function update(dir, action, file, revision, noteWrite) {
  const lock = path.join(dir, '.spatial-lock');
  try { fs.mkdirSync(lock); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another editor is saving. Try again.');
    throw error;
  }
  try {
    const scene = load(dir);
    if (revision !== undefined && revision !== scene.revision && revision !== revisionTag(scene)) {
      throw Object.assign(new Error('The layout changed. Check the current version and try again.'), { status: 409 });
    }
    const writes = [];
    apply(dir, scene, action, file, writes);
    scene.revision++;
    const tmp = path.join(lock, 'next.json');
    const json = JSON.stringify(assertScene(scene), null, 2) + '\n';
    const target = path.join(dir, 'scene.json');
    fs.writeFileSync(tmp, json, { flag:'wx' });
    fs.renameSync(tmp, target);
    if (noteWrite) {
      for (const [asset, bytes] of writes) noteWrite(asset, bytes);
      noteWrite(target, json);
    }
    return scene;
  } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}
