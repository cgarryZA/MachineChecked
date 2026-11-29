"""JSON Schemas of the inventory, the evidence record and the presentation manifest."""

from __future__ import annotations

import json
from functools import cache
from importlib import resources

import jsonschema


@cache
def schema(name: str) -> dict:
    return json.loads(resources.files("prooflens").joinpath(f"data/schema/{name}.schema.json")
                      .read_text())


def validate(obj, name: str) -> None:
    jsonschema.validate(obj, schema(name))


class SchemaViolation(ValueError):
    """A file someone wrote does not match its schema: which entry, where and what, in one
    line."""


def _where(path: list) -> str:
    out = ""
    for p in path:
        out += f"[{p}]" if isinstance(p, int) else (f".{p}" if out else str(p))
    return out


def explain(err: jsonschema.ValidationError, label: str, entries: str | None = None,
            doc=None) -> str:
    """`err` in one line: the file (`label`), the entry (the item of the list `entries` the
    error is in, by its `id`, else its place), the path inside it and what is wrong."""
    path = list(err.absolute_path)
    head = label
    if entries and len(path) >= 2 and path[0] == entries and isinstance(path[1], int):
        item = (doc or {}).get(entries, [])[path[1]] if isinstance(doc, dict) else None
        ident = item.get("id") if isinstance(item, dict) else None
        noun = entries[:-1] if entries.endswith("s") else entries
        head += f": {noun} {ident!r}".replace("'", '"') if isinstance(ident, str) \
            else f": {noun} {path[1] + 1}"
        path = path[2:]
    at = f" at {_where(path)}" if path else ""
    v = err.validator
    if v == "required":
        have = err.instance if isinstance(err.instance, dict) else {}
        missing = [k for k in err.validator_value if k not in have]
        key = missing[0] if missing else "?"
        return f"{head}{at} lacks the required key \"{key}\""
    if v == "additionalProperties":
        extra = sorted(set(err.instance) - set((err.schema.get("properties") or {})))
        return f"{head}{at} has a key its schema does not allow: \"{extra[0] if extra else '?'}\""
    if v == "type":
        want = err.validator_value if isinstance(err.validator_value, str) else \
            " or ".join(err.validator_value)
        return f"{head}{at} should be of type {want}, not {type(err.instance).__name__}"
    if v in ("enum", "const"):
        allowed = err.validator_value if v == "enum" else [err.validator_value]
        return (f"{head}{at} is {json.dumps(err.instance)}, which is not one of "
                + ", ".join(json.dumps(a) for a in allowed))
    return f"{head}{at}: {err.message}"


def check(obj, name: str, label: str, entries: str | None = None) -> None:
    """Validate `obj`, a file someone wrote, against the schema `name`; raise SchemaViolation
    with the first problem in one line (`explain`), never a traceback."""
    v = jsonschema.Draft202012Validator(schema(name))
    errors = list(v.iter_errors(obj))
    if errors:
        best = jsonschema.exceptions.best_match(errors)
        raise SchemaViolation(explain(best, label, entries, obj))
