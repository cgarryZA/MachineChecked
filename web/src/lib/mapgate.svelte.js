// Whether the Map view may open: not during an independent review whose queue is not done.
//
// The map shows every declaration's Lean statement, which an independent review sees only after
// its verdict (#758, #819). So while this browser holds an independent review session (a reviewer
// is set on the review page) and any unit of its queue has no recorded verdict, the map is not
// offered, and nothing of it is fetched: not its page, its data or its table. A unit has a
// recorded verdict when its report is saved for the unit's current Lean (as the review page
// counts it), its draft is past the verdict, or the queue marks it reviewed. Once the queue is
// done the map opens.

import { loadQueue, canEdit, reviewWork, reviewInWorkspace } from "./data.js";
import { loadWork, reviewerId } from "./review.js";
import { chosenWorkspace } from "./workfile.js";

// `known`: decided; `closed`: the map is not offered; `left`: units with no recorded verdict.
export const mapGate = $state({ known: false, closed: false, left: 0, error: null });

const fp = (x) => x.fingerprint || JSON.stringify(x.fingerprints || {});

export async function checkMapGate(index) {
  const decide = (closed, left = 0, error = null) => Object.assign(mapGate, { known: true, closed, left, error });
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
      if (work.workspace?.mode === "informed") return decide(false);
    }
    const queue = await loadQueue(index);
    const reports = work.reports || [], drafts = work.drafts || {};
    const left = (queue.units || []).filter((u) => u.state !== "reviewed" && drafts[u.id]?.stage !== "author"
      && !reports.some((r) => r.unit?.id === u.id && fp(r.pins || {}) === fp(u))).length;
    return decide(left > 0, left);
  } catch (e) {
    // When the review work cannot be read, the map stays closed: it could show what the review
    // must not.
    return decide(true, 0, String(e?.message || e));
  }
}
