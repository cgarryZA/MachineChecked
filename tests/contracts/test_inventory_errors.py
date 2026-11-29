"""An inventory that violates its schema is refused in one line naming the entry and the key,
with the usual status of a command that could not run, and never a traceback (#799)."""

import json

import pytest

from prooflens import cli
from prooflens.schemas import SchemaViolation, check


def run(toy, capsys, *args):
    capsys.readouterr()
    with pytest.raises(SystemExit) as e:
        cli.main([*args, "-c", str(toy / "machinechecked.toml")])
    out = capsys.readouterr()
    return e.value.code, out.out + out.err


def mutate(toy, change):
    p = toy / "claims.json"
    inv = json.loads(p.read_text())
    change(inv["claims"][0])
    p.write_text(json.dumps(inv, indent=1))
    return inv["claims"][0]["id"]


@pytest.mark.parametrize("command", ["check", "build"])
def test_an_entry_without_its_clauses_is_named_with_the_key(toy, capsys, command):
    cid = mutate(toy, lambda c: c.pop("clauses"))
    code, said = run(toy, capsys, command)
    assert code == 2
    assert f'inventory: claim "{cid}" lacks the required key "clauses"' in said
    assert "Traceback" not in said and "jsonschema" not in said


def test_a_value_of_the_wrong_kind_is_named_with_its_place(toy, capsys):
    cid = mutate(toy, lambda c: c.update(scope="nonsense"))
    code, said = run(toy, capsys, "check")
    assert code == 2
    assert f'inventory: claim "{cid}" at scope is "nonsense", which is not one of' in said
    assert "Traceback" not in said


def test_the_message_names_the_entry_by_its_place_when_it_has_no_id():
    with pytest.raises(SchemaViolation) as e:
        check({"claims": [{"paper": "toy", "scope": "formal", "clauses": []}]}, "inventory",
              "inventory", "claims")
    assert str(e.value).startswith("inventory: claim 1 ")
    with pytest.raises(SchemaViolation) as e:
        check({"claims": [{"id": 5, "paper": "toy", "scope": "formal", "clauses": []}]},
              "inventory", "inventory", "claims")
    assert 'claim 1 at id should be of type string, not int' in str(e.value)


def test_the_validate_command_says_the_same(tmp_path, capsys):
    f = tmp_path / "claims.json"
    f.write_text(json.dumps({"claims": [{"id": "X:a", "paper": "p", "scope": "formal"}]}))
    with pytest.raises(SystemExit) as e:
        cli.main(["validate", "--schema", "inventory", str(f)])
    said = capsys.readouterr()
    assert e.value.code == 2 and 'claim "X:a" lacks the required key' in said.out + said.err
