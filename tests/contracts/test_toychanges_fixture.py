"""The reader's check that the map's marks are those of `machinechecked changes --json` reads a
committed copy of the toy example's second release, with the map's comparison with the first and
the change report of the pair (`web/tests/fixtures/toychanges`, made by `make_toychanges.py`). It
is what the current engine writes, apart from what names the build: a change to the toy example,
or to what the engine writes for it, fails here until the copy is made again."""

import importlib.util
import json

from conftest import ROOT, needs_lean, needs_tex


def make_toychanges():
    spec = importlib.util.spec_from_file_location(
        "make_toychanges", ROOT / "web" / "tests" / "fixtures" / "make_toychanges.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@needs_lean
@needs_tex
def test_the_readers_copy_of_the_toy_comparison_is_current(tmp_path):
    make = make_toychanges()
    work = make.copy_example(tmp_path / "toy")
    made = tmp_path / "toychanges"
    make.write_data(work, made)
    assert make.differences(made, make.OUT) == [], \
        "run `python3 web/tests/fixtures/make_toychanges.py` and commit web/tests/fixtures/toychanges"


def test_the_comparison_ignores_the_releases_it_lists(tmp_path):
    make = make_toychanges()
    a, b = tmp_path / "a", tmp_path / "b"
    for d, release in ((a, "r-1"), (b, "r-2")):
        (d / "data").mkdir(parents=True)
        (d / "data" / "index.json").write_text(json.dumps(
            {"release": release, "atlas_changes": [{"from": release + "-before", "path": "data/atlas-changes/0.json"}]}))
    assert make.differences(a, b) == []
    (b / "data" / "index.json").write_text(json.dumps(
        {"release": "r-2", "atlas_changes": [{"from": "r-0", "path": "data/atlas-changes/1.json"}]}))
    assert make.differences(a, b) == [
        "data/index.json: differs (atlas_changes[0].path: \"data/atlas-changes/0.json\" here, \"data/atlas-changes/1.json\" committed)"]
