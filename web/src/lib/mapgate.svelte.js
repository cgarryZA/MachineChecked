// Whether the Map view may open: not during an independent review whose queue is not done.
//
// The map shows every declaration's statement and the claims that name it, with their statuses
// and roles (a refutation, a witness): the outcome an independent review withholds until its
// verdict (#758). So while this browser holds an independent review session (a reviewer is set on
// the review page) and any unit of its queue has no recorded verdict, the map is not offered,
// and neither of its files is fetched. A unit has a recorded verdict when its report is saved
// for the unit's current Lean (as the review page counts it), its draft is past the verdict, or
// the queue marks it reviewed. Once the queue is done the map opens, and opening a declaration's
// card records that the reviewer saw the Lean of the claims that name it (`how: "map"`), as the
// review page records what was seen elsewhere.

import { loadQueue, canEdit, reviewWork, reviewStep, reviewInWorkspace } from "./data.js";
import { loadWork, saveWork, recordExposure, now, reviewerId } from "./review.js";
import { chosenWorkspace } from "./workfile.js";

export const MAP_EXPOSURE = "map";

// `known`: decided; `closed`: the map is not offered; `left`: units with no recorded verdict;
// `session`: the review session exposure is recorded in, or null.
export const mapGate = $state({ known: false, closed: false, left: 0, session: null, error: null });

const fp = (x) => x.fingerprint || JSON.stringify(x.fingerprints || {});

export async function checkMapGate(index) {
  const decide = (closed, left = 0, session = null, error = null) => Object.assign(mapGate, { known: true, closed, left, session, error });
  if (!index?.atlas || !index.review_queue) return decide(false);
  const project = index.project?.name || "project";
  const local = loadWork(project);
  if (!local.reviewer) return decide(false);
  const reviewer = [local.reviewer.id || reviewerId(local.reviewer), local.reviewer.kind === "model" ? local.reviewer.sameFamily || "unknown" : "no"];
  const served = canEdit(index);
  let work = local;
  try {
    if (served) {
      reviewInWorkspace(chosenWorkspace(project));
      work = await reviewWork(...reviewer);
      // An informed session sees the Lean by design; the map is open to it.
      if (work.workspace?.mode === "informed") return decide(false, 0, { served, project, reviewer });
    }
    const queue = await loadQueue(index);
    const reports = work.reports || [], drafts = work.drafts || {};
    const left = (queue.units || []).filter((u) => u.state !== "reviewed" && drafts[u.id]?.stage !== "author"
      && !reports.some((r) => r.unit?.id === u.id && fp(r.pins || {}) === fp(u))).length;
    return decide(left > 0, left, { served, project, reviewer });
  } catch (e) {
    // When the review work cannot be read, the map stays closed: it could show what the review
    // must not.
    return decide(true, 0, null, String(e?.message || e));
  }
}

// Records that the reviewer saw the Lean of `claims` through the map, in the session's work.
export async function recordMapExposure(claims) {
  const s = mapGate.session;
  if (!s || !claims.length) return;
  if (s.served) {
    await reviewStep(...s.reviewer, "expose", { claims, what: ["Lean"], how: MAP_EXPOSURE }).catch(() => {});
    return;
  }
  const work = loadWork(s.project);
  if (recordExposure(work, claims, now(), ["Lean"], MAP_EXPOSURE)) saveWork(s.project, work);
}
