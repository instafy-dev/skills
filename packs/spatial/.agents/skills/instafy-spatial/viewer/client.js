// The private preview and the chat CLI share a versioned scene. A delayed poll
// must never roll back an edit or overwrite another viewer's newer selection.
let revision = -1;
let receive;
let busy = false;

function accept(scene) {
  if (scene.revision > revision) {
    revision = scene.revision;
    receive(scene);
  }
  return scene;
}

export function watchScene(onScene, onError) {
  receive = onScene;
  let closed = false, previousError;
  async function poll() {
    try {
      if (busy || (document.hidden && revision >= 0)) return;
      const response = await fetch('./scene.json', { cache: 'no-store' });
      if (!response.ok) throw new Error('Can’t reach the layout. Reopen this preview if the machine stopped.');
      const scene = await response.json();
      if (!closed) accept(scene);
      previousError = undefined;
    } catch (error) {
      if (previousError !== error.message && !closed) onError(error);
      previousError = error.message;
    } finally {
      if (!closed) setTimeout(poll, 2500);
    }
  }
  poll();
  return () => { closed = true; };
}

async function save(path, body, progress) {
  if (busy) throw new Error('Wait for the current edit to finish.');
  busy = true;
  try {
    const scene = await new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open('POST', path);
      request.setRequestHeader('X-Spatial-Revision', String(revision));
      request.responseType = 'json';
      request.timeout = 180000;
      if (progress) request.upload.onprogress = e => { if (e.lengthComputable) progress(e.loaded / e.total); };
      request.ontimeout = request.onerror = () => reject(new Error('Connection interrupted. Check the layout before retrying.'));
      request.onload = () => {
        if (request.status === 200 && request.response?.version === 1) resolve(request.response);
        else reject(new Error(request.response?.error || 'Couldn’t save. Check the machine and try again.'));
      };
      request.send(body);
    });
    return accept(scene);
  } finally { busy = false; }
}

export function updateScene(action) {
  return save('./edit', JSON.stringify(action));
}

export function uploadFile(kind, file, onProgress) {
  return save('./import/' + kind + '?name=' + encodeURIComponent(file.name), file, onProgress);
}
