// Loading of the presentation manifest. The site only reads: every status and finding comes
// from the manifest as written by the engine.

import { Retrieval } from "./retrieval.js";
import { expandClaim } from "./shared.js";
import { statusView } from "./presentation.js";
export { notProved } from "./presentation.js";

import { project, settleProject } from "./project.svelte.js";

const cache = new Map();

// An audit published elsewhere is read with `?audit=<address of its directory>`: the data comes
// from there, as data only. The address must be https (or a local server, for testing).
function auditBase() {
  const a = new URLSearchParams(location.search).get("audit");
  if (!a) return null;
  let u;
  try {
    u = new URL(a, location.href);
  } catch {
    return { error: `not an address: ${a}` };
  }
  const local = u.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
  if (u.protocol !== "https:" && !local) return { error: `an audit must be at an https address: ${a}` };
  u.search = "";
  u.hash = "";
  // The audit's directory: given as `…/audit/`, `…/audit` or `…/audit/index.html`.
  if (/\.(json|html?)$/i.test(u.pathname)) u.pathname = u.pathname.replace(/[^/]*$/, "");
  else if (!u.pathname.endsWith("/")) u.pathname += "/";
  return { href: u.href };
}

export const AUDIT = auditBase();

// The address of one of the site's files: under the audit's directory when one is being read.
export function resolve(path) {
  if (!AUDIT?.href) return path;
  if (!inside(path)) throw new Error(`${path}: outside the audit's directory`);
  return new URL(path, AUDIT.href).href;
}

// A data path an audit names must stay inside its directory.
function inside(path) {
  return typeof path === "string" && path && !/^[a-z][\w+.-]*:|^\/|(^|\/)\.\.(\/|$)/i.test(path);
}

// A one-file bundle (`prooflens bundle`) carries its data in `window.__PROOFLENS__`, keyed by the
// same paths the site fetches, so it works opened straight from disk.
async function getJson(path) {
  const bundled = window.__PROOFLENS__;
  if (bundled) {
    if (!(path in bundled)) throw new Error(`${path}: not in this bundle`);
    return bundled[path];
  }
  if (!cache.has(path)) {
    const pending = Promise.resolve().then(() => fetch(resolve(path), AUDIT ? { credentials: "omit", referrerPolicy: "no-referrer" } : {}).then((r) => {
        if (!r.ok) throw new Error(`${path}: ${r.status}`);
        return r.json();
      }));
    cache.set(path, pending);
    pending.catch(() => { if (cache.get(path) === pending) cache.delete(path); });
  }
  return cache.get(path);
}

// The audit's descriptor (`audit.json`), when an audit is read from elsewhere; null otherwise.
export let auditInfo = null;

// The index this page shows, once loaded, for components that need its project details.
export let siteIndex = null;

export async function loadIndex() {
  siteIndex = await loadIndexData();
  if (siteIndex.schema !== "prooflens/manifest@1") throw new Error("Old reader data: rebuild the audit with the current MachineChecked version.");
  // A paper page lists the Lean projects that formalise the paper; one is shown at a time.
  if (Array.isArray(siteIndex.projects)) {
    settleProject(siteIndex.projects.filter((r) => typeof r === "string"),
                  (Array.isArray(siteIndex.audit_order) ? siteIndex.audit_order : []).filter((r) => auditOf(siteIndex, r)));
  }
  return siteIndex;
}

async function loadIndexData() {
  if (!AUDIT) return getJson("data/index.json");
  if (AUDIT.error) throw new Error(AUDIT.error);
  const d = await getJson("audit.json");
  if (!d || typeof d !== "object" || !String(d.schema || "").startsWith("machinechecked/audit@")) {
    throw new Error("audit.json is not a MachineChecked audit descriptor");
  }
  if (!inside(d.data)) throw new Error("audit.json names its data outside its directory");
  auditInfo = d;
  return getJson(d.data);
}

// Whether the page is served by `machinechecked view`, which can save links into the repository:
// that local server (on a loopback address only) marks the data index it serves `editable`. A
// static copy of the site, an audit or a bundle never is, and asks no server anything.
export function canEdit(index) {
  if (window.__PROOFLENS__ || AUDIT) return false;
  const loopback = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
  return loopback && index?.editable === true;
}

export async function saveLink(req) {
  const r = await fetch("api/link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(req) });
  const out = await r.json();
  if (!r.ok) throw new Error(out.error || r.statusText);
  return out;
}

// A symbol link made in the local reader (full assessment): recorded with the checks of
// `machinechecked symbol add`, under the name given.
export async function saveSymbol(req) {
  const r = await fetch("api/symbol", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(req) });
  const out = await r.json();
  if (!r.ok) throw new Error(out.error || r.statusText);
  return out;
}

// The workspace records an audit publishes for a claim (`prooflens/published-work@1`): the
// passport names their file in `work`; a paper page carries them in the claim's record already.
export async function loadWork(claim) {
  const w = claim?.work;
  if (!w) return null;
  if (typeof w === "object") return w;
  if (!inside(w)) throw new Error(`${w}: outside the audit's directory`);
  const data = await getJson("data/" + w);
  return data?.schema === "prooflens/published-work@1" && data.claim === claim.id ? data : null;
}

export function loadLeanIndex(index) {
  return getJson(index.lean_index || "data/lean-index.json");
}

// The content index of every project declaration (lib/retrieval.js), or null when the build has
// none (a full assessment's site).
const retrievals = new Map();
export function loadRetrieval(index) {
  if (!index.retrieval) return Promise.resolve(null);
  if (!retrievals.has(index.retrieval)) {
    const p = getJson(index.retrieval).then((d) => new Retrieval(d));
    retrievals.set(index.retrieval, p);
    p.catch(() => retrievals.delete(index.retrieval));
  }
  return retrievals.get(index.retrieval);
}

export async function loadSearch(index) {
  const data = await getJson(index.search || "data/search.json");
  return data.by_project?.[project.repo] || data;
}

// A claim as the chosen project sees it, on a page with several projects (a paper page): only
// that project's links, with the status the engine gave it for that project. Another project's
// links never show here, and are never combined with these.
export function inProject(c, repo) {
  if (!c.by_project) return c;
  const st = c.by_project[repo] || { status_code: "link.none" };
  const links = c.links && c.links.filter((l) => l.repository === repo);
  const { record, audit, ...facts } = st;
  return { ...c, ...(links ? { links } : {}), ...facts, ...(record || {}),
    id: c.id, paper: c.paper, mode: record ? (record.mode || "full") : c.mode, audit: audit || null,
    status_code: st.status_code, status: statusView(st).label, class: statusView(st).class };

}

// A paper page's loaded audit of a repository (`index.audits`), or null.
export function auditOf(index, repo) {
  const a = index?.audits?.[repo];
  return a && a.state === "loaded" ? a : null;
}

// The project whose evidence a claim shows: the chosen one; or, with the audits shown together,
// the first audit (in `project.order`) that maps the claim, `filled` when that is not the
// default one, and `mapped` false (with the default project) when none does. An audit maps a
// claim when its record of the claim is on the page.
export function evidenceFor(c) {
  const repo = project.repo;
  if (!project.combined || !c.by_project) return { repo, filled: false, mapped: true };
  if (c.projects) return { repo: c.projects.includes(repo) ? repo : c.projects[0], filled: !c.projects.includes(repo), mapped: true };
  if (c.by_project[repo]?.audit) return { repo, filled: false, mapped: true };
  const other = project.order.find((r) => r !== repo && c.by_project[r]?.audit);
  return other ? { repo: other, filled: true, mapped: true } : { repo, filled: false, mapped: false };
}

// A claim as the page shows it: through the project whose evidence it shows (`evidenceFor`), with
// `evidence_from` (that project), `filled` (taken from an audit other than the default one), and
// `missing` (one audit is chosen and it does not map the claim), `unmapped` (the audits are shown
// together and none maps it). Statuses are never combined:
// each claim carries exactly one audit's status, or the chosen project's.
export function shownClaim(c) {
  if (!c.by_project) return c;
  const { repo, filled, mapped } = evidenceFor(c);
  return { ...inProject(c, repo), evidence_from: repo, filled, unmapped: !mapped,
    missing: !project.combined && !!auditOf(siteIndex, repo) && !c.by_project[repo]?.audit };
}

// The claims of the index for the chosen project, or for the audits shown together (reactive on
// the choice). Together, a claim another audit lists only by its own record (an equation or a
// passage the paper's headings do not give) is shown when no claim shown has its number.
export function projectClaims(index) {
  if (!index.projects) return index.claims;
  const own = (c) => !c.projects || c.projects.includes(project.repo);
  let rows = index.claims.filter(own);
  if (project.combined) {
    const numbers = new Set(rows.map((c) => c.number).filter(Boolean));
    for (const r of project.order.slice(1)) {
      for (const c of index.claims) {
        if (c.projects?.[0] === r && c.number && !numbers.has(c.number)) { rows.push(c); numbers.add(c.number); }
      }
    }
  }
  return rows.map((c) => {
    const row = shownClaim(c);
    if (project.edition !== "original") {
      return { ...row, anchor: row.audit?.edition === project.edition ? row.audit.audit_anchor : null };
    }
    return row;
  });
}

// A claim's full record, as the engine wrote it (on a page with several projects, show it through
// `inProject`).
export function loadClaim(index, id) {
  const c = index.claims.find((x) => x.id === id);
  if (!c) return Promise.reject(new Error(`no claim ${id} in release ${index.release}`));
  return getJson(`data/claims/${c.file}`).then((rec) => {
    if (!rec || typeof rec !== "object") return rec;
    if (!expanded.has(rec)) expanded.set(rec, expandClaim(rec));
    return expanded.get(rec);
  });
}

// Each claim record expanded once (`expandClaim`), however often it is asked for.
const expanded = new WeakMap();

// The verdict a proof step's author proposes (`data/proposals/<file>`, `steps.split_proposals`), or
// null when there is none. Kept apart from the claim record so that the review page holds it only
// once it asks: at step 3, after the reviewer's own verdict, or on the claim page (#678).
export function loadProposal(index, id) {
  const c = index.claims.find((x) => x.id === id);
  if (!c) return Promise.resolve(null);
  return getJson(`data/proposals/${c.file}`).then((r) => r?.proposed || null, () => null);
}

// A declaration record of the shared store, by the key a claim gives for it. Records never change
// under their key, so one download serves every claim that uses the declaration.
export function loadDecl(key) {
  return getJson(`data/decls/${key}.json`);
}

// A definition expanded at one application (`data/expansions/<key>.json`): a statement refers to
// it by key, and it is fetched when the reader opens it.
export function loadExpansion(key) {
  if (!/^[0-9a-f]{24}$/.test(key || "")) return Promise.reject(new Error(`not an expansion key: ${key}`));
  return getJson(`data/expansions/${key}.json`);
}

// What changed since the release before this one (`data/changes.json`, `changes.py`), if this
// site has an earlier release to compare with.
export function loadChanges(index) {
  if (!index?.changes) return Promise.resolve(null);
  return getJson(index.changes);
}

// The review queue the engine wrote (`data/review-queue.json`), if this site has one.
export function loadQueue(index) {
  return getJson(index.review_queue);
}

// The open units of the review queue in the informed order, with the claims it drew on, from
// `machinechecked view`'s local server, which reads the auditors' workspaces
// (`review_cli.order_route`). A static copy of the site has no such order.
export async function askReviewOrder(order) {
  const r = await fetch(`api/review-order?order=${encodeURIComponent(order)}`, { cache: "no-store" });
  const out = await r.json().catch(() => ({ error: r.statusText }));
  if (!r.ok) throw new Error(out.error || r.statusText);
  return out;
}

// The reviewer's review work under `machinechecked view`: the engine keeps it in the reviewer's
// workspace, shared with `machinechecked review`, and checks and saves each step
// (`review_cli.api`). Each answer is the work as saved: `{workspace, drafts, reports, exposure,
// editable}`. A refused step throws, with the engine's `kind` (`order`, `stale`, `conflict`, …).
async function reviewAnswer(r) {
  const out = await r.json().catch(() => null);
  if (!r.ok) {
    throw Object.assign(new Error(out?.error || r.statusText),
                        { status: r.status, kind: out?.kind || null, conflicts: out?.conflicts || null });
  }
  // An answer whose body cannot be read (cut short, say by a reload) is no answer.
  if (!out || typeof out !== "object") throw new Error("The engine's answer could not be read.");
  return out;
}

export async function reviewWork(reviewer, sameFamily) {
  const q = new URLSearchParams({ reviewer, same_family: sameFamily, ...inWorkspace() });
  return reviewAnswer(await fetch(`api/review?${q}`, { cache: "no-store" }));
}

export async function reviewStep(reviewer, sameFamily, action, body = {}) {
  return reviewAnswer(await fetch("api/review", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, ...inWorkspace(), reviewer, same_family: sameFamily, action }),
  }));
}

// The workspace of the reviewer's that the review work is in, when the page chose one
// (`--workspace` of `machinechecked review`); else the engine's default, their first. A request
// names the one chosen when it is sent.
let reviewIn = null;
export function reviewInWorkspace(id) { reviewIn = id || null; }
const inWorkspace = () => (reviewIn ? { workspace: reviewIn } : {});

// The reverse references of a declaration (`data/uses.json`, written by the zero-configuration
// build): for the module that declares it, the declarations that use it and how. Null when the
// build holds none; `{ ambiguous }` when several modules declare the name and none is given.
export async function loadUsers(index, name, module) {
  if (!index?.uses) return null;
  const data = await getJson(index.uses);
  const entries = data?.by_name?.[name] || [];
  if (!entries.length) return { users: [] };
  const mine = module ? entries.find((e) => e.module === module) : entries.length === 1 ? entries[0] : null;
  if (!mine) return module ? { users: [] } : { ambiguous: entries.map((e) => e.module) };
  return mine;
}

// Where a declaration is used, with each application's arguments and the source of each premise,
// from `machinechecked view`'s local server: the document `compare --query uses` gives. `within`
// (`--in`) is one declaration, or one application by its id, read with its whole context.
export async function askUses(name, module, within = null) {
  const q = `name=${encodeURIComponent(name)}${module ? `&module=${encodeURIComponent(module)}` : ""}${within ? `&in=${encodeURIComponent(within)}` : ""}`;
  const r = await fetch(`api/uses?${q}`, { cache: "no-store" });
  const out = await r.json().catch(() => ({ error: r.statusText }));
  if (!r.ok) throw new Error(out.error || r.statusText);
  return out;
}

// The map of the formalisation (`data/atlas.json`, docs/DATA_MODEL.md), which `index.atlas`
// names; fetched only when the Map view opens.
export function loadAtlas(index) {
  if (!index?.atlas) return Promise.reject(new Error("This site has no map."));
  if (!inside(index.atlas)) return Promise.reject(new Error(`${index.atlas}: outside the audit's directory`));
  return getJson(index.atlas);
}

// The reference map tool's page the atlas names (`reference.page`, `map/index.html` by default),
// to be framed: its address on a served site, or its text in a one-file bundle, which carries the
// page in `window.__PROOFLENS_PAGES__` (`prooflens bundle`).
export function mapPage(doc) {
  const path = doc?.reference?.page || "map/index.html";
  if (!inside(path)) throw new Error(`${path}: outside the audit's directory`);
  const pages = window.__PROOFLENS_PAGES__;
  if (window.__PROOFLENS__) {
    if (!pages || typeof pages[path] !== "string") throw new Error(`${path}: not in this bundle`);
    return { srcdoc: pages[path] };
  }
  return { src: resolve(path) };
}

// A file the atlas names: its Lean text (`text`, null when withheld), or a part of a map stored
// in parts. Fetched only when the map needs it.
export function loadAtlasPart(path) {
  if (!path) return Promise.resolve(null);
  if (!inside(path)) return Promise.reject(new Error(`${path}: outside the audit's directory`));
  return getJson(path);
}
