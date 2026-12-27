import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { load, readFile } from './layout.mjs';

// Keep authored files out of the editor's template receipt and upgrade set.
export const siteFiles = ['index.html', 'main.js', 'style.css'];

export function siteFile(dir, name) {
  const root = path.join(dir, 'experience');
  if (!fs.lstatSync(root, { throwIfNoEntry: false })?.isDirectory() || !siteFiles.includes(name)) {
    throw new Error('Run the site command first to create the experience folder.');
  }
  const file = path.join(root, name);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('Use regular files in experience.');
  return file;
}

export function addSite(dir) {
  load(dir);
  const target = path.join(dir, 'experience');
  if (fs.existsSync(target)) throw new Error('Edit the existing experience files in place.');
  if (!readFile(path.join(dir, 'stage.js'), 1024 ** 2).includes('presentation')) {
    throw new Error('This viewer predates custom sites. Review a viewer update first.');
  }
  const staging = fs.mkdtempSync(path.join(dir, '.experience-'));
  try {
    for (const name of siteFiles) {
      fs.copyFileSync(path.join(import.meta.dirname, '..', 'starter', name), path.join(staging, name),
        fs.constants.COPYFILE_EXCL);
    }
    fs.renameSync(staging, target);
  } finally { fs.rmSync(staging, { recursive: true, force: true }); }
  return { files: siteFiles.map(name => 'experience/' + name) };
}

// The installed checker offers a 390 × 844 phone. On the temporary
// server only, embed the actual site in a shorter Studio-sized frame.
export function chatFrame(view) {
  return `<!doctype html><html data-instafy-ready="false">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Chat preview</title>
<style>body { margin: 0; background: #e8ebe9; display: grid; place-content: center; height: 100dvh }
iframe { border: 0 }</style>
<iframe title="Chat preview" width="360" height="415" src="/${view === undefined ? '' : '?view=' + view}"></iframe>
<script>
const frame = document.querySelector('iframe');
frame.addEventListener('load', () => {
  const page = frame.contentDocument.documentElement;
  const sync = () => {
    const marker = document.documentElement.dataset;
    if (page.dataset.instafyReady === undefined) delete marker.instafyReady;
    else marker.instafyReady = page.dataset.instafyReady;
  };
  new MutationObserver(sync).observe(page, { attributes: true, attributeFilter: ['data-instafy-ready'] });
  sync();
});
</script></html>`;
}

// Use a fresh loopback port, separate from any live card or thumbnail.
export async function checkSite(dir, { view, desktop, phone, chat, editor }) {
  if (editor && view !== undefined) throw new Error('Use --view for an authored site only, without --editor.');
  if (view !== undefined && (!Number.isSafeInteger(view) || view < 1)) throw new Error('Use a view number starting at 1.');
  if (chat && (phone || desktop)) throw new Error('Use --chat by itself or with --view or --editor.');
  if (phone && desktop) throw new Error('Omit both size flags to check both sizes.');
  if (editor && !readFile(path.join(dir, 'index.html'), 1024 ** 2).includes('data-instafy-ready="false"')) {
    throw new Error('This editor cannot signal a rendered scene. Review a viewer update or try instafy preview check --port PORT --phone --wait 20000 --json on the running editor and inspect the image.');
  }
  const { preview } = await import('./preview.mjs');
  const server = preview(dir, { site: !editor, checkFrame: chat && chatFrame(editor ? undefined : view ?? 1) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const args = ['preview', 'check', '--port', String(server.address().port), '--json'];
    if (chat) args.push('--path', '/chat-check', '--phone');
    else if (view) args.push('--path', '/?view=' + view);
    if (desktop || phone) args.push(desktop ? '--desktop' : '--phone');
    const child = spawn('instafy', args, { stdio: editor ? ['ignore','pipe','inherit'] : 'inherit', timeout: 120000 });
    let output = '';
    child.stdout?.setEncoding('utf8').on('data', chunk => { output += chunk; });
    const [code] = await once(child, 'close');
    process.exitCode = code ?? 1;
    if (editor) {
      if (code !== 0) return void process.stdout.write(output);
      // The checker can still take a picture after the ready mark times out.
      // A toolbar on an empty canvas is enough to pass its generic blank test.
      const report = JSON.parse(output);
      if (!report.viewports?.length || report.viewports.some(v =>
        !v.screenshot || v.warnings?.some(w => w.includes('data-instafy-ready')))) {
        report.ok = false;
        report.error = 'Editor rendering was not confirmed. Inspect any screenshots before placing a model.';
        process.exitCode = 1;
      }
      return report;
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
