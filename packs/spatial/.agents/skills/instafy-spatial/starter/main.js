import { createStage } from './stage.js';
import { watchScene } from './client.js';

// Edit this copy. Eye and target are world coordinates after alignment.
// Example: { label: 'Entrance', eye: [1, 1.6, 3], target: [0, 1.3, 0], fov: 58 }
const views = [];

const status = document.querySelector('[role=status]');
const nav = document.querySelector('nav');
const requested = Number(new URLSearchParams(location.search).get('view') ?? 1);
const ready = value => { document.documentElement.dataset.instafyReady = String(value); };
function fail(message) {
  ready(false);
  status.textContent = message;
  console.error(message);
}
function start() {
  const stage = createStage(document.querySelector('canvas'), {
    presentation: true,
    notify(message, kind) {
      if (kind === 'error') fail(message);
      else if (message) status.textContent = message;
    },
    failed: () => fail('WebGL 2 is unavailable. Reopen this site in a compatible browser.'),
    rendered() { status.textContent = ''; ready(true); }
  });
  const { camera, orbit, light, draw } = stage;
  light.position.set(3, 5, 2);

  const portrait = matchMedia('(orientation: portrait)');
  let current;
  function fit() {
    if (!current) return;
    camera.fov = (portrait.matches && current.portraitFov) || current.fov || 52;
    camera.updateProjectionMatrix();
    draw();
  }
  portrait.addEventListener('change', fit);

  function visit(index) {
    const view = views[index];
    if (!view) return stage.reset();
    current = view;
    camera.position.fromArray(view.eye);
    fit();
    orbit.target.fromArray(view.target);
    orbit.update();
    for (const [i, button] of [...nav.children].entries()) {
      button.setAttribute('aria-pressed', String(i === index));
    }
  }

  if (!Number.isInteger(requested) || requested < 1 || requested > Math.max(1, views.length)) {
    return fail('Choose an existing view number.');
  }
  for (const [index, view] of (views.length ? views : [{ label: 'Reset view' }]).entries()) {
    const button = document.createElement('button');
    button.textContent = view.label;
    button.onclick = () => visit(index);
    nav.append(button);
  }

  let first = true;
  watchScene(state => {
    document.title = document.querySelector('h1').textContent = state.title;
    ready(false);
    stage.sync(state);
    if (first) visit(requested - 1);
    first = false;
  }, error => fail(error.message), { refreshOnRecovery: true });
}
try { start(); } catch (error) { fail(error.message); }
