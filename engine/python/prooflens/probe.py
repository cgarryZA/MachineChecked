"""Run the Lean probe inside a project and collect its records.

The probe body (`data/ProofLensProbe.lean`) is prefixed with `import Lean` and the project's
modules and run with `lake env lean` in the project root, with the project's own toolchain. The
project is not modified and needs no dependency on ProofLens.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import tempfile
import tomllib
from importlib import resources
from pathlib import Path

from .config import Config
from .util import run, sha256_text

FINGERPRINT_VERSION = "pl-fp-v1"


class ProbeError(RuntimeError):
    """A Lean session that failed. `deterministic` is true when Lean finished and reported an
    error in what it was given (a module that does not import or elaborate): the same inputs
    fail the same way. It is false for a failure of resources or of the session itself (out of
    memory, a timeout, a heartbeat budget, a killed process, a session that did not finish),
    which another attempt may not repeat."""

    def __init__(self, message: str, deterministic: bool = False):
        super().__init__(message)
        self.deterministic = deterministic


# What Lean or the system prints when a session runs out of a resource rather than meeting an
# error in its input. A heartbeat budget is a resource: a larger budget or another machine may
# finish where this one did not. So is the disk: a write that fails for lack of space.
RESOURCE_SIGNS = ("out of memory", "bad_alloc", "cannot allocate memory", "heartbeats",
                  "(deterministic) timeout", "stack overflow", "killed", "timed out",
                  "no space left on device", "disk quota exceeded", "resource exhausted")


def failure_is_deterministic(returncode: int, text: str) -> bool:
    """Whether a finished Lean session's failure is an error in its input: Lean exited on its
    own (no signal), printed an `error`, and showed no sign of running out of a resource."""
    if returncode <= 0 or returncode >= 128:      # a signal (128 + n through a shell) or no exit
        return False
    low = text.lower()
    if any(sign in low for sign in RESOURCE_SIGNS):
        return False
    return "error" in low


def requests_from_inventory(inv: dict) -> list[dict]:
    """One request per specification, proof, refutation, witness and definition named by the
    inventory, and one `link` request per declaration a proof step is linked to (`lean`, and its
    different formal route), without duplicates and in a stable order."""
    reqs, seen = [], set()

    def add(r):
        key = (r["kind"], r["name"], r.get("spec"), tuple(r.get("assumes") or ()))
        if key not in seen:
            seen.add(key)
            reqs.append(r)

    for c in inv["claims"]:
        for cl in c.get("clauses", []):
            for d in cl.get("defs", []):
                add({"kind": "decl", "name": d})
            if cl.get("spec"):
                add({"kind": "spec", "name": cl["spec"]})
                if cl.get("accept"):
                    add({"kind": "accept", "name": cl["accept"], "spec": cl["spec"]})
                if cl.get("refute"):
                    add({"kind": "refute", "name": cl["refute"], "spec": cl["spec"]})
                af = accept_from(cl)
                if af:
                    add({"kind": "accept-from", "name": af["theorem"], "spec": cl["spec"],
                         "assumes": af["assumes"]})
            # The theorems attached to a refutation's scope (a covered reading, a class lemma)
            # are checked as proofs of no particular proposition.
            for e in (cl.get("refutation_covers") or []) + (cl.get("class_lemmas") or []):
                if e.get("theorem"):
                    add({"kind": "accept", "name": e["theorem"]})
            for w in [cl.get("witness")] + [r.get("witness") for r in cl.get("regimes", [])]:
                if w:
                    add({"kind": "witness", "name": w})
    from .steps import is_step, lean_names, route_names
    for c in inv["claims"]:
        if is_step(c):
            for n in lean_names(c) + route_names(c):
                add({"kind": "link", "name": n})
    return reqs


def accept_from(cl: dict) -> dict | None:
    """A clause's `accept_from` (a theorem proving its proposition from the propositions it
    assumes), when it names a theorem and at least one assumed proposition."""
    af = cl.get("accept_from")
    if isinstance(af, dict) and af.get("theorem") and af.get("assumes"):
        return {"theorem": af["theorem"], "assumes": list(af["assumes"])}
    return None


def proof_key(kind: str, name: str, spec: str | None, assumes=None) -> str:
    """The key of a proof record in `proofs`: its kind, theorem and proposition, and for an
    `accept-from` record the propositions it assumes."""
    key = f"{kind}:{name}:{spec or ''}"
    return key + ":" + ",".join(assumes or []) if kind == "accept-from" else key


# The request for the names in the project's module docstrings that nothing declares.
MODDOCS = {"kind": "moddocs", "name": ""}


def negations_request(inv: dict) -> dict | None:
    """The request for the theorems of the project whose type is `¬ S` or `S → False`, for the
    propositions S of the clauses that name no refutation; None when every clause with a
    proposition names one. The probe answers it in one pass over the project's theorems."""
    specs = sorted({cl["spec"] for c in inv["claims"] for cl in c.get("clauses", [])
                    if cl.get("spec") and not cl.get("refute")})
    return {"kind": "negations", "name": "", "names": specs} if specs else None


def fingerprint(canon: str) -> str:
    return f"{FINGERPRINT_VERSION}:{sha256_text(canon)}"


def lib_names(root: Path) -> list[str]:
    """The top-level module names of the project's libraries, in the lakefile's order: for each
    `lean_lib`, the first components of its `roots` and `globs` (its name's when it gives
    neither), as Lake defines a library's modules (`layout.libraries`). A library named `Toy`
    with `roots = ["Demo"]` holds the modules `Demo` and `Demo.*`, not `Toy.*`. A package with
    no `lean_lib` in `lakefile.toml` is taken as one library of its own name."""
    from .layout import libraries
    names = [t for _, tops, _ in libraries(root) for t in tops]
    if not names:
        t = root / "lakefile.toml"
        if t.exists():
            cfg = tomllib.loads(t.read_text(encoding="utf-8"))
            if cfg.get("name"):
                names = [str(cfg["name"]).capitalize()]
    return list(dict.fromkeys(names))


def unread_libraries(root: Path) -> list[str]:
    """The libraries whose `roots` or `globs` the lakefile computes rather than lists: their
    modules are looked for under their own name, which may miss some."""
    from .layout import libraries
    return [name for name, _, unread in libraries(root) if unread]


def library_of(module: str, libs: list[str]) -> str:
    """The library a module belongs to: the one whose root is its first component."""
    first = module.split(".")[0]
    return next((l for l in libs if l.split(".")[0] == first), first)


def by_library(modules: list[str], libs: list[str], root: Path | None = None
               ) -> list[tuple[str, list[str]]]:
    """The modules grouped by library, each group in the order given, and labelled by the
    library's name when the lakefile of `root` gives it (a library's several roots are one
    group), else by the module's first component. Each group is probed in its own Lean
    session: two libraries may declare the same name (a statement left as a challenge and its
    solution), and Lean can load both and silently keep one."""
    from .layout import libraries
    named = {t: name for name, tops, _ in (libraries(root) if root is not None else [])
             for t in tops}
    groups: dict[str, list[str]] = {}
    for m in modules:
        top = library_of(m, libs)
        groups.setdefault(named.get(top.split(".")[0], top), []).append(m)
    return sorted(groups.items())


HEARTBEAT = 60  # seconds between progress lines while a Lean session runs


def _run_watched(cmd: list[str], cwd: Path, env: dict, timeout: int, out: Path, log, label: str):
    """Run `cmd` like `util.run`, and while it runs, report every HEARTBEAT seconds how long it
    has run and how much it has written, so a long module load does not look like a hang."""
    import subprocess
    import time
    with tempfile.TemporaryFile("w+") as so, tempfile.TemporaryFile("w+") as se:
        proc = subprocess.Popen(cmd, cwd=cwd, env=env, stdout=so, stderr=se, text=True)
        start = time.monotonic()
        while True:
            try:
                proc.wait(timeout=HEARTBEAT)
                break
            except subprocess.TimeoutExpired:
                elapsed = time.monotonic() - start
                if elapsed > timeout:
                    proc.kill()
                    proc.wait()
                    raise ProbeError(f"the Lean probe ({label}) timed out after {timeout} s")
                size = out.stat().st_size if out.exists() else 0
                log(f"lean: {label}: {int(elapsed // 60)} min, "
                    + (f"{size / 1e6:.1f} MB of records written" if size else
                       "loading the modules"))
        so.seek(0)
        se.seek(0)
        return subprocess.CompletedProcess(cmd, proc.returncode, so.read(), se.read())


def lean_session(root: Path, modules: list[str], query: dict, read, lake: str = "lake",
                 timeout: int = 3600, work: Path | None = None, log=None, label: str = ""):
    """Run the probe in one Lean session importing `modules`, in the project at `root` with its
    own toolchain, and return `read(lines)` of its output, read as it is iterated (the output
    can be gigabytes). The output file is written in `work` when given (rather than a system
    temporary folder, which may be in memory). With `log`, the session announces itself and
    reports its progress while it runs. Raises ProbeError if the session fails."""
    body = resources.files("prooflens").joinpath("data/ProofLensProbe.lean").read_text()
    header = "import Lean\n" + "".join(f"import {m}\n" for m in modules) + "\n"
    if work is not None:
        work.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="prooflens-probe-", dir=work) as tmp:
        tmp = Path(tmp)
        (tmp / "Probe.lean").write_text(header + body)
        (tmp / "query.json").write_text(json.dumps(query))
        env = dict(os.environ, PROOFLENS_QUERY=str(tmp / "query.json"),
                   PROOFLENS_OUT=str(tmp / "out.jsonl"))
        out = tmp / "out.jsonl"
        cmd = [lake, "env", "lean", str(tmp / "Probe.lean")]
        try:
            before = shutil.disk_usage(tmp).free
        except OSError:
            before = None
        if log is None:
            import subprocess
            try:
                r = run(cmd, cwd=root, env=env, timeout=timeout)
            except subprocess.TimeoutExpired:
                raise ProbeError(f"the Lean probe timed out after {timeout} s") from None
        else:
            label = label or ", ".join(modules[:2]) + ("…" if len(modules) > 2 else "")
            log(f"lean: {label}: loading {len(modules)} module(s)")
            r = _run_watched(cmd, root, env, timeout, out, log, label)
        if r.returncode != 0 or not out.exists():
            text = f"{r.stdout[-3000:]}\n{r.stderr[-3000:]}"
            low = _free_space(tmp, before, low_only=True)
            raise ProbeError(f"the Lean probe failed ({r.returncode}):\n{text}"
                             + (f"\n{low}" if low else ""),
                             deterministic=r.returncode != 0 and not low
                             and failure_is_deterministic(r.returncode, text))
        lineno = 0

        def lines(f):
            nonlocal lineno
            for line in f:
                lineno += 1
                if line.strip():
                    yield line
        try:
            why = output_incomplete(out)
            if why is None:
                with out.open(encoding="utf-8") as f:
                    return read(lines(f))
        except (json.JSONDecodeError, UnicodeDecodeError) as e:
            why = f"line {lineno} is not a complete record ({e})"
        raise ProbeError(f"the Lean probe's output is incomplete: {out}, {why}. "
                         + _free_space(tmp, before) + " A full disk is the usual cause, and "
                         "the Lean results of this session are not used. "
                         + _keep_partial(out, work))


# Set to keep a probe output that is incomplete, for inspection, in the build's work directory.
KEEP_ENV = "MACHINECHECKED_KEEP_PROBE"
LOW_SPACE = 256 * 2**20


def _free_space(path: Path, before: int | None, low_only: bool = False) -> str:
    """The free space of the file system holding `path`, now and when the session began; with
    `low_only`, only when it is low (under 256 MB), as the likely cause of a failure."""
    try:
        now = shutil.disk_usage(path).free
    except OSError:
        return ""
    if low_only and now >= LOW_SPACE:
        return ""
    mb = lambda n: f"{n / 2**20:.0f} MB"
    return (f"The file system of the output has {mb(now)} free"
            + (f" ({mb(before)} when the session began)." if before is not None else "."))


def output_incomplete(out: Path) -> str | None:
    """Why the probe's output file is incomplete, naming the line, or None when it ends with
    its `done` record and that record's byte count is the size of everything before it."""
    size = out.stat().st_size
    if not size:
        return "it is empty"
    with out.open("rb") as f:
        f.seek(max(0, size - 65536))
        tail = f.read()

    def last_line() -> int:
        with out.open("rb") as f:
            return sum(chunk.count(b"\n") for chunk in iter(lambda: f.read(1 << 20), b"")) \
                + (0 if tail.endswith(b"\n") else 1)
    if not tail.endswith(b"\n"):
        return f"line {last_line()} is cut off"
    last = tail[:-1].rsplit(b"\n", 1)[-1]
    try:
        rec = json.loads(last)
    except ValueError:
        return f"line {last_line()} is not a complete record"
    if not isinstance(rec, dict) or rec.get("record") != "done":
        return f"it ends at line {last_line()}, before its `done` record"
    if rec.get("bytes") is not None and rec["bytes"] != size - len(last) - 1:
        return (f"its `done` record (line {last_line()}) counts {rec['bytes']} bytes before "
                f"it, and the file has {size - len(last) - 1}")
    return None


def _keep_partial(out: Path, work: Path | None) -> str:
    """Move an incomplete output out of the session's temporary folder when `KEEP_ENV` is set,
    and say where it is (or how to keep it)."""
    if not os.environ.get(KEEP_ENV):
        return f"Set {KEEP_ENV}=1 to keep the partial output for inspection."
    dest = Path(tempfile.mkstemp(prefix="probe-output-", suffix=".jsonl",
                                 dir=work or out.parent.parent)[1])
    try:
        shutil.move(str(out), dest)
    except OSError as e:
        return f"The partial output could not be kept ({e})."
    return f"The partial output is kept at {dest}."


def dependency_roots(root: Path) -> list[str]:
    """The library roots of the packages the project at `root` requires directly, other than
    Mathlib, each as `Root=package` (the `dependencies` request): from its `lake-manifest.json`
    (a package not `inherited`), each package's libraries read from its own lakefile where its
    sources are (`.lake/packages/<name>`, or a local package's `dir`). None when there is no
    manifest."""
    try:
        packages = json.loads((Path(root) / "lake-manifest.json").read_text(
            encoding="utf-8")).get("packages") or []
    except (OSError, ValueError, AttributeError):
        return []
    own = set(lib_names(Path(root)))
    out = []
    for p in packages if isinstance(packages, list) else []:
        if not isinstance(p, dict) or p.get("inherited") or not isinstance(p.get("name"), str):
            continue
        if p["name"].lower() == "mathlib":
            continue
        where = (Path(root) / p["dir"] if p.get("type") == "path" and isinstance(p.get("dir"), str)
                 else Path(root) / ".lake" / "packages" / p["name"])
        if isinstance(p.get("subDir"), str) and p["subDir"]:
            where = where / p["subDir"]
        for top in lib_names(where) if where.is_dir() else []:
            if top not in own and f"{top}={p['name']}" not in out:
                out.append(f"{top}={p['name']}")
    return out


def dependencies_request(root: Path) -> dict | None:
    """The `dependencies` request for the project at `root`, or None when it requires no
    package other than Mathlib."""
    roots = dependency_roots(root)
    return {"kind": "dependencies", "name": "", "roots": roots} if roots else None


def probe_query(cfg: Config, requests: list[dict]) -> dict:
    """What the probe is told: the configuration's scope roots, layer prefixes and allowed
    axioms, and the requests. Its records depend on these settings as on the Lean, so stored
    records are reused only under the same ones (`pipeline.probe_settings_digest`)."""
    return {"scope_roots": cfg.scope_roots, "spec_prefix": cfg.spec_prefix,
            "accept_prefix": cfg.accept_prefix,
            "spec_prefixes": cfg.spec_prefixes or [cfg.spec_prefix],
            "accept_prefixes": cfg.accept_prefixes or [cfg.accept_prefix],
            "allowed_axioms": cfg.allowed_axioms, "requests": requests}


def run_probe(cfg: Config, requests: list[dict], lake: str = "lake",
              timeout: int = 3600, build: bool = True) -> dict:
    """Build the project's modules (unless `build` is false), run the probe on them, one Lean
    session per library, and return its records grouped by kind, with every canonical
    serialisation replaced by its SHA-256 fingerprint. When the modules are in one library this
    is a single session importing them in the order configured."""
    if build:
        r = run([lake, "build", *cfg.modules], cwd=cfg.lean_root, timeout=timeout)
        if r.returncode != 0:
            raise ProbeError(f"lake build failed:\n{r.stdout[-4000:]}\n{r.stderr[-4000:]}")
    query = probe_query(cfg, requests)
    groups = by_library(cfg.modules, lib_names(cfg.lean_root), cfg.lean_root)
    work = cfg.out_dir / "build"
    if len(groups) == 1:
        return attach_sources(cfg.lean_root, lean_session(cfg.lean_root, cfg.modules, query,
                                                          parse_records, lake, timeout, work))
    parts = []
    for lib, mods in groups:
        try:
            parts.append((lib, lean_session(cfg.lean_root, mods, query, parse_records, lake,
                                            timeout, work)))
        except ProbeError as e:
            raise ProbeError(f"library {lib} ({', '.join(mods)}): {e}") from None
        # A session loads only its own library: a docstring name that begins with the root of
        # another library's modules may be declared there, so it is not reported.
        others = {m.split(".")[0] for l, ms in groups if l != lib for m in ms}
        parts[-1][1]["moddocs"] = [d for d in parts[-1][1]["moddocs"]
                                   if d["name"].split(".")[0] not in others]
    return attach_sources(cfg.lean_root, merge_records(parts))


def lean_source(lean_root: Path, decl: dict) -> dict | None:
    """The authored source of a declaration of the project: the lines of its module's file that
    its declaration range covers (docstring included), with the file, the lines and the SHA-256
    of the text, read from the checkout the probe ran on. None for a declaration of a dependency
    or one without a range (a generated declaration)."""
    module, rng = decl.get("module"), decl.get("range")
    if not module or not rng or not re.fullmatch(r"[\w.']+", module):
        return None
    from .layout import module_file
    rel = module_file(lean_root, module)
    path = lean_root / rel
    if not path.is_file():
        return None
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    first, last = rng["line"], rng.get("end_line") or rng["line"]
    if not 1 <= first <= last <= len(lines):
        return None
    text = "\n".join(lines[first - 1:last])
    return {"file": rel, "line": first, "end_line": last, "text": text,
            "sha256": sha256_text(text)}


def attach_sources(lean_root: Path, res: dict) -> dict:
    """Every declaration record of `res` with its authored source (`lean_source`)."""
    for d in res.get("decls", {}).values():
        d["lean_source"] = lean_source(lean_root, d)
    return res


def _module(rec: dict) -> str | None:
    return rec.get("module") or (rec.get("decl") or {}).get("module")


def _pick(found: list[tuple[str, dict]], missing: dict) -> dict:
    """One request's record from several sessions: the one that found it; if sessions found
    different declarations under the name, the name is ambiguous (an error, never a choice)."""
    if not found:
        return missing
    distinct = {(_module(r), r.get("fingerprint") or r.get("legacy_hash")) for _, r in found}
    if len(distinct) == 1:
        return found[0][1]
    rec = dict(found[0][1])
    mods = ", ".join(sorted(f"{lib}: {_module(r)}" for lib, r in found))
    rec["errors"] = list(rec.get("errors", [])) + [f"ambiguous: declared in {mods}"]
    return rec


def merge_records(parts: list[tuple[str, dict]]) -> dict:
    """The records of several sessions (one per library) as one result."""
    res = {"env": parts[0][1]["env"], "layering": [], "specs": {}, "proofs": {}, "decls": {},
           "defs": {}, "moddocs": [], "complete": all(r["complete"] for _, r in parts)}
    if any("links" in r for _, r in parts):
        res["links"] = {}
    negs = [r["negations"] for _, r in parts if "negations" in r]
    if negs:
        # Each session searches its own library's theorems; one found by two is listed once.
        found = {json.dumps(f, sort_keys=True): f for n in negs for f in n["found"]}
        res["negations"] = {"found": list(found.values()),
                            "errors": [e for n in negs for e in n["errors"]],
                            "searched": sum(n.get("searched") or 0 for n in negs)}
    named = [r["names"] for _, r in parts if "names" in r]
    if named:
        # A name resolved in any library's session is resolved.
        res["names"] = {"checked": named[0]["checked"], "unresolved": [
            n for n in named[0]["unresolved"] if all(n in x["unresolved"] for x in named)]}
    seen = set()
    for _, r in parts:
        for d in r.get("moddocs", []):
            if d not in res["moddocs"]:
                res["moddocs"].append(d)
        for v in r["layering"]:
            key = json.dumps(v, sort_keys=True)
            if key not in seen:
                seen.add(key)
                res["layering"].append(v)
        for name, d in r["decls"].items():
            res["decls"].setdefault(name, d)
    for key in ("specs", "proofs", "defs") + (("links",) if "links" in res else ()):
        for k in dict.fromkeys(k for _, r in parts for k in r.get(key, {})):
            recs = [(lib, r[key][k]) for lib, r in parts if k in r.get(key, {})]
            found = [(lib, x) for lib, x in recs if "missing" not in x.get("errors", [])]
            res[key][k] = _pick(found, recs[0][1])
    return res


def _strip_decl(rec: dict) -> dict:
    rec = dict(rec)
    rec["fingerprint"] = fingerprint(rec.pop("canon"))
    rec.pop("record", None)
    return rec


def _hash_occurrences(ops) -> None:
    """Each recorded application's canonical serialisation in its scope, replaced by its
    SHA-256 (`term`)."""
    if not isinstance(ops, dict):
        return
    for o in ops.get("occurrences") or []:
        canon = o.pop("canon", None)
        if canon:
            o["term"] = sha256_text(canon)


def parse_records(lines) -> dict:
    dep_uses: dict[str, list[str]] = {}
    res = {"env": None, "layering": [], "specs": {}, "proofs": {}, "decls": {}, "defs": {},
           "moddocs": [], "complete": False}
    for line in lines:
        if not line.strip():
            continue
        rec = json.loads(line)
        kind = rec.get("record")
        if kind == "env":
            res["env"] = {"lean": rec["lean"], "githash": rec["githash"]}
        elif kind == "layering":
            res["layering"] = rec["violations"]
        elif kind == "decl":
            res["decls"][rec["name"]] = _strip_decl(rec)
        elif kind == "defclosure":
            res["defs"][rec["name"]] = {"closure": rec.get("closure", []),
                                        "errors": rec.get("errors", [])}
        elif kind == "spec":
            rec = dict(rec)
            rec.pop("record")
            _hash_occurrences(rec.get("order_ops"))
            if "decl" in rec:
                d = _strip_decl(rec.pop("decl"))
                res["decls"][d["name"]] = d
                rec["legacy_hash"] = d["legacy_hash"]
                rec["fingerprint"] = d["fingerprint"]
            res["specs"][rec["name"]] = rec
        elif kind == "link":
            # A declaration a proof step is linked to: its statement and proof checks, as the
            # zero-configuration view records them.
            rec = dict(rec)
            rec.pop("record")
            if isinstance(rec.get("decl"), dict):
                d = _strip_decl(rec["decl"])
                rec["decl"] = d
                res["decls"].setdefault(d["name"], d)
            res.setdefault("links", {})[rec["name"]] = rec
        elif kind in ("accept", "refute", "witness", "accept-from"):
            rec = dict(rec)
            rec["kind"] = rec.pop("record")
            res["proofs"][proof_key(rec["kind"], rec["name"], rec.get("spec"),
                                    rec.get("assumes"))] = rec
        elif kind == "moddoc":
            res["moddocs"].append({k: rec[k] for k in ("module", "line", "name", "heading",
                                                       "item_lead", "kind", "full", "scopes")
                                   if k in rec})
        elif kind == "names":
            # Names cited in review text: those checked, and those nothing resolves.
            res["names"] = {"checked": rec.get("checked", []),
                            "unresolved": rec.get("unresolved", [])}
        elif kind == "negation":
            # A theorem whose type denies the proposition of a clause without a refutation.
            res.setdefault("negations", {"found": [], "errors": []})["found"].append(
                {k: rec[k] for k in ("name", "spec", "form", "module", "range") if k in rec})
        elif kind == "negations":
            neg = res.setdefault("negations", {"found": [], "errors": []})
            neg["searched"] = rec.get("searched")
            neg["errors"] = rec.get("errors", [])
        elif kind == "dependency-uses":
            dep_uses[rec["name"]] = list(rec.get("uses") or [])
        elif kind == "dependency-decl":
            # A constant of another dependency a project declaration uses: what it says.
            d = {k: v for k, v in rec.items() if k != "record"}
            res.setdefault("dependency_decls", {})[d["name"]] = d
        elif kind == "dependencies":
            if rec.get("errors"):
                res["dependencies_error"] = str(rec["errors"][0])
        elif kind == "done":
            res["complete"] = True
    if not res["complete"]:
        raise ProbeError("probe output ends before its `done` record")
    # What each project declaration uses of the project's other dependencies (`dependencies`).
    for name, uses in dep_uses.items():
        if name in res["decls"]:
            res["decls"][name]["dependency_uses"] = uses
    return res
