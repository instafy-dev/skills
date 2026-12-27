#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const commands = {
  inspect: 0, prepare: 1, site: 0, check: 0,
  create: 0, room: 1, add: 1, move: 1, replace: 2, select: 1,
  remove: 1, align: 0, show: 0, source: 1, serve: 0, plan: 0, apply: 1, recover: 1
};
const placement = ['x', 'z', 'yaw', 'scale'];
const alignment = ['floor', 'up', 'scale'];
const flags = {
  inspect: ['up'],
  prepare: ['count'], check: ['view', 'desktop', 'phone', 'chat', 'editor'],
  create: ['title', 'room', 'model', 'floor', 'up', 'room-scale', ...placement],
  room: alignment, align: alignment, add: placement, move: placement, serve: ['port','edit','site'],
  source: ['glb'], replace: ['expect']
};

function parse(argv) {
  const [command, root, ...rest] = argv;
  if (!Object.hasOwn(commands, command) || !root) {
    throw new Error('Use node spatial.mjs <command> <layout folder> [arguments]. See SKILL.md for examples.');
  }
  const options = Object.fromEntries((flags[command] || []).map(k => [k, { type: ['edit','site','desktop','phone','chat','editor'].includes(k) ? 'boolean' : 'string' }]));
  // Accept both --z -1 and --z=-1, including signed up axes.
  const args = [];
  for (const arg of rest) {
    if (args.at(-1)?.startsWith('--') && options[args.at(-1).slice(2)]?.type === 'string'
      && /^-(?:[yz]$|[0-9.])/.test(arg)) args[args.length - 1] += '=' + arg;
    else args.push(arg);
  }
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options });
  if (positionals.length !== commands[command]) throw new Error('Wrong argument count for ' + command + '.');
  for (const key of ['floor','room-scale','port','count','view', ...placement]) {
    if (key in values) {
      if (!values[key].trim() || !Number.isFinite(Number(values[key]))) throw new Error('Expected a number for ' + key + '.');
      values[key] = Number(values[key]);
    }
  }
  return { command, dir: path.resolve(root), args: positionals, options: values };
}

async function run() {
  const { command, dir, args: [first, second], options } = parse(process.argv.slice(2));
  if (command === 'inspect' || command === 'prepare') {
    const { inspectScan, prepareScan } = await import('./src/scan.mjs');
    return command === 'inspect' ? inspectScan(dir, options.up) : prepareScan(dir, first, options.count);
  }
  if (command === 'site' || command === 'check') {
    const { addSite, checkSite } = await import('./src/site.mjs');
    return command === 'site' ? addSite(dir) : checkSite(dir, options);
  }
  if (['plan', 'apply', 'recover'].includes(command)) {
    const { updateViewer } = await import('./src/template.mjs');
    return updateViewer(dir, command, first);
  }
  const { create, load, update, revisionTag, readFile, limits, source } = await import('./src/layout.mjs');
  const file = (name, kind) => ({ name: path.basename(name), bytes: readFile(name, limits[kind]) });
  if (command === 'serve') {
    const { port, edit, site } = options;
    if (edit && site) throw new Error('Use --edit for the layout editor or --site for the authored page.');
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Supply --port with the preview port.');
    const { preview } = await import('./src/preview.mjs');
    // The hosted CLI ships Instafy's shared website save owner. It batches
    // only this server's writes in a space. Plain local folders use files.
    const adapter = '/opt/instafy-cli/dist/bind/src/save-owner.mjs';
    const saves = edit && fs.existsSync(adapter) ? await import(adapter) : null;
    const owner = saves?.ownSiteWrites(dir, { label: 'Spatial layout', log: (_, text) => console.error(text) });
    const server = preview(dir, { edit, site, noteWrite: owner && saves.noteSiteWrite });
    if (owner) {
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
      server.once('close', () => saves.releaseSiteWrites(dir));
    }
    server.on('error', error => { console.error(error.message); process.exitCode = 1; });
    server.listen(port, '127.0.0.1', () => console.log('Spatial preview listening on port ' + port));
    return;
  }
  if (command === 'create') {
    const { title, room, model, up, floor, 'room-scale': scale, ...pose } = options;
    if (!room && (up || floor !== undefined || scale !== undefined)) throw new Error('Room alignment requires --room.');
    if (!model && Object.keys(pose).length) throw new Error('Model placement requires --model.');
    if (fs.existsSync(dir)) throw new Error('Layout exists. Use show, add or move.');
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const staging = fs.mkdtempSync(path.join(path.dirname(dir), '.create-'));
    const layout = path.join(staging, 'layout');
    try {
      let scene = create(layout, title);
      if (room) scene = update(layout, { type:'room', ...(up === undefined ? {} : { up }),
        floor:floor ?? 0, scale:scale ?? 1 }, file(room,'room'));
      if (model) scene = update(layout, { type:'add', ...pose }, file(model,'model'));
      fs.renameSync(layout, dir);
      return scene;
    } finally { fs.rmSync(staging, { recursive:true, force:true }); }
  }
  if (command === 'show') return load(dir);
  if (command === 'room' || command === 'add') {
    return update(dir, { type:command, ...options }, file(first, command === 'room' ? 'room' : 'model'));
  }
  if (command === 'align') return update(dir, { type:'align', ...options });
  const scene = load(dir);
  const id = first === 'selected' ? scene.selected : first === 'none' && command === 'select' ? null : first;
  if (first === 'selected' && !id) throw new Error('No selection. Ask which model to use.');
  if (command === 'source') return source(dir, scene, id, options.glb);
  return update(dir, { type: command, id, ...options },
    command === 'replace' ? file(second, 'model') : undefined, revisionTag(scene));
}

try {
  const result = await run();
  if (result) console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
