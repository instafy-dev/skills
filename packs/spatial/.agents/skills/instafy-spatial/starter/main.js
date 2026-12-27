import { createStage } from './stage.js';
import { watchScene } from './client.js';

// Edit this copy. Eye and target are world coordinates after alignment.
// Example: { label: 'Entrance', eye: [1, 1.6, 3], target: [0, 1.3, 0], fov: 58 }
const views = [];

const status = document.querySelector('[role=status]');
const nav = document.querySelector('nav');
const params = new URLSearchParams(location.search);
const requested = Number(params.get('view') ?? 1);
const ready = value => { document.documentElement.dataset.instafyReady = String(value); };
function fail(message) {
  ready(false);
  status.textContent = message;
  console.error(message);
}
function start() {
  const canvas = document.querySelector('canvas');
  const stage = createStage(canvas, {
    presentation: true, autoFrame: !views.length,
    contactShadows: true, // Set false for scenes without a flat floor.
    notify(message, kind) {
      if (kind === 'error') fail(message);
      else if (message) status.textContent = message;
    },
    failed: () => fail('WebGL 2 is unavailable. Reopen this site in a compatible browser.'),
    rendered() { status.textContent = ''; ready(true); }
  });
  const { camera, orbit, light, draw } = stage;
  light.position.set(3, 5, 2);

  let current;
  function fit() {
    if (!current || !canvas.clientWidth) return;
    const aspect = canvas.clientWidth / canvas.clientHeight;
    const fov = current.fov || 52;
    const wider = 360 / Math.PI * Math.atan(Math.tan(fov * Math.PI / 360) / aspect);
    camera.fov = aspect < 1 ? current.portraitFov || Math.max(fov, Math.min(96, wider)) : fov;
    camera.updateProjectionMatrix();
    draw();
  }
  new ResizeObserver(fit).observe(canvas);

  function visit(index) {
    const view = views[index];
    if (!view) return stage.reset();
    current = view;
    camera.position.fromArray(view.eye);
    fit();
    orbit.target.fromArray(view.target);
    // Keep a guided stop near the chosen angle. Tap it again to reset.
    const delta = camera.position.clone().sub(orbit.target);
    const heading = Math.atan2(delta.x, delta.z);
    const polar = Math.atan2(Math.hypot(delta.x, delta.z), delta.y);
    orbit.enablePan = false;
    orbit.rotateSpeed = .4;
    orbit.minAzimuthAngle = heading - .5;
    orbit.maxAzimuthAngle = heading + .5;
    orbit.minPolarAngle = Math.max(0, polar - .35);
    orbit.maxPolarAngle = Math.min(Math.PI, polar + .35);
    orbit.minDistance = delta.length() * .6;
    orbit.maxDistance = delta.length() * 1.3;
    orbit.update();
    for (const [i, button] of [...nav.children].entries()) {
      button.setAttribute('aria-pressed', String(i === index));
    }
  }

  if (!Number.isInteger(requested) || requested < 1 || requested > Math.max(1, views.length)) {
    return fail('Choose an existing view number.');
  }

  // Studio handles membership, handoff and replay. Share only the authored
  // stop number. The camera, zoom and framing stay local to each screen.
  let first = true, stop = requested, host, presenting = false, seq = 0;
  function post(type, fields) {
    if (host) parent.postMessage({ source: 'instafy-spatial', v: 1, type, ...fields }, host);
  }
  function share() {
    post('view', { seq: ++seq, payload: { stop } });
  }
  if (views.length > 1 && parent !== window && params.get('instafy_host') === 'studio') {
    window.addEventListener('message', ({ source, origin, data }) => {
      if (source !== parent || !origin || origin === 'null' || (host && origin !== host)) return;
      if (data?.source !== 'instafy-host' || data.v !== 1) return;
      if (data.type === 'layout') {
        host = origin;
        post('layout-ack', { payload: { supports: ['view'] } });
      } else if (host && data.type === 'present') {
        presenting = data.on === true;
        if (presenting) share();
      } else if (host && !presenting && data.type === 'apply-view') {
        const next = data.payload?.stop;
        if (!Number.isInteger(next) || next < 1 || next > views.length) return;
        stop = next;
        if (!first) visit(stop - 1);
      }
    });
  }

  for (const [index, view] of (views.length ? views : [{ label: 'Reset view' }]).entries()) {
    const button = document.createElement('button');
    button.textContent = view.label;
    button.onclick = () => {
      stop = index + 1;
      visit(index);
      if (presenting) share();
      else post('interact');
    };
    nav.append(button);
  }

  watchScene(state => {
    document.title = document.querySelector('h1').textContent = state.title;
    ready(false);
    stage.sync(state);
    if (first) visit(stop - 1);
    first = false;
  }, error => fail(error.message), { refreshOnRecovery: true });
}
try { start(); } catch (error) { fail(error.message); }
