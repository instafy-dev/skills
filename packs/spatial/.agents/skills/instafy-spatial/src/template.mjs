import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const source = path.join(import.meta.dirname, '..', 'viewer');
const generator = 'instafy-spatial';
export const viewerFiles = ['client.js', 'index.html', 'stage.js', 'viewer.css', 'viewer.js'].sort();
// After changing viewer files, append the new .template.json version from a clean
// creation here. Keep prior versions in order. Only the last one may be installed by an update.
const versions = [
  'dd1032612d8ec84f444b841cc9747f531b5436f2be55e1a7127f40b8327dd7b4', // b36409b
  '8ca84e155c999415cad5af4dfc535c9b12a6f524e4cfd514005705273177c40d', // aabb8f6
  'b15ff0b7a72b1e1d0cd305dd192b7526faf4d8d2d593005b579386de883a0ac4', // short landscape keyboards
  '0a50f12fcf4f584974f6f4a8d7ed9768ab01b9413fa5757fef792f563c024f5f', // restore dialog scroll
  'f8222fdc7eaabe7a10197d3888ac71a8931b2cecaff887405cc21fd7708c8cfa', // first floor tap after upload
  '925bfdd3ff68686e3c541cbf4b5a9a9c7dfef8c2fed74197dc41b829835a2fca', // scale feedback above the keyboard
  '565f51939eff2442fd0054efc72f6697ea64e57a1566b124120fe3bed67e77ad', // keep scale and range on one line
  '3e8de0b1f0ee00990fce7b74a041fb2cd462a2c48413f3b471c874ca5e6fd7b0', // live edits after a history restore
  '0c9f09107b3b13441ef9375a7289fb107eac7128f9a52c686e6220896d21b645', // resume after a stalled layout check
  'd5eb9aac4baf6e5ddc7444e53050a1bd651d3e249464bbb0c01a7d31956859d0', // authored Spark sites
  '36529abf54819e9709b3e3e58213934ccdad61e6c050f17b1fb2759562b6ce87', // first view from scan geometry
  '3844bd43c341e7154520aed7e6edcc7f29a10b980551f69b72549214eaba7511', // contact shadows and editor readiness
  'f835c464d6b911060ace77e6a9390d63aa49930c10255da1fae5f4069cedd9c7', // clear recovered connection errors
];

const hash = data => createHash('sha256').update(data).digest('hex');

function bytes(dir, file) {
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('Expected a local viewer folder.');
  const name = path.join(dir, file);
  const stat = fs.lstatSync(name);
  if (!stat.isFile() || stat.nlink !== 1) {
    throw new Error('Expected regular viewer files without links.');
  }
  return fs.readFileSync(name, { flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW });
}

export function copyViewer(dir) {
  const inputs = viewerFiles.map(file => [file, bytes(source, file)]);
  for (const [file] of inputs) {
    fs.copyFileSync(path.join(source, file), path.join(dir, file), fs.constants.COPYFILE_EXCL);
  }
  const hashes = {};
  for (const [file, data] of inputs) {
    if (!bytes(source, file).equals(data) || !bytes(dir, file).equals(data)) {
      throw new Error('Copy failed verification: ' + file);
    }
    hashes[file] = hash(data);
  }
  const receipt = { schema: 1, generator, version: hash(JSON.stringify(hashes)), hashes };
  fs.writeFileSync(path.join(dir, '.template.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
}

// The normal layout commands still work on machines without the optional updater.
export async function updateViewer(site, action, planId) {
  const binder = await import('/opt/instafy-cli/dist/bind/src/template.mjs').catch(error => {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  });
  if (!binder?.updateTemplate) throw new Error('Updating a viewer requires a newer Instafy CLI.');
  return binder.updateTemplate({
    root: process.cwd(), site, source, generator, files: viewerFiles, versions, action, planId
  });
}
