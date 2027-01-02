// Restoring History can move the counter backward or reuse it. Ignore reads
// started before a local save, not scenes with a lower revision.
let revision, previous, receive;
let writes = 0;
let busy = false;

function accept(scene, tag) {
  // Older preview processes only return a numeric revision in the body.
  revision = tag || String(scene.revision);
  // A server restart can add the tag without changing an open draft.
  const identity = JSON.stringify(scene);
  if (identity !== previous) {
    previous = identity;
    receive(scene);
  }
  return scene;
}

export function watchScene(onScene, onError, { refreshOnRecovery = false, onRecovery } = {}) {
  receive = onScene;
  let closed = false, previousError, pending, next;
  async function poll() {
    const started = writes;
    let deadline;
    try {
      if (busy || (document.hidden && previous !== undefined)) return;
      // A stalled response after a restart must not block all later edits.
      // Keep the deadline through the body read, even after a successful status.
      pending = new AbortController();
      deadline = setTimeout(() => pending.abort(), 15000);
      const response = await fetch('./scene.json', { cache: 'no-store', signal: pending.signal }).catch(() => null);
      if (!response?.ok) throw new Error('Can’t reach the layout. Retrying automatically. Reopen this preview if the machine stopped.');
      const scene = await response.json();
      if (closed || started !== writes) return;
      // An authored page can re-render to clear its offline state. Leave
      // unchanged editor drafts alone after a temporary loss of service.
      if (previousError && refreshOnRecovery) previous = undefined;
      accept(scene, response.headers.get('X-Spatial-Revision'));
      if (previousError) onRecovery?.(previousError);
      previousError = undefined;
    } catch (error) {
      if (closed || started !== writes) return;
      const failure = pending?.signal.aborted ? new Error('The last layout check timed out. Retrying automatically.') : error;
      if (previousError !== failure.message) onError(failure);
      previousError = failure.message;
    } finally {
      clearTimeout(deadline);
      pending = undefined;
      if (!closed) next = setTimeout(poll, 2500);
    }
  }
  poll();
  return () => {
    closed = true;
    clearTimeout(next);
    pending?.abort();
  };
}

async function save(path, body, progress) {
  if (busy) throw new Error('Wait for the current edit to finish.');
  busy = true;
  writes++;
  try {
    const result = await new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open('POST', path);
      request.setRequestHeader('X-Spatial-Revision', revision);
      request.responseType = 'json';
      request.timeout = 180000;
      if (progress) request.upload.onprogress = e => { if (e.lengthComputable) progress(e.loaded / e.total); };
      request.ontimeout = request.onerror = () => reject(new Error('Connection interrupted. Check the layout before retrying.'));
      request.onload = () => {
        if (request.status === 200 && request.response?.version === 1) resolve(request);
        else reject(new Error(request.response?.error || 'Couldn’t save. Check the machine and try again.'));
      };
      request.send(body);
    });
    return accept(result.response, result.getResponseHeader('X-Spatial-Revision'));
  } finally { busy = false; }
}

export function updateScene(action) {
  return save('./edit', JSON.stringify(action));
}

export function uploadFile(kind, file, onProgress) {
  return save('./import/' + kind + '?name=' + encodeURIComponent(file.name), file, onProgress);
}
