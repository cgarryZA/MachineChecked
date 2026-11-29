"""A claim's data file stays at a size that grows with what its statements print (#880): a claim
whose clauses are large is written with its repeated strings and subterms once
(`shared_terms.share`), and every reader of claim files gets the clauses back exactly
(`shared_terms.expand`, `compare.Site`, `targets.Snapshot`, the published loader, the reader's
`expandClaim`). A smaller claim is written as before. `export` refuses an audit with a file a
site's loader would refuse for its size, naming it. The claims are synthetic
(`claim_size_example.py`); nothing here builds Lean."""

import json
from pathlib import Path

import pytest

from claim_size_example import claim
from prooflens import compare as cmp
from prooflens import export as ex
from prooflens import published as pub
from prooflens import shared_terms as st
from prooflens import targets
from prooflens.util import write_json

FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "shared-terms"


def written(obj) -> int:
    """The bytes `write_json` writes for `obj` as a claim file."""
    return len(json.dumps(obj, ensure_ascii=False, sort_keys=True).encode()) + 1


def same(a, b) -> bool:
    return json.dumps(a, sort_keys=True, ensure_ascii=False) == \
        json.dumps(b, sort_keys=True, ensure_ascii=False)


def test_a_claim_of_long_statements_is_written_at_a_bounded_size():
    sizes = {}
    for n in (20, 60):
        c = claim(clauses=3, binders=n)
        printed = sum(len(cl["statement"]["exact"]["text"]) for cl in c["clauses"])
        enc = st.share(c)
        assert "shared" in enc and enc["shared"]["schema"] == st.SCHEMA
        # No clause is readable without the table: a reader that does not know it refuses.
        assert all(set(x) == {"@t"} for x in enc["clauses"])
        assert same(st.expand(json.loads(json.dumps(enc))), c)
        sizes[n] = (written(c), written(enc), printed)
    plain60, enc60, printed60 = sizes[60]
    # Written as before, the file grows faster than the statements print; shared, with them.
    assert plain60 > 4 * sizes[20][0]
    assert enc60 < 3.3 * sizes[20][1]
    assert enc60 < 70 * printed60 and enc60 < 1_000_000 < plain60
    assert enc60 * 6 < plain60


def test_the_threshold_both_sides():
    c = claim(clauses=3, binders=20)
    size = len(json.dumps(c["clauses"], ensure_ascii=False, separators=(",", ":")))
    assert st.share(c, above=size) is c
    assert "shared" in st.share(c, above=size - 1)
    # A claim below the default threshold is written exactly as before.
    small = claim(clauses=2, binders=8)
    assert len(json.dumps(small["clauses"], separators=(",", ":"))) < st.ABOVE
    assert st.share(small) is small and st.expand(small) is small


def test_data_that_looks_like_the_table_is_not_shared():
    c = claim(clauses=3, binders=20)
    c["clauses"][0]["statement"]["readable"]["rows"][0] = {"@s": 1}
    assert st.share(c, above=0) is c


def test_an_unknown_table_is_refused_plainly():
    enc = st.share(claim(clauses=3, binders=20), above=0)
    with pytest.raises(st.SharedTermsError, match="newer MachineChecked"):
        st.expand({**enc, "shared": {**enc["shared"], "schema": "machinechecked/shared-terms@2"}})
    broken = json.loads(json.dumps(enc))
    broken["shared"]["terms"] = []
    with pytest.raises(st.SharedTermsError, match="malformed"):
        st.expand(broken)


def test_every_reader_of_claim_files_expands_them(tmp_path):
    c = claim(clauses=3, binders=60)
    data = tmp_path / "data"
    write_json(data / "claims" / "big.json", st.share(c), indent=None)
    (data / "decls").mkdir()
    write_json(data / "index.json", {"schema": "prooflens/manifest@1", "release": "r-syn",
                                     "claims": [{"id": c["id"], "paper": "S",
                                                 "file": "big.json"}]}, indent=None)
    on_disk = json.loads((data / "claims" / "big.json").read_text(encoding="utf-8"))
    assert "shared" in on_disk
    assert same(cmp.Site(data).chunk(c["id"]), c)
    assert same(targets.Snapshot(data).chunk(c["id"]), c)


def test_the_readers_fixture():
    """The fixture web/tests/shared.test.mjs expands in the reader: written by `share` from the
    synthetic claim, and expanded back to it."""
    c = claim(clauses=2, binders=1)
    enc = st.share(c, above=0)
    assert same(json.loads((FIXTURE / "encoded.json").read_text(encoding="utf-8")), enc)
    assert same(json.loads((FIXTURE / "plain.json").read_text(encoding="utf-8")), c)


def test_export_names_a_file_a_site_would_refuse(tmp_path):
    out = tmp_path / "audit"
    (out / "data" / "claims").mkdir(parents=True)
    (out / "audit.json").write_text("{}")
    (out / "data" / "index.json").write_text("{}")
    (out / "data" / "claims" / "ok.json").write_bytes(b" " * 1000)
    (out / "data" / "claims" / "big.json").write_bytes(b" " * (pub.FILE_LIMIT + 1))
    # The map is not read by the loader: its size is the map's own concern.
    (out / "data" / "atlas.json").write_bytes(b" " * (pub.FILE_LIMIT + 1))
    assert ex.too_large(out, "data/index.json") == [
        f"data/claims/big.json: 10.0 MB ({pub.FILE_LIMIT + 1} bytes), over the limit of 10.0 MB"]
    assert pub.limit_of("audit.json") == pub.DESCRIPTOR_LIMIT
    assert pub.limit_of("data/index.json") == pub.INDEX_LIMIT
    assert pub.limit_of("data/work/x.json") == pub.WORK_LIMIT
    assert pub.limit_of("data/atlas.json") is None
