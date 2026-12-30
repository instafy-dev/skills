import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../dashboard/board.js", import.meta.url), "utf8");
const { intents } = JSON.parse(readFileSync(new URL("../dashboard/bound.json", import.meta.url)));

// Run the actual page script with isolated elements and binder events.
function element() {
  return {
    addEventListener(name, listener) { this[name] = listener; },
    prepend(child) { this.firstChild = child; },
    replaceChildren(...children) { this.children = children; },
    setCustomValidity(message) { this.validationMessage = message; },
    setAttribute() {}, hasAttribute: () => false,
  };
}

test("the board survives failed controls and records, then keeps only unsent drafts", async () => {
  const elements = {};
  const find = name => elements[name] ??= element();
  const form = find("form");
  form.hidden = true;
  form.querySelector = find;
  const note = Object.assign(element(), { form, name: "note", value: "" });
  form.elements = { note, revision: { value: "" } };
  const events = {};
  const reads = [];
  let online = false;
  const data = { tasks: [], updates: [], revision: "a", decisions: {} };
  const bind = {
    ready: Promise.resolve({ byName: intents }),
    async forms() { if (!online) throw new Error("offline"); },
    async refresh({ ifNeeded }) { reads.push(ifNeeded); return online; },
    records: () => [],
    on(name, listener) { events[name] = listener; },
  };
  const window = { ...element(), instafyBind: bind };
  await runInNewContext(source, {
    document: { querySelector: find, createElement: element },
    window,
    fetch: async () => ({ ok: true, json: async () => data }),
  });
  assert.equal(find("#board").hidden, false);
  assert.equal(form.hidden, true);
  assert.match(find("#form-state").textContent, /Reload board/);
  assert.match(find("#proposal-state").textContent, /Reload board/);
  assert.equal(find("#proposals").children.length, 0);

  online = true;
  await find("#refresh").click();
  assert.deepEqual(reads, [true, false]);
  assert.equal(form.hidden, false);
  assert.equal(find("#proposal-state").hidden, true);
  const type = value => {
    note.value = value;
    find("#board").input({ target: note });
  };
  const send = id => events.intent({ id, ui: "form", name: "propose", params: { note: note.value, revision: "a" } });
  type("Agenda ");
  assert.match(note.validationMessage, /spaces/);
  type("Agenda");
  assert.equal(note.validationMessage, "");
  send("one");
  events.done({ mine: false, id: "one" });
  assert.equal(note.value, "Agenda");
  events.done({ mine: true, id: "one" });
  assert.equal(note.value, "");

  type("First");
  send("two");
  type("Still writing");
  events.done({ mine: true, id: "two" });
  data.revision = "b";
  const sync = find("#sync").textContent;
  const refreshing = window.focus();
  assert.equal(find("#sync").textContent, sync, "the first tap must not move its target while the frame gains focus");
  await refreshing;
  assert.equal(note.value, "Still writing");
  assert.equal(form.elements.revision.value, "a");
  assert.equal(find("button").disabled, true);
  assert.equal(find("#changed").hidden, false);
  elements["[name=revision]"] = form.elements.revision;
  elements["[name=note]"] = note;
  note.focus = () => {};
  find("#changed button").click();
  assert.equal(find("#changed").hidden, true);
  assert.equal(find("button").disabled, false);
  assert.equal(form.elements.revision.value, "b");
  assert.equal(note.value, "Still writing");

  // A stopped proposal stays stopped even if its original board revision returns.
  bind.records = () => [{ cid: "one", value: "Agenda", prov: { intent: { name: "propose", params: { revision: "a" } } } }];
  data.decisions.one = "stopped";
  data.revision = "a";
  await find("#refresh").click();
  assert.equal(find("#proposals").children[0].firstChild.textContent, "Not sent · propose again");
});
