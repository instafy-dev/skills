const find = selector => document.querySelector(selector);
const bind = window.instafyBind;
let board;
function revision() {
  const form = find("form");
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
find("form").addEventListener("input", () => { if (board) revision(); });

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
  const labels = { verified: "Added to Notion", declined: "Declined", unverified: "Check with owner" };
  const notes = bind.records().filter(row => row.prov.intent?.name === "propose");
  list("#proposals", notes.reverse().map(row => {
    const li = item(row.value);
    const status = document.createElement("strong");
    status.textContent = labels[board.decisions[row.cid]] ||
      (row.prov.intent.params.revision === board.revision ? "Awaiting review" : "Board changed · propose again");
    li.prepend(status);
    return li;
  }), "No proposals yet.");
}

async function refresh() {
  const button = find("#refresh");
  if (button.disabled) return;
  button.disabled = true;
  find("#sync").textContent = "Loading the shared board…";
  try {
    await Promise.all([bind.ready, bind.forms()]);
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
    proposals();
    find("#board").hidden = false;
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

find("#refresh").addEventListener("click", refresh);
bind?.on("records", proposals);
window.addEventListener("focus", refresh);
refresh();
