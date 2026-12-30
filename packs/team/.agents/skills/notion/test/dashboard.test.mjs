import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import os from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { dashboard } from "../dashboard.mjs";
import { createClient } from "../notion.mjs";

const page = "410c0076-8119-47ed-b273-09a450ed3f91";
const note = "Invitations sent";
const block = (type, text) => ({
  type, id: randomUUID(), [type]: { rich_text: [{ type: "text", plain_text: text }] }
});

async function setup(t) {
  const root = fs.mkdtempSync(join(os.tmpdir(), "brief-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const files = join(root, "brief/data/records");
  const board = () => JSON.parse(fs.readFileSync(join(files, "board.json")));
  const state = {
    writes: [], calls: [], waits: [], version: "2026-11-18T12:00:00Z",
    rows: [
      block("to_do", "Board: Send invites"), block("paragraph", "Update: Agenda ready"),
      block("heading_1", "Board: hidden title"), block("paragraph", "hidden notes"),
      { type: "paragraph", paragraph: { rich_text: [{ type: "mention", plain_text: "Update: hidden person" }] } },
      { type: "to_do", to_do: { rich_text: [{ type: "text", plain_text: "Board: hidden link", href: "hidden" }] } }
    ],
  };
  const client = createClient({
    env: { NOTION_API_KEY: "test-secret" },
    sleep: async ms => {
      if (ms === 120_000) state.waits.shift()();
    },
    fetch: async (url, init) => {
      assert.equal(init.headers.Authorization, "Bearer test-secret");
      state.calls.push(init.method === "PATCH" ? "append" : url.includes("/pages/") ? "page" : "blocks");
      if (state.error) return Response.json({ message: "hidden provider detail" }, { status: state.error });
      if (new URL(url).pathname === "/v1/pages/" + page) {
        return Response.json({ id: page, last_edited_time: state.version, properties: { title: "hidden" } });
      }
      assert.equal(new URL(url).pathname, "/v1/blocks/" + page + "/children");
      if (init.method === "PATCH") {
        if (state.waits.length) return Response.json({}, { status: 429, headers: { "Retry-After": "120" } });
        const { children } = JSON.parse(init.body);
        state.writes.push(children);
        if (state.offline) throw new Error("transport lost");
        const added = block("paragraph", children[0].paragraph.rich_text[0].text.content);
        if (!state.lag) state.rows.push(added);
        return Response.json({ results: [added] });
      }
      return Response.json({ results: state.rows, has_more: !!state.incomplete });
    },
  });
  const run = (cmd, ...args) => dashboard([cmd, "brief", page, ...args], { root, client });
  const review = (...args) => run("review", ...args);
  const propose = (value = note, cid = "clm_brief:" + randomUUID() + "_note_brief") => {
    const params = { note: value, revision: board().revision };
    const record = { cid, value, prov: { intent: { name: "propose", params } } };
    fs.writeFileSync(join(files, "propose.json"), JSON.stringify({ records: [record] }));
    return cid;
  };
  await dashboard(["init", "brief"], { root });
  await run("sync");
  return { root, files, board, state, run, review, propose, client };
}

async function templateFixture(t) {
  const root = fs.mkdtempSync(join(os.tmpdir(), "brief-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const skill = join(root, "skill");
  fs.mkdirSync(skill);
  for (const name of ["dashboard", "dashboard.mjs", "notion.mjs"]) {
    fs.cpSync(new URL("../" + name, import.meta.url), join(skill, name), { recursive: true });
  }
  const { dashboard: local } = await import(pathToFileURL(join(skill, "dashboard.mjs")));
  const init = () => local(["init", "sites/brief"], { root });
  return { init, template: join(skill, "dashboard"), sites: join(root, "sites") };
}

test("a missing template file leaves no partial site and retry copies every byte", async t => {
  const { init, template, sites } = await templateFixture(t);
  const css = join(template, "board.css");
  fs.unlinkSync(css);
  await assert.rejects(init(), { code: "ENOENT" });
  assert.deepEqual(fs.readdirSync(sites), []);

  fs.writeFileSync(css, Buffer.from([0, 255, 13, 10, 128]));
  assert.deepEqual(await init(), { initialized: "sites/brief" });
  assert.deepEqual(fs.readdirSync(sites), ["brief"]);
  for (const file of fs.readdirSync(template, { recursive: true })) {
    const source = join(template, file);
    if (fs.statSync(source).isFile()) {
      assert.deepEqual(fs.readFileSync(join(sites, "brief", file)), fs.readFileSync(source), file);
    }
  }
});

test("init rejects a link at the template root or its handlers directory", async t => {
  for (const part of ["", "handlers"]) {
    const { init, template, sites } = await templateFixture(t);
    const folder = join(template, part);
    fs.renameSync(folder, folder + "-other");
    fs.symlinkSync(folder + "-other", folder, "dir");
    await assert.rejects(init(), /without symlinks/);
    assert.deepEqual(fs.readdirSync(sites), []);
  }
});

// The first file is already staged. The second would agree with its changed source.
for (const name of ["index.html", "board.css"]) {
  test("init stops if the template changes while copying " + name, async t => {
    const { init, template, sites } = await templateFixture(t);
    const copy = fs.copyFileSync;
    const hook = t.mock.method(fs, "copyFileSync", (...args) => {
      copy(...args);
      fs.writeFileSync(join(template, name), "changed");
    }, { times: 1 });
    syncBuiltinESMExports();
    try {
      await assert.rejects(init(), /verification/);
    } finally {
      hook.mock.restore();
      syncBuiltinESMExports();
    }
    assert.deepEqual(fs.readdirSync(sites), []);
    assert.deepEqual(await init(), { initialized: "sites/brief" });
  });
}

test("init refuses an empty folder, a file or a link at the destination", async t => {
  const root = fs.mkdtempSync(join(os.tmpdir(), "brief-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  fs.mkdirSync(join(root, "empty"));
  fs.writeFileSync(join(root, "file"), "mine");
  fs.symlinkSync("empty", join(root, "link"), "dir");
  for (const name of ["empty", "file", "link"]) {
    await assert.rejects(dashboard(["init", name], { root }), { code: "EEXIST" });
  }
  assert.deepEqual(fs.readdirSync(root).sort(), ["empty", "file", "link"]);
  assert.deepEqual(fs.readdirSync(join(root, "empty")), []);
  assert.equal(fs.readFileSync(join(root, "file"), "utf8"), "mine");
  assert.equal(fs.readlinkSync(join(root, "link")), "empty");
});

test("project only selected top-level text and leave edited files alone", async t => {
  const { root, board, run } = await setup(t);
  assert.deepEqual(board().tasks, [{ text: "Send invites", done: false }]);
  assert.deepEqual(board().updates, ["Agenda ready"]);
  assert.doesNotMatch(JSON.stringify(board()), new RegExp("hidden|secret|" + page));
  const html = join(root, "brief/index.html");
  const asset = join(root, "brief/notes.bin");
  const bytes = Buffer.from([0, 255, 13, 10, 128]);
  fs.writeFileSync(asset, bytes);
  fs.writeFileSync(html, "custom");
  const previous = board();
  await assert.rejects(dashboard(["init", "brief"], { root }), /EEXIST/);
  assert.deepEqual(board(), previous);
  await run("sync");
  assert.equal(fs.readFileSync(html, "utf8"), "custom");
  assert.deepEqual(fs.readFileSync(asset), bytes);
});

test("approval binds the exact safe paragraph to a single proposal and verifies the returned id", async t => {
  const { state, review, board, propose } = await setup(t);
  const cid = propose();
  const { plans: [plan] } = await review();
  assert.equal(plan.page, page);
  assert.equal(plan.request.method, "PATCH");
  assert.doesNotMatch(JSON.stringify(plan), /test-secret/);
  assert.equal(state.writes.length, 0);
  propose("Something different", cid);
  await assert.rejects(review("--confirm", plan.key), /No matching/);
  propose(note, cid);
  const result = await review("--confirm", plan.key);
  assert.equal(board().decisions[cid], "verified");
  assert.equal(result.block, state.rows.at(-1).id);
  assert.equal(board().updates.at(-1), note);
  await assert.rejects(review("--confirm", plan.key), /No matching/);
  assert.deepEqual(state.writes, [plan.request.body.children]);
});

test("the owner rechecks the board after every rate limit before retrying the same paragraph", async t => {
  const { propose, review, state, board } = await setup(t);
  const cid = propose();
  const { plans: [plan] } = await review();
  state.calls.length = 0;
  state.waits.push(() => {}, () => {});
  const result = await review("--confirm", plan.key);
  const attempt = ["page", "blocks", "append"];
  assert.deepEqual(state.calls, [...attempt, ...attempt, ...attempt, "page", "blocks"]);
  assert.deepEqual(state.writes, [plan.request.body.children]);
  assert.equal(result.status, "verified");
  assert.equal(board().decisions[cid], "verified");
});

for (const [mode, reason] of [
  ["changed", /Not sent. Board changed/],
  ["revoked", /Not sent. Board unavailable/],
  ["full", /Not sent. Make room/],
]) {
  test("a rate-limited append stops when the page is " + mode, async t => {
    const { propose, review, state, board, run } = await setup(t);
    const cid = propose();
    const { plans: [plan] } = await review();
    state.calls.length = 0;
    state.waits.push(() => {
      if (mode === "changed") state.rows[0].to_do.checked = true;
      if (mode === "revoked") state.error = 403;
      if (mode === "full") while (state.rows.length < 100) state.rows.push(block("paragraph", "private"));
    });
    await assert.rejects(review("--confirm", plan.key), reason);
    assert.equal(state.calls.filter(call => call === "append").length, 1);
    assert.equal(board().decisions[cid], "stopped");
    if (mode === "changed") assert.equal(board().tasks[0].done, true);
    if (mode === "revoked") assert.equal(board().tasks, undefined);
    state.rows[0].to_do.checked = false;
    state.error = 0;
    await run("sync");
    assert.equal(board().revision, plan.revision);
    await assert.rejects(review("--confirm", plan.key), /No matching/);
    assert.equal(state.writes.length, 0);
  });
}

test("denial and changed pages cannot be approved by reusing an old key", async t => {
  const { propose, review, board, state, root, client } = await setup(t);
  const cid = propose();
  const { plans: [plan] } = await review();
  await review("--decline", plan.key);
  assert.equal(board().decisions[cid], "declined");
  await assert.rejects(review("--confirm", plan.key), /No matching/);
  propose();
  const { plans: [next] } = await review();
  state.version = "2026-11-18T12:01:00Z";
  await assert.rejects(review("--confirm", next.key), /Board changed/);
  await assert.rejects(review("--confirm", next.key), /No matching/);
  await assert.rejects(dashboard(["review", "brief", randomUUID()], { root, client }), /Different page/);
  assert.equal(state.writes.length, 0);
});

test("failed, partial or revoked reads clear the projection without leaking provider details", async t => {
  const { root, run, board, state } = await setup(t);
  for (const status of [401, 403, 404, 500]) {
    state.error = status;
    await assert.rejects(run("sync"), e => e.message.endsWith("HTTP " + status) && !/hidden/.test(e.message));
    assert.equal(board().revision, undefined);
  }
  state.error = 0;
  state.incomplete = true;
  await assert.rejects(run("sync"), /100-block/);
  const client = createClient({ env: {}, fetch: () => assert.fail("request without setup") });
  await assert.rejects(dashboard(["sync", "brief", page], { root, client }), /NOTION_API_KEY/);
  assert.equal(board().tasks, undefined);
});

for (const mode of ["offline", "lag"]) {
  test("uncertain writes are never retried, even when the page revision stays unchanged · " + mode, async t => {
    const { propose, review, state, run, board } = await setup(t);
    const cid = propose();
    const { plans: [plan] } = await review();
    state[mode] = true;
    await assert.rejects(review("--confirm", plan.key), /unverified/);
    await run("sync");
    assert.equal(board().decisions[cid], "unverified");
    await assert.rejects(review("--confirm", plan.key), /No matching/);
    assert.equal(state.writes.length, 1);
  });
}

test("untrusted records, concurrent decisions and links cannot redirect a write", async t => {
  const { root, propose, review, files, state } = await setup(t);
  for (const input of ["", "  ", "one\n# other block", "a".repeat(241), "word\u202Etest"]) {
    propose(input);
    assert.deepEqual((await review()).plans, []);
  }
  await assert.rejects(dashboard(["init", "../escape"], { root }), /relative/);
  fs.symlinkSync(root, join(root, "link"));
  await assert.rejects(dashboard(["init", "link/new"], { root }), /symlinks/);
  propose();
  const { plans: [plan] } = await review();
  const results = await Promise.allSettled([review("--confirm", plan.key), review("--confirm", plan.key)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(state.writes.length, 1);
  fs.unlinkSync(join(files, "propose.json"));
  fs.symlinkSync(join(files, "board.json"), join(files, "propose.json"));
  await assert.rejects(review(), /regular/);
});

test("the dashboard receipt records exact bytes and never includes board data", async t => {
  const { root, run } = await setup(t);
  const hash = data => createHash("sha256").update(data).digest("hex");
  const hashes = {};
  for (const file of ["board.css", "board.js", "bound.json", "handlers/propose.mjs", "index.html"]) {
    const source = fs.readFileSync(new URL("../dashboard/" + file, import.meta.url));
    assert.deepEqual(fs.readFileSync(join(root, "brief", file)), source);
    hashes[file] = hash(source);
  }
  const receipt = fs.readFileSync(join(root, "brief/.template.json"));
  assert.deepEqual(JSON.parse(receipt), { schema: 1, generator: "notion", version: hash(JSON.stringify(hashes)), hashes });
  await run("sync");
  assert.deepEqual(fs.readFileSync(join(root, "brief/.template.json")), receipt);
});

test("dashboard template actions use the installed binder without calling Notion", async t => {
  const { root, state, client } = await setup(t);
  state.calls.length = 0;
  const hook = registerHooks({ resolve(name, context, next) {
    return next(name === "/opt/instafy-cli/dist/bind/src/template.mjs"
      ? pathToFileURL(join(root, "binder.mjs")).href : name, context);
  } });
  t.after(() => hook.deregister());
  const invoke = (...args) => dashboard(args, { root, client });
  await assert.rejects(invoke("plan", "brief"), /requires a newer Instafy CLI/);
  fs.writeFileSync(join(root, "binder.mjs"), "export function updateTemplate(options) { return options; }");
  const plan = await invoke("plan", "brief");
  assert.equal(plan.action, "plan");
  assert.equal(plan.root, root);
  assert.equal(plan.site, "brief");
  assert.equal(plan.generator, "notion");
  assert.equal(plan.source, join(import.meta.dirname, "../dashboard"));
  assert.deepEqual(plan.files, ["board.css", "board.js", "bound.json", "handlers/propose.mjs", "index.html"]);
  const receipt = JSON.parse(fs.readFileSync(join(root, "brief/.template.json")));
  assert.equal(plan.versions.at(-1), receipt.version);
  assert.ok(plan.versions.includes("75eeb9ac3065937087df8a9bcba57c31b671af093a18b44a946940e3b8b0d0dd"));
  assert.ok(plan.versions.includes("ee97bc19f0c18fae09952dacae09022e8b7bba7bb9f8618626cf34367b32afa4"));
  assert.ok(plan.versions.includes("7ae4626468227b36f4159dae2de6edbf385a7e7299d7f4eb1bb72ea81d6e7cdc"));
  for (const action of ["apply", "recover"]) {
    await assert.rejects(invoke(action, "brief"), /plan ID/);
    const planId = "c".repeat(64);
    assert.deepEqual(await invoke(action, "brief", planId), { ...plan, action, planId });
  }
  assert.deepEqual(state.calls, []);
});
