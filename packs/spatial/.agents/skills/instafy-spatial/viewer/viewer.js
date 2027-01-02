import { watchScene, updateScene, uploadFile } from './client.js';

const byId = id => document.getElementById(id);
const canvas = byId('stage');
const importer = byId('importer');
const editor = byId('editor');
const calibration = byId('calibration');
const guide = byId('guide');
const picker = byId('models');
const input = byId('file');
let state, stage, sending, timer, placing, draft, localSelection;
let showRoom = true, showGrid = true, showShadows = true, failed = false;

function notify(message, kind = 'info') {
  clearTimeout(timer);
  const notice = byId('notice');
  const error = kind === 'error';
  notice.classList.toggle('error', error);
  notice.classList.toggle('success', kind === 'success');
  notice.hidden = !message;
  notice.textContent = message;
  if (message) timer = setTimeout(() => { notice.hidden = true; }, error ? 8000 : 4000);
}

function selected() {
  return state.models.find(model => model.id === state.selected);
}

function dimensions(model) {
  const { max, min } = model.bounds;
  const values = [0, 2, 1].map(i => (max[i] - min[i]) * model.scale);
  const mm = values.every(value => value < 1);
  return values.map(value => Number((value * (mm ? 1000 : 1)).toFixed(mm ? 1 : 3))).join(' × ') + (mm ? ' mm' : ' m');
}

function toggleGrid(show) {
  showGrid = show;
  byId('grid').setAttribute('aria-pressed', String(show));
  byId('gridState').textContent = show ? 'On' : 'Off';
  stage?.grid(show);
}

function toggleRoom(show) {
  showRoom = show;
  byId('showRoom').setAttribute('aria-pressed', String(show));
  stage?.showRoom(show);
}

function placeMode(enable) {
  // Uncover the floor immediately after an upload without hiding warnings.
  if (enable && byId('notice').classList.contains('success')) notify('');
  placing = enable;
  byId('placement').hidden = !enable;
  byId('actions').hidden = enable || state.readOnly || !selected();
  canvas.classList.toggle('placing', enable);
  stage?.placeMode(enable);
}

function show(next) {
  document.documentElement.dataset.instafyReady = 'false';
  const changedRoom = !state || state.room?.url !== next.room?.url;
  const stale = draft && draft.scene !== next;
  if (stale) {
    discard();
    editor.close();
    calibration.close();
    notify('The layout changed. Review it before editing again.');
  }
  if (importer.open && (next.readOnly || changedRoom)) importer.close();
  if (next.readOnly && localSelection !== undefined) {
    next = { ...next, selected: next.models.some(m => m.id === localSelection) ? localSelection : null };
  }
  const { title, room, models, readOnly } = state = next;
  const count = models.length;
  const empty = !room && !count;
  document.title = byId('title').textContent = title;
  byId('summary').textContent = [room ? 'Room scan' : 'Floor grid', count + (count === 1 ? ' model' : ' models')].join(' · ');
  if (failed) byId('summary').textContent = '3D preview unavailable';
  byId('empty').hidden = !empty || !!readOnly;
  byId('add').hidden = !!readOnly || empty;
  byId('editHelp').hidden = !!readOnly;
  byId('addRoom').hidden = !!room;
  byId('tools').hidden = empty || failed;
  byId('align').hidden = !room || !!readOnly;
  byId('showRoom').hidden = !room;
  byId('dock').hidden = !count;
  byId('shadows').hidden = !count;
  byId('clear').hidden = !selected();
  byId('place').hidden = failed;
  picker.replaceChildren(new Option('Choose a model', ''), ...models.map(m => new Option(m.name, m.id)));
  const model = selected();
  picker.value = model?.id ?? '';
  byId('name').textContent = model?.name || 'Choose a model';
  byId('size').textContent = model ? dimensions(model) : 'Tap a model or choose from the list';
  byId('angle').textContent = model ? Number(model.yaw.toFixed(1)) + '°' : '';
  if (readOnly && empty) byId('summary').textContent = 'Empty layout';
  if (changedRoom) {
    toggleRoom(true);
    toggleGrid(!room);
  }
  placeMode(false);
  stage?.sync(state);
  if (!sending) busy(false);
}

function busy(value) {
  sending = value;
  for (const id of ['start', 'add', 'clear', 'models', 'left', 'right', 'editModel', 'place', 'align']) {
    byId(id).disabled = value || (id === 'place' && !stage);
  }
}

async function save(task) {
  if (!state || state.readOnly || sending) return;
  busy(true);
  try {
    await task();
  } catch (error) {
    show(state);
    notify(error.message || 'Couldn’t save. Try again.', 'error');
  } finally { busy(false); }
}

const send = action => save(() => updateScene(action));
function choose(id) {
  if (sending || !state) return;
  if (state.readOnly) {
    localSelection = id;
    show(state);
  } else void send({ type: 'select', id });
}

function move(change) {
  const model = selected();
  if (!model || sending) return;
  placeMode(false);
  void send({ type: 'move', id: model.id, ...change });
}

function rotate(degrees) {
  const angle = selected().yaw + degrees;
  move({ yaw: ((angle + 540) % 360) - 180 });
}

function openEditor(dialog) {
  if (sending || state.readOnly) return;
  placeMode(false);
  const model = selected();
  const values = dialog === editor ? model : state.room;
  draft = { scene: state, dialog };
  for (const field of dialog.querySelectorAll('input,select')) field.value = values[field.name];
  if (dialog === editor) {
    byId('editTitle').textContent = model.name;
    byId('dimensions').textContent = dimensions(model) + ' · width × depth × height';
  } else {
    stage?.showRoom(true);
    stage?.grid(true);
  }
  dialog.showModal();
  stage?.panel(dialog.offsetHeight + 20);
}

function discard() {
  if (!draft) return;
  draft = null;
  stage?.panel(0);
  stage?.showRoom(showRoom);
  stage?.grid(showGrid);
  stage?.preview(selected(), state.room);
}

function connect(dialog) {
  const form = dialog.querySelector('form');
  // The host can shrink the preview after a field gets focus. Scroll only
  // this dialog, leaving the caret and the surrounding page alone.
  let adjustment;
  dialog.addEventListener('scroll', () => {
    // Safari can scroll during layout, before ResizeObserver. A separate
    // scroll at the same height lets the user reach Apply or Cancel.
    if (adjustment?.height === dialog.clientHeight && adjustment.applied !== dialog.scrollTop) {
      adjustment = { manual: true };
    }
  });
  function revealField(resized) {
    if (!resized) adjustment = null;
    const field = adjustment?.field ?? document.activeElement;
    if (!dialog.open || !form.contains(field) || !field.matches('input,select')) return;
    const top = dialog.scrollTop;
    const panel = dialog.getBoundingClientRect();
    const box = field.getBoundingClientRect();
    const fits = shift => box.top + shift >= panel.top + dialog.clientTop &&
      box.bottom + shift <= panel.bottom - dialog.clientTop;
    if (adjustment?.manual) {
      if (fits(0)) adjustment = null;
      return;
    }
    if (adjustment && fits(top - adjustment.original)) {
      dialog.scrollTop = adjustment.original;
      adjustment = null;
      return;
    }
    if (field === document.activeElement && !fits(0)) {
      const label = field.closest('label')?.getBoundingClientRect();
      const target = label?.height <= dialog.clientHeight ? label : box;
      dialog.scrollTop += (target.top + target.bottom - panel.top - panel.bottom) / 2;
      if (resized) adjustment ??= { field, original: top };
    }
    // A partial resize may keep the field visible without scrolling again.
    if (adjustment) {
      adjustment.applied = dialog.scrollTop;
      adjustment.height = dialog.clientHeight;
    }
  }
  form.addEventListener('focusin', () => revealField(false));
  new ResizeObserver(() => revealField(true)).observe(dialog);
  const values = () => Object.fromEntries([...new FormData(form)].map(([key, value]) =>
    [key, key === 'up' ? value : Number(value)]));
  form.oninput = () => {
    if (!draft || !form.checkValidity()) return;
    if (dialog === editor) {
      const model = { ...selected(), ...values() };
      byId('dimensions').textContent = dimensions(model) + ' · width × depth × height';
      stage?.preview(model, state.room);
    } else stage?.preview(selected(), { ...state.room, ...values() });
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (!draft || draft.scene !== state) return;
    const change = values();
    discard();
    dialog.close();
    if (dialog === editor) move(change);
    else {
      toggleRoom(true);
      void send({ type: 'align', ...change });
    }
  };
  dialog.onclose = () => { if (draft?.dialog === dialog) discard(); };
}

connect(editor);
connect(calibration);
for (const button of document.querySelectorAll('.close')) button.onclick = () => button.closest('dialog').close();
byId('remove').onclick = () => {
  const model = selected();
  if (!model || !confirm('Remove this model from the layout?')) return;
  discard();
  editor.close();
  void send({ type: 'remove', id: model.id });
};
byId('editModel').onclick = () => openEditor(editor);
byId('align').onclick = () => openEditor(calibration);
byId('showRoom').onclick = () => { toggleRoom(!showRoom); toggleGrid(!showRoom); };
byId('grid').onclick = () => toggleGrid(!showGrid);
byId('shadows').onclick = () => {
  showShadows = !showShadows;
  byId('shadows').setAttribute('aria-pressed', String(showShadows));
  byId('shadowState').textContent = showShadows ? 'On' : 'Off';
  stage?.shadows(showShadows);
};
byId('help').onclick = () => guide.showModal();
byId('reset').onclick = () => stage?.reset();
byId('place').onclick = () => placeMode(true);
byId('cancelPlace').onclick = () => placeMode(false);
byId('clear').onclick = () => choose(null);
picker.onchange = () => choose(picker.value || null);
byId('left').onclick = () => rotate(15);
byId('right').onclick = () => rotate(-15);
document.addEventListener('keydown', event => { if (placing && event.key === 'Escape') placeMode(false); });

byId('start').onclick = byId('add').onclick = () => {
  placeMode(false);
  importer.showModal();
};
for (const kind of ['model', 'room']) {
  byId(kind === 'room' ? 'addRoom' : 'addModel').onclick = () => {
    input.accept = kind === 'room' ? '.spz,.ply' : '.glb';
    input.value = '';
    input.onchange = () => {
      const file = input.files[0];
      if (!file || !importer.open) return;
      importer.close();
      const limit = kind === 'room' ? 20 : 12;
      if (!file.size || file.size > limit * 1024 * 1024) return notify('Choose a file up to ' + limit + ' MiB.', 'error');
      void save(async () => {
        notify('Uploading…');
        await uploadFile(kind, file, value => notify('Uploading · ' + Math.round(100 * value) + '%'));
        notify('Added to the layout.', 'success');
      });
    };
    input.click();
  };
}

function unavailable() {
  failed = true;
  document.documentElement.dataset.instafyReady = 'false';
  byId('tools').hidden = true;
  byId('place').hidden = true;
  byId('summary').textContent = '3D preview unavailable';
  notify('3D preview unavailable. Reopen this layout in a browser with WebGL 2.', 'error');
}

const stop = watchScene(show, error => notify(error.message, 'error'), {
  onRecovery(message) {
    // Applying a new scene may already have replaced this error with a draft warning.
    if (byId('notice').textContent === message) notify('');
  }
});
import('./stage.js').then(({ createStage }) => {
  stage = createStage(canvas, {
    select: choose, place: (x, z) => move({ x, z }), failed: unavailable, notify,
    rendered() {
      if (!failed) document.documentElement.dataset.instafyReady = 'true';
    },
  });
  stage.grid(showGrid);
  stage.shadows(showShadows);
  if (state) {
    stage.sync(state);
    if (!sending) busy(false);
  }
}).catch(unavailable);
window.addEventListener('pagehide', event => {
  if (!event.persisted) {
    stop();
    stage?.dispose();
  }
});
