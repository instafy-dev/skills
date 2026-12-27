import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { siteFiles, siteFile } from './site.mjs';
import { modules, vendors } from './dependencies.mjs';
import { limits, load, readFile, revisionTag, update, viewerFiles } from './layout.mjs';

// Only loopback and the private preview registered by the CLI for this port.
// The preview broker checks membership. There is no public serving mode.
function allowed(host, port, registry) {
  if (host === '127.0.0.1:' + port || host === 'localhost:' + port) return true;
  const match = /^p-[a-z2-7]{26}--([a-f0-9]{32})\.([a-z0-9.-]+(?::\d+)?)$/.exec(host);
  if (!match) return false;
  try {
    const { previews } = JSON.parse(readFile(registry, 4 * 1024 ** 2));
    return previews.some(row => Number(row.localPort) === port &&
      row.previewId?.replaceAll('-', '').toLowerCase() === match[1] &&
      row.hostSuffix?.toLowerCase().replace(/^\./, '') === match[2]);
  } catch { return false; }
}

function ensure(condition, status, message) {
  if (!condition) throw Object.assign(new Error(message), { status });
}

async function body(req, limit) {
  const size = Number(req.headers['content-length']);
  ensure(Number.isSafeInteger(size) && size > 0 && size <= limit, 413, 'File is empty or over the size limit.');
  const bytes = Buffer.alloc(size);
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    ensure(length <= size, 413, 'Unexpected upload length.');
    chunk.copy(bytes, length - chunk.length);
  }
  ensure(length === size, 400, 'Incomplete upload.');
  return bytes;
}

const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.glb': 'model/gltf-binary' };

export function preview(dir, { edit = false, site = false, checkFrame, noteWrite, registry = path.join(os.homedir(), '.instafy/cli-preview-state.json') } = {}) {
  load(dir);
  if (site && edit) throw new Error('Authored sites are view only.');
  if (site) siteFile(dir, 'index.html');
  let saving = false;
  return http.createServer({ requestTimeout: 180000 }, async (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; img-src 'self' data: blob:; connect-src 'self' data: blob:");
    const json = (value, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    try {
      const host = req.headers.host;
      ensure(allowed(host, req.socket.localPort, registry), 403, 'Use the private preview.');
      const url = new URL(req.url, 'http://localhost');
      const route = url.pathname;
      const send = scene => {
        res.setHeader('X-Spatial-Revision', revisionTag(scene));
        json({ ...scene, readOnly: !edit });
      };
      if (req.method === 'POST') {
        ensure(edit, 403, 'This layout is view only.');
        const origin = req.headers.origin;
        ensure((origin === 'https://' + host || origin === 'http://' + host) &&
          (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin'), 403, 'Use the layout page.');
        // Earlier generated viewers send only the numeric revision.
        const tag = req.headers['x-spatial-revision'];
        ensure(/^\d+(?::[a-f0-9]{64})?$/.test(tag) && Number.isSafeInteger(Number(tag.split(':')[0])),
          400, 'Missing scene revision.');
        const revision = tag.includes(':') ? tag : Number(tag);
        ensure(!saving, 409, 'Another change is in progress. Try again.');
        saving = true;
        try {
          if (route === '/edit') {
            const action = JSON.parse(await body(req, 2048));
            ensure(['select','move','align','remove'].includes(action?.type), 400, 'Unknown edit.');
            return send(update(dir, action, null, revision, noteWrite));
          }
          const kind = route === '/import/room' ? 'room' : route === '/import/model' ? 'model' : null;
          ensure(kind, 404, 'Unknown import.');
          const file = { name: url.searchParams.get('name'), bytes: await body(req, limits[kind]) };
          return send(update(dir, { type: kind === 'room' ? 'room' : 'add' }, file, revision, noteWrite));
        } finally { saving = false; }
      }
      ensure(['GET','HEAD'].includes(req.method), 405, 'Unsupported method.');
      if (route === '/scene.json') return send(load(dir));
      if (!edit && checkFrame && route === '/chat-check') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(checkFrame);
      }
      let file;
      let limit = 5 * 1024 ** 2;
      if (vendors.has(route)) file = path.join(modules, vendors.get(route));
      else if (site && (route === '/' || siteFiles.includes(route.slice(1)))) {
        file = siteFile(dir, route === '/' ? 'index.html' : route.slice(1));
      }
      else if (route === '/') file = path.join(dir,'index.html');
      else if ((site ? ['client.js','stage.js'] : viewerFiles).includes(route.slice(1))) file = path.join(dir,route.slice(1));
      else if (route.startsWith('/assets/')) {
        const scene = load(dir);
        ensure([scene.room, ...scene.models].some(item => item && '/' + item.url === route), 404, 'Asset unavailable.');
        file = path.join(dir, route.slice(1));
        limit = limits.room;
      } else return json({error: 'Not found.'}, 404);
      const bytes = readFile(file, limit);
      const type = types[path.extname(file)] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length });
      res.end(req.method === 'HEAD' ? undefined : bytes);
    } catch (error) {
      if (error.code || error instanceof SyntaxError) return json({error:'Check the layout files and retry.'}, 400);
      json({ error: error.message }, error.status || 400);
    }
  });
}
