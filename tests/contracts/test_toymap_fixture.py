"""The reader's checks of the map on the engine's own document read a committed copy of the site
data `build` writes for the toy example (`web/tests/fixtures/toymap/data`, made by
`make_toymap.py`). It is the data the current engine writes, apart from what names the build: a
change to the toy example, or to what the engine writes for it, fails here until the copy is made
again."""

import importlib.util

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
    work = make.copy_example(tmp_path / "toy")
    made = tmp_path / "data"
    make.write_data(work, made)
    assert make.differences(made, make.OUT) == [], \
        "run `python3 web/tests/fixtures/make_toymap.py` and commit web/tests/fixtures/toymap"


def test_the_comparison_ignores_only_what_names_the_build(tmp_path):
    import json
    make = make_toymap()
    a, b = tmp_path / "a", tmp_path / "b"
    for d, release, x in ((a, "r-1", 1.0), (b, "r-2", 1.0)):
        d.mkdir()
        (d / "atlas.json").write_text(json.dumps({"release": release, "tool": {"version": release},
                                                  "project": {"commit": release, "dirty": False},
                                                  "declarations": {"x": [x]}}))
    assert make.differences(a, b) == []
    (b / "atlas.json").write_text((b / "atlas.json").read_text().replace("[1.0]", "[2.0]"))
    assert make.differences(a, b) == ["atlas.json: differs (declarations.x[0]: 1.0 here, 2.0 committed)"]
