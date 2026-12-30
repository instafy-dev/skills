const find = selector => document.querySelector(selector);
const bind = window.instafyBind;
let board;

function revision() {
  const form = find("form");
  if (!board || !form?.elements.note || !form.elements.revision) return;
  const input = form.elements.revision;
  const stale = form.elements.note.value && input.value && input.value !== board.revision;
  find("#changed").hidden = !stale;
  form.querySelector("button").disabled = !!stale;
  if (!stale) input.value = board.revision;
}

find("#changed button").addEventListener("click", () => {
  find("[name=revision]").value = board.revision;
  revision();
  find("[name=note]").focus();
});

// Mount the binder's form independently so the board stays readable on failure.
let loadingForm = false;
async function loadForm() {
  const state = find("#form-state");
  if (state.hidden || loadingForm) return;
  loadingForm = true;
  state.textContent = "Loading the proposal form…";
  try {
    const [{ byName }] = await Promise.all([bind.ready, bind.forms()]);
    const field = byName.propose.params.properties.note;
    const pattern = new RegExp(field.pattern);
    const form = find("form");
    form.elements.note.maxLength = field.maxLength;
    let sent;
    bind.on("intent", ({ id, name, params, ui }) => {
      if (name === "propose" && ui === "form") sent = { id, ...params };
    });
    bind.on("done", ({ id, mine }) => {
      if (!mine || sent?.id !== id) return;
      const current = find("form");
      const { note, revision: version } = current.elements;
      if (!sent.edited && note.value === sent.note && version.value === sent.revision) {
        note.value = "";
        revision();
      } else if (note.value) {
        current.querySelector("output").textContent = "Previous note sent. Your edits are still a draft.";
      }
      sent = null;
    });
    find("#board").addEventListener("input", ({ target }) => {
      if (target.name !== "note") return;
      if (sent) sent.edited = true;
      const hint = target.value && !pattern.test(target.value)
        ? "Use one line without leading or trailing spaces or hidden formatting characters." : "";
      target.setCustomValidity(hint);
      target.setAttribute("aria-invalid", String(!!hint));
      if (!target.form.hasAttribute("aria-busy")) target.form.querySelector("output").textContent = hint;
      revision();
    });
    revision();
    form.hidden = false;
    state.hidden = true;
  } catch {
    state.textContent = "The proposal form is unavailable. Select Reload board to retry. Older versions may need a full page reload.";
  } finally {
    loadingForm = false;
  }
}

function list(selector, rows, empty) {
  find(selector).replaceChildren(...(rows.length ? rows : [item(empty)]));
}

function item(text) {
  const li = document.createElement("li");
  li.textContent = text;
  return li;
}

function proposals() {
  if (!board) return;
  const labels = {
    verified: "Added to Notion", declined: "Declined", unverified: "Check with owner", stopped: "Not sent · propose again"
  };
  const notes = bind?.records().filter(row => row.prov.intent?.name === "propose") ?? [];
  if (!notes.length && !find("#proposal-state").hidden) return find("#proposals").replaceChildren();
  list("#proposals", notes.reverse().map(row => {
    const li = item(row.value);
    const status = document.createElement("strong");
    status.textContent = labels[board.decisions[row.cid]] ||
      (row.prov.intent.params.revision === board.revision ? "Awaiting review" : "Board changed · propose again");
    li.prepend(status);
    return li;
  }), bind?.refresh ? "No proposals yet." : "No proposals shown. Reload the page if any are missing.");
}

async function loadProposals(manual) {
  const state = find("#proposal-state");
  state.hidden = false;
  state.textContent = "Loading proposals…";
  try {
    // Older clients load records automatically but lack a refresh API.
    state.hidden = !!bind && (!bind.refresh || await bind.refresh({ ifNeeded: !manual }));
  } catch {
    state.hidden = false;
  }
  if (!state.hidden) state.textContent = "Some proposals may be missing. Select Reload board to retry.";
  proposals();
}

async function refresh(manual = false) {
  const button = find("#refresh");
  if (button.disabled) return;
  button.disabled = true;
  loadForm();
  // A tap can focus the frame before the click. Keep the date in place so the link below stays under the finger.
  if (!board || manual) find("#sync").textContent = "Loading the shared board…";
  try {
    await bind?.ready;
    const response = await fetch("data/records/board.json", { cache: "no-store" });
    if (!response.ok) throw new Error();
    const next = await response.json();
    if (!next.revision) throw new Error();
    board = next;
    const done = board.tasks.filter(task => task.done).length;
    find("#count").textContent = done + " / " + board.tasks.length;
    find("progress").max = board.tasks.length || 1;
    find("progress").value = done;
    list("#tasks", board.tasks.map(task => {
      const li = item(task.text);
      const mark = document.createElement("span");
      mark.textContent = task.done ? "✓" : "○";
      mark.setAttribute("aria-label", task.done ? "Done" : "Open");
      li.classList.toggle("done", task.done);
      li.prepend(mark);
      return li;
    }), "No shared tasks.");
    list("#updates", [...board.updates].reverse().map(item), "No shared updates.");
    revision();
    find("#sync").textContent = "Synced from Notion · " + new Date(board.synced).toLocaleString();
    find("#board").hidden = false;
    await loadProposals(manual);
  } catch {
    board = null;
    find("#board").hidden = true;
    for (const selector of ["#tasks", "#updates", "#proposals", "#count"]) find(selector).replaceChildren();
    find("progress").value = 0;
    find("#sync").textContent = "Board unavailable. Ask the owner to sync, then reload the board.";
  } finally {
    button.disabled = false;
  }
}

find("#refresh").addEventListener("click", () => refresh(true));
bind?.on("records", proposals);
window.addEventListener("focus", () => refresh());
refresh();
