"""Write a map and its comparison with an earlier release into a site, with the engine's own code,
for the reader's browser tests.

    python3 changes_site.py SITE CHUNK SEED CHANGES_MODULE

A synthetic project at two releases, made from a seed: between them some declarations are
added, some removed, one moves to another module, some have their printed statement changed and
some only their source lines; a synthetic change report names one declaration's change and the
claims it reopens. The engine makes the later atlas document (`atlas.document`, split into
chunks of CHUNK unless CHUNK is 0), each release's kept facts (`atlas_changes.snapshot`) and
their comparison (`atlas_changes.compare`), checks it against its schema, and writes the map,
`data/atlas-changes/0.json` and `index.json`'s `atlas_changes` (the comparison and an earlier
release it cannot be compared with). CHANGES_MODULE is the engine's `atlas_changes.py`, read
from where it is written until it is on main. Nothing of a real project is in it, and nothing is
committed: the tests make it when they run.
"""

import importlib.util
import json
import random
import sys
import tempfile
from pathlib import Path

import jsonschema

import prooflens
from prooflens import atlas
from prooflens.schemas import validate
from prooflens.util import write_json

MODULES = ["Syn.Alpha", "Syn.Beta", "Syn.Gamma", "Syn.Delta"]


def load_changes(path: Path):
    spec = importlib.util.spec_from_file_location("prooflens.atlas_changes", path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules["prooflens.atlas_changes"] = mod
    prooflens.atlas_changes = mod
    spec.loader.exec_module(mod)
    return mod


def project(names: list[tuple[str, str]], rnd: random.Random, root: Path, edit: set[str]):
    """Records of the declarations `names` ((module, short name), named `Syn.<short name>`
    whatever their module), each on its own line of its module's file under `root`, each using up to two earlier ones; `edit` names those whose
    source line is edited."""
    files: dict[str, list[str]] = {}
    recs = []
    for k, (m, short) in enumerate(names):
        lines = files.setdefault(m, [])
        lines.append(f"theorem {short} : True := trivial" + (" -- edited" if short in edit else ""))
        earlier = [f"Syn.{s}" for _, s in names[:k]]
        uses = sorted({earlier[rnd.randrange(k)] for _ in range(min(k, 2))}) if k else []
        recs.append({"name": f"Syn.{short}", "kind": "theorem" if k % 3 else "def", "module": m,
                     "range": {"line": len(lines), "end_line": len(lines)}, "user_facing": True,
                     "statement_uses": uses[:1], "value_uses": uses[1:],
                     "doc": f"Synthetic declaration {short}.", "statement_external": 0,
                     "value_external": 0})
    for m, lines in files.items():
        f = root / (m.replace(".", "/") + ".lean")
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text("\n".join(lines) + "\n")
    return recs


def main() -> None:
    site, chunk, seed, changes_py = Path(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3]), Path(sys.argv[4])
    ac = load_changes(changes_py)
    rnd = random.Random(seed)
    data = site / "data"
    index = json.loads((data / "index.json").read_text(encoding="utf-8"))
    proj = index.get("project") or {}
    claims = [c["id"] for c in index.get("claims") or []]
    earlier, later = "r-earlier-0001", index["release"]
    # The earlier release also has a whole module, `Syn.Epsilon`, that the later one removed.
    old_names = [(MODULES[k % 4], f"d{k}") for k in range(48)] + [("Syn.Epsilon", f"e{k}") for k in range(12)]
    gone = {"d5", "d17", "d30"} | {f"e{k}" for k in range(12)}
    new_names = [(("Syn.Delta" if s == "d9" else m), s) for m, s in old_names if s not in gone]
    new_names += [("Syn.Beta", "d48"), ("Syn.Gamma", "d49")]
    stated = {f"Syn.{s}": f"{s} : True" for _, s in old_names + new_names}
    with tempfile.TemporaryDirectory() as tmp:
        r1, r2 = Path(tmp) / "one", Path(tmp) / "two"
        old = project(old_names, random.Random(seed), r1, set())
        new = project(new_names, random.Random(seed), r2, {"d12", "d26"})
        s1 = {f"Syn.{s}": stated[f"Syn.{s}"] for _, s in old_names}
        s2 = {f"Syn.{s}": stated[f"Syn.{s}"] for _, s in new_names}
        s2["Syn.d4"] = "d4 : 1 = 1"   # its printed statement changed
        doc_of = lambda recs, sts, rel: atlas.document(  # noqa: E731
            recs, release=rel, project={"name": proj.get("name"), "commit": proj.get("commit"),
                                        "dirty": proj.get("dirty"),
                                        "repository": proj.get("repository")},
            tool={"name": "machinechecked", "version": "0"}, statements=sts)
        g1 = atlas.Graph(old)
        d1, _ = doc_of(old, s1, earlier)
        snap1 = ac.snapshot(d1, g1.fold.names, g1.fold.records, s1, r1)
        g2 = atlas.Graph(new)
        doc, text = atlas.document(
            new, release=later, project={"name": proj.get("name"), "commit": proj.get("commit"),
                                         "dirty": proj.get("dirty"),
                                         "repository": proj.get("repository")},
            tool={"name": "machinechecked", "version": "0"}, statements=s2, graph=g2)
        snap2 = ac.snapshot(doc, g2.fold.names, g2.fold.records, s2, r2)
    # The change report of the pair: one declaration's proof changed, which reopens the first
    # claim's review.
    report = {"from": {"release": earlier, "evidence": "e-earlier"},
              "to": {"release": later, "evidence": "e-later"},
              "declarations": [{"name": "Syn.d22", "change": "proof", "claims": claims[:1]}],
              "claims": [{"claim": c, "evidence": [{"name": "Syn.d22", "outcome": "reopened",
                                                    "because": [{"dependency": "lean", "name": "Syn.d22"}]}]}
                         for c in claims[:1]]}
    cmp = ac.compare(snap1, snap2, doc, g2.find, g2.users, report)
    schema = json.loads((changes_py.parent / "data" / "schema" / "atlas-changes.schema.json").read_text())
    jsonschema.validate(cmp, schema)
    if chunk:
        doc, text, parts = atlas.split(doc, text, chunk)
        for path, part in parts.items():
            write_json(site / path, part, indent=None)
    validate(doc, "atlas")
    write_json(data / "atlas.json", doc, indent=None)
    write_json(data / "atlas-text.json", text, indent=None)
    write_json(data / "atlas-changes" / "0.json", cmp, indent=None)
    index["atlas"] = "data/atlas.json"
    index.pop("atlas_unavailable", None)
    index["atlas_changes"] = [
        {"from": earlier, "path": "data/atlas-changes/0.json"},
        {"from": "r-earlier-0000", "unavailable": "The map cannot be compared with release r-earlier-0000: that release was built before releases kept their map."}]
    write_json(data / "index.json", index, indent=None)
    print(json.dumps({"comparison": cmp, "names": doc["declarations"].get("name")}))


if __name__ == "__main__":
    main()
