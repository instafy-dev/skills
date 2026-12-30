// Trusted owner command. Never load code, secrets or a destination from the site.
import { createHash, randomUUID } from "node:crypto";
import {
  constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync,
  rmdirSync, rmSync, unlinkSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createClient, notionId } from "./notion.mjs";

const files = ["index.html", "board.css", "board.js", "bound.json", "handlers/propose.mjs"];
// After changing dashboard files, append the new .template.json version from a clean
// creation here. Keep prior versions in order. Only the last one may be installed by an update.
const versions = [
  "75eeb9ac3065937087df8a9bcba57c31b671af093a18b44a946940e3b8b0d0dd", // a6de789
  "ee97bc19f0c18fae09952dacae09022e8b7bba7bb9f8618626cf34367b32afa4", // aabb8f6
  "7ae4626468227b36f4159dae2de6edbf385a7e7299d7f4eb1bb72ea81d6e7cdc",
  "91b3d892f4e1d93d440363e7583da42b30c161225719062e5a78d7988baec23e",
];
const template = JSON.parse(regularBytes(join(directory(import.meta.dirname, "dashboard"), "bound.json")));
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fields = template.intents.propose.params.properties;
const valid = (value, field) => typeof value === "string" &&
  value.length <= (field.maxLength ?? 64) && new RegExp(field.pattern, "u").test(value);

function directory(root, path, create = false) {
  let dir = root;
  for (const part of path.split("/")) {
    if (!/^[\w-]+$/.test(part)) throw new Error("Use a relative site path under the workspace.");
    dir = join(dir, part);
    if (create && !lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir, { mode: 0o700 });
    if (!lstatSync(dir).isDirectory()) throw new Error("Expected a directory without symlinks.");
  }
  return dir;
}

function regularBytes(file, stat = lstatSync(file)) {
  if (!stat.isFile() || stat.nlink !== 1) throw new Error("Expected a regular, unlinked file.");
  return readFileSync(file);
}

function read(file, fallback) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  return stat ? JSON.parse(regularBytes(file, stat)) : fallback;
}

function publish(stage, dir) {
  // POSIX rename can replace an empty folder. Reserve it exclusively after all copies succeed.
  mkdirSync(dir, { mode: 0o700 });
  if (process.platform === "win32") {
    rmdirSync(dir); // Windows requires an absent destination.
    return renameSync(stage, dir);
  }
  try {
    renameSync(stage, dir);
  } catch (error) {
    try { rmdirSync(dir); } // Never remove anything another writer added to the reservation.
    catch (cleanup) {
      if (cleanup.code !== "ENOTEMPTY" && cleanup.code !== "ENOENT") throw cleanup;
    }
    throw error;
  }
}

function init(root, site) {
  const parts = site.split("/");
  const name = parts.pop();
  if (!/^[\w-]+$/.test(name)) throw new Error("Choose a new site folder.");
  const parent = parts.length ? directory(root, parts.join("/"), true) : root;
  const dir = join(parent, name);
  const source = directory(import.meta.dirname, "dashboard");
  directory(source, "handlers");
  const inputs = new Map(files.map(file => [file, regularBytes(join(source, file))]));
  const stage = mkdtempSync(join(parent, ".brief-"));
  try {
    directory(stage, "handlers", true);
    directory(stage, "data/records", true);
    for (const file of files) {
      copyFileSync(join(source, file), join(stage, file), constants.COPYFILE_EXCL);
    }
    directory(import.meta.dirname, "dashboard/handlers");
    directory(stage, "handlers");
    const hashes = {};
    for (const file of files.toSorted()) {
      const bytes = inputs.get(file);
      if (!regularBytes(join(source, file)).equals(bytes) || !regularBytes(join(stage, file)).equals(bytes)) {
        throw new Error("Copy failed verification: " + file);
      }
      hashes[file] = createHash("sha256").update(bytes).digest("hex");
    }
    const receipt = { schema: 1, generator: "notion", version: digest(hashes), hashes };
    writeFileSync(join(stage, ".template.json"), JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" });
    publish(stage, dir);
  } catch (error) {
    rmSync(stage, { recursive: true, force: true });
    throw error;
  }
  return { initialized: site };
}

// The prefix is an explicit publishing choice. Never serialize a page or a rich text object.
function line(block) {
  if (!block || block.archived || block.in_trash) return;
  const prefix = block.type === "to_do" ? "Board: " : block.type === "paragraph" ? "Update: " : null;
  if (!prefix) return;
  const runs = block[block.type]?.rich_text;
  if (!Array.isArray(runs) || runs.some(run => run.type !== "text" || run.href || run.text?.link)) return;
  const text = runs.map(run => run.plain_text).join("");
  if (text.startsWith(prefix) && text.length > prefix.length) return text.slice(prefix.length);
}

async function snapshot(client, id) {
  const page = await client.page(id);
  if (page?.id !== id || !page.last_edited_time || page.archived || page.in_trash) throw new Error();
  const list = await client.blocks(id);
  if (list.has_more !== false || !Array.isArray(list.results)) throw new Error();
  const tasks = [], updates = [];
  for (const block of list.results) {
    const text = line(block);
    if (!text) continue;
    if (block.type === "to_do") tasks.push({ text, done: block.to_do.checked === true });
    else updates.push(text);
  }
  const revision = digest([id, page.last_edited_time, tasks, updates]);
  return { blocks: list.results, view: { revision, tasks, updates, synced: new Date().toISOString() } };
}

function proposals(dir, board) {
  const rows = read(join(dir, "propose.json"), { records: [] }).records;
  return rows.flatMap(row => {
    const params = row?.prov?.intent?.params;
    if (!/^clm_brief:[a-f0-9-]{36}_note_brief$/.test(row?.cid) || row?.prov?.intent?.name !== "propose" ||
        !valid(params?.revision, fields.revision) || !valid(params?.note, fields.note) ||
        params.note !== row.value || board.decisions[row.cid] || params.revision !== board.revision) return [];
    return [{ cid: row.cid, text: "Update: " + params.note }];
  });
}

async function updateDashboard(root, [action, site, planId]) {
  const binder = await import("/opt/instafy-cli/dist/bind/src/template.mjs").catch(error => {
    if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
  });
  if (!binder?.updateTemplate) throw new Error("Updating a dashboard requires a newer Instafy CLI.");
  return binder.updateTemplate({
    root, site, source: directory(import.meta.dirname, "dashboard"), generator: "notion",
    files: files.toSorted(), versions, action, planId
  });
}

export async function dashboard(args, { root = process.cwd(), client } = {}) {
  const [command, site, page, decision, key] = args;
  if (command === "init" && args.length === 2) return init(root, site);
  if (["plan", "apply", "recover"].includes(command)) {
    if (!site || args.length !== (command === "plan" ? 2 : 3)) {
      throw new Error("Use plan SITE, apply SITE <plan ID> or recover SITE <plan ID>.");
    }
    return updateDashboard(root, args);
  }
  const review = command === "review";
  const decide = review && args.length === 5 && ["--confirm", "--decline"].includes(decision);
  if (!((review || command === "sync") && args.length === 3) && !decide) {
    throw new Error("Use init SITE, sync SITE PAGE or review SITE PAGE [--confirm KEY | --decline KEY].");
  }
  client ??= createClient();
  const id = notionId(page);
  const dir = directory(root, site + "/data/records");
  const file = join(dir, "board.json");
  const lock = join(dir, "owner.lock");
  writeFileSync(lock, "", { flag: "wx", mode: 0o600 });
  try {
    const old = read(file, null);
    const target = digest(id);
    if (old && old.target !== target) throw new Error("Different page. Create a separate site.");
    if (!old && review) throw new Error("Sync this page before reviewing.");
    const decisions = old?.decisions ?? {};
    function store(view = {}) {
      const tmp = file + "." + randomUUID();
      writeFileSync(tmp, JSON.stringify({ target, decisions, ...view }), { flag: "wx", mode: 0o600 });
      renameSync(tmp, file);
    }
    let current;
    try {
      current = await snapshot(client, id);
    } catch (error) {
      store();
      throw new Error("Board unavailable. Check NOTION_API_KEY, page access and the 100-block limit." +
        (Number.isInteger(error.status) ? " HTTP " + error.status : ""));
    }
    const { view, blocks } = current;
    store(view);
    if (!review) return { tasks: view.tasks.length, updates: view.updates.length };
    if (view.revision !== old.revision) throw new Error("Board changed. Reload and propose again.");
    const plans = [];
    for (const { cid, text } of proposals(dir, { ...view, decisions })) {
      const { request } = await client.append(id, { text });
      const change = { cid, page: id, revision: view.revision, request };
      plans.push({ key: digest(change), ...change, text });
    }
    if (!decide) return { dry_run: true, plans };
    const plan = plans.find(item => item.key === key);
    if (!plan) throw new Error("Review the current proposal first. No matching pending change.");
    const { cid, text } = plan;
    if (decision === "--decline") {
      decisions[cid] = "declined";
      store(view);
      return { cid, status: "declined" };
    }
    if (blocks.length >= 100) throw new Error("Page full. Leave room for verification.");
    // Persist before the request. A crash or uncertain outcome must never replay a write.
    decisions[cid] = "unverified";
    store(view);
    // Notion refused the write. Approval may have gone stale during Retry-After.
    async function beforeRetry() {
      const fresh = await snapshot(client, id).catch(() => null);
      if (fresh?.view.revision === view.revision && fresh.blocks.length < 100) return;
      decisions[cid] = "stopped";
      store(fresh?.view);
      const reason = !fresh ? "Board unavailable. Check access and sync again." :
        fresh.blocks.length >= 100 ? "Make room on the page and sync again." : "Board changed.";
      throw new Error(`Not sent. ${reason} Reload the board and propose again.`);
    }
    try {
      const { result } = await client.append(id, { text, confirm: true, beforeRetry });
      const after = await snapshot(client, id);
      const added = result?.results?.[0];
      if (result?.results?.length !== 1 || !added?.id || blocks.some(b => b.id === added.id) ||
          !after.blocks.some(b => b.id === added.id && b.type === "paragraph" && line(b) === text.slice(8))) {
        throw new Error();
      }
      decisions[cid] = "verified";
      store(after.view);
      return { cid, status: "verified", block: added.id };
    } catch (error) {
      if (decisions[cid] === "stopped") throw error;
      decisions[cid] = "unverified";
      store();
      throw new Error("Append unverified. Inspect the page manually before proposing anything else.");
    }
  } finally {
    unlinkSync(lock);
  }
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await dashboard(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
