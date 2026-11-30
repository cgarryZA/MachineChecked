"""The map of the formalisation within the publication policy (#822). With `lean = true` an
export carries the map whole, with the claims it publishes, and lists it in `audit.json`. With
`lean = false` it carries no map at all, neither the reference tool's page and data (`map/`) nor
the atlas document: a declaration's name is Lean text. Seeded: a lemma that
no claim names, with a docstring and a statement found nowhere else, which only the map prints.
An export that wrote any Lean text of the map would fail here."""

import json

from conftest import build, edit, needs_lean, needs_tex
from prooflens import config as cfgmod
from prooflens.export import NO_LEAN_MAP, export
from prooflens.schemas import validate

SEEDED = """
/-- Only the map shows this docstring. -/
theorem only_on_the_map : (424242 : Nat) = 424242 := rfl

end Toy"""
NAME, DOC, STATEMENT = "only_on_the_map", "Only the map shows this docstring", "424242 = 424242"


def published(out):
    """Every file of the export, as text."""
    return {f.relative_to(out).as_posix(): f.read_text(encoding="utf-8", errors="replace")
            for f in out.rglob("*") if f.is_file() and f.suffix in (".json", ".html", ".js")}


@needs_lean
@needs_tex
def test_the_map_is_published_with_the_lean_and_not_without_it(toy_mapped, tmp_path):
    toy = toy_mapped
    edit(toy / "lean" / "Toy" / "Defs.lean", "end Toy", SEEDED)
    index, body, cfg = build(toy)
    site = cfg.out_dir / "site" / "data"
    atlas = json.loads((site / "atlas.json").read_text(encoding="utf-8"))
    i = atlas["declarations"]["name"].index(f"Toy.{NAME}")
    text = json.loads((site / "atlas-text.json").read_text(encoding="utf-8"))
    assert text["doc"][i].startswith(DOC) and STATEMENT in text["statement"][i]

    # lean = true: the map, whole, listed in the descriptor.
    out = tmp_path / "public"
    export(cfgmod.load(toy / "machinechecked.toml"), out)
    pidx = json.loads((out / "data" / "index.json").read_text(encoding="utf-8"))
    assert pidx["atlas"] == "data/atlas.json" and "atlas_unavailable" not in pidx
    published_atlas = json.loads((out / "data" / "atlas.json").read_text(encoding="utf-8"))
    assert published_atlas["declarations"] == atlas["declarations"]
    assert {c["id"] for c in published_atlas["claims"]} <= {c["id"] for c in pidx["claims"]}
    desc = json.loads((out / "audit.json").read_text(encoding="utf-8"))
    validate(desc, "audit")
    assert desc["map"] == {"data": "data/atlas.json", "text": "data/atlas-text.json",
                           "release": pidx["release"], "layout": atlas["layout"]["version"],
                           "declarations": atlas["counts"]["declarations"],
                           "dependencies": atlas["counts"]["dependencies"],
                           "page": "map/index.html", "page_data": "map/atlas-data.json"}
    # The reference tool's page and data, as the build wrote them.
    for rel in ("map/index.html", "map/atlas-data.json"):
        assert (out / rel).read_bytes() == (site.parent / rel).read_bytes()
    files = published(out)
    assert any(NAME in t for t in files.values())

    # lean = false: no map, and nothing of the seeded lemma anywhere in the export.
    edit(toy / "machinechecked.toml", "lean = true", "lean = false")
    closed = tmp_path / "closed"
    export(cfgmod.load(toy / "machinechecked.toml"), closed)
    assert not (closed / "data" / "atlas.json").exists()
    assert not (closed / "data" / "atlas-text.json").exists()
    assert not (closed / "map").exists()
    pidx = json.loads((closed / "data" / "index.json").read_text(encoding="utf-8"))
    assert "atlas" not in pidx and pidx["atlas_unavailable"] == NO_LEAN_MAP
    desc = json.loads((closed / "audit.json").read_text(encoding="utf-8"))
    validate(desc, "audit")
    assert "map" not in desc
    leaks = [(f, s) for f, t in published(closed).items() for s in (NAME, DOC, STATEMENT)
             if s in t]
    assert leaks == []


@needs_lean
@needs_tex
def test_a_map_in_parts_is_published_whole_and_not_without_the_lean(toy_mapped, tmp_path,
                                                                    monkeypatch):
    """The same with the map stored in parts (the threshold lowered to the toy's size): an
    export with the Lean carries every part as the build wrote it; without, none of them."""
    from prooflens import atlas as atlas_mod
    monkeypatch.setattr(atlas_mod, "SPLIT_FROM", 2)
    monkeypatch.setattr(atlas_mod, "CHUNK", 8)
    toy = toy_mapped
    edit(toy / "lean" / "Toy" / "Defs.lean", "end Toy", SEEDED)
    index, body, cfg = build(toy)
    site = cfg.out_dir / "site"
    first = json.loads((site / "data" / "atlas.json").read_text(encoding="utf-8"))
    assert first["form"] == "split"
    parts = sorted(p.relative_to(site).as_posix()
                   for p in (site / "data" / "atlas").rglob("*.json"))
    assert len(parts) > 4
    out = tmp_path / "public"
    export(cfgmod.load(toy / "machinechecked.toml"), out)
    assert json.loads((out / "data" / "index.json").read_text())["atlas"] == "data/atlas.json"
    for p in parts:
        assert json.loads((out / p).read_text()) == json.loads((site / p).read_text()), p
    edit(toy / "machinechecked.toml", "lean = true", "lean = false")
    closed = tmp_path / "closed"
    export(cfgmod.load(toy / "machinechecked.toml"), closed)
    assert not (closed / "data" / "atlas").exists()
    leaks = [(f, s) for f, t in published(closed).items() for s in (NAME, DOC, STATEMENT)
             if s in t]
    assert leaks == []
