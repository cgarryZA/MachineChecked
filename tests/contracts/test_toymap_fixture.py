"""The reader's checks of the Map tab read a committed copy of what `build` writes of the map for a
copy of the toy example that imports Lean and a synthetic neighbour (`web/tests/fixtures/toymap`,
made by `make_toymap.py`), and the reason the toy as it ships has none. It is what the current
engine and the pinned reference write, apart from what names the build: a change to the toy
example, the pin, or what the engine writes for it fails here until the copy is made again."""

import importlib.util
import json

from conftest import ROOT, needs_lean, needs_tex


def make_toymap():
    spec = importlib.util.spec_from_file_location(
        "make_toymap", ROOT / "web" / "tests" / "fixtures" / "make_toymap.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@needs_lean
@needs_tex
def test_the_readers_copy_of_the_toy_map_is_current(tmp_path):
    make = make_toymap()
    (tmp_path / "work").mkdir()
    made = tmp_path / "made"
    make.make(tmp_path / "work", made)
    assert make.differences(made, make.OUT) == [], \
        "run `python3 web/tests/fixtures/make_toymap.py` and commit web/tests/fixtures/toymap"


def test_the_comparison_ignores_only_what_names_the_build(tmp_path):
    make = make_toymap()
    a, b = tmp_path / "a", tmp_path / "b"
    for d, release in ((a, "r-1"), (b, "r-2")):
        (d / "map").mkdir(parents=True)
        (d / "atlas.json").write_text(json.dumps({"release": release, "tool": {"version": release},
                                                  "project": {"commit": release, "dirty": False},
                                                  "declarations": {"x": [1.0]}}))
        inline = json.dumps({"project": {"commit": release}, "x": [1.0]})
        (d / "map" / "index.html").write_text(f"<p>\nconst INLINE = {inline};\n</p>\n")
    assert make.differences(a, b) == []
    (b / "atlas.json").write_text((b / "atlas.json").read_text().replace("[1.0]", "[2.0]"))
    assert make.differences(a, b) == ["atlas.json: differs (declarations.x[0]: 1.0 here, 2.0 committed)"]
    page = b / "map" / "index.html"
    page.write_text(page.read_text().replace('"x": [1.0]', '"x": [3.0]'))
    assert make.differences(a, b)[1] == "map/index.html: differs (x[0]: 1.0 here, 3.0 committed)"
    page.write_text(page.read_text().replace("<p>", "<div>"))
    assert "map/index.html: the page differs" in make.differences(a, b)
