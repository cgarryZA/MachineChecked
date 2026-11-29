"""Read a complete, revision-bound public audit as data for a canonical paper page."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from threading import Lock
import hashlib
import json
import re
from urllib.parse import quote, urlsplit, urljoin

from . import manifest as mf
from . import versions
from .shared_terms import SharedTermsError, expand
from .status import fields, STATUSES
from .util import content_id
from .schemas import validate
from jsonschema import ValidationError


class AuditError(ValueError):
    """A registered audit is unavailable or incompatible with this reader."""


def relative_url(base: str, path: str) -> str:
    """Resolve an audit file inside its HTTPS directory."""
    if not isinstance(path, str) or not re.fullmatch(r"[A-Za-z0-9_./-]+", path):
        raise AuditError("Invalid audit file path")
    if path.startswith('/') or any(p in ('', '.', '..') for p in path.split('/')):
        raise AuditError("Audit file path leaves its directory")
    return urljoin(base, path)


def audit_version(desc: dict) -> str:
    """Publication identity, including a rebuild at the same project commit."""
    return content_id({k: desc.get(k) for k in ('schema', 'release', 'formalisation', 'papers', 'data')})


def paper_version(value) -> dict | None:
    """The paper version an audit's descriptor says it pins, rebuilt from its kind and
    identifier: the label shown is the one MachineChecked gives that version, never a label the
    audit supplies (a manuscript is never shown with a version number). `checked` is true only
    when the audit says every claim's pin was checked against the version; an audit that does
    not say so is read as unchecked."""
    if value is None:
        return None
    if not isinstance(value, dict):
        raise AuditError('Invalid paper version')
    kind, vid, rev = value.get('kind'), value.get('id'), value.get('revision')
    checked = value.get('checked') is True
    if kind == 'manuscript':
        if not isinstance(rev, str) or not versions.COMMIT.fullmatch(rev) or \
                vid != 'manuscript:' + rev[:versions.SHORT]:
            raise AuditError('Invalid manuscript version')
        return {**versions.manuscript_record(rev), 'checked': checked}
    if kind == 'published' and isinstance(vid, str) and vid:
        rec = versions.published_version(('arXiv:' + vid[6:]) if vid.startswith('arxiv:') else vid)
        if rec['id'] != vid:
            raise AuditError('Invalid published version')
        return {**rec, 'revision': rev if isinstance(rev, str) else None, 'checked': checked}
    raise AuditError('Invalid paper version')


def same_version(a: str, b: str) -> bool:
    """Whether two version identifiers name one version (a manuscript's commit may be given
    abbreviated)."""
    if a.startswith('manuscript:') and b.startswith('manuscript:'):
        return versions.same_commit(a[11:], b[11:])
    return a.lower() == b.lower()


_ABSENT = object()


def take_semantic(idx: dict) -> tuple[object, dict[int, object]]:
    """Remove the semantic summary from an index (`semantic`, or `_ABSENT`) and each claim row's
    facts (`semantic`, by the row's position), so that the rest is validated without them."""
    summary = idx.pop('semantic', _ABSENT)
    facts = {i: row.pop('semantic') for i, row in enumerate(idx.get('claims') or [])
             if isinstance(row, dict) and 'semantic' in row}
    return summary, facts


def semantic_part(summary, facts: dict[int, object]) -> dict | None:
    """The semantic summary of a published audit, as this version reads it: None when the index
    has none; `{state: 'loaded', summary}` when it is in the format this version reads
    (`semantic.SCHEMA`) and valid, with every claim row's facts; else `{state: 'set-aside',
    reason, detail, format}`, where `reason` is `unsupported` (another format) or `invalid`.
    The summary and the claims' facts are one export: they load or are set aside together. The
    summary is never an input to a status, so setting it aside changes no status or claim."""
    from jsonschema import validate as check
    from .schemas import schema
    from .semantic import SCHEMA
    if summary is _ABSENT and not facts:
        return None
    fmt = summary.get('schema') if isinstance(summary, dict) else None
    fmt = fmt if isinstance(fmt, str) else None

    def aside(reason, detail):
        return {'state': 'set-aside', 'reason': reason, 'detail': detail, 'format': fmt}
    if summary is _ABSENT:
        return aside('invalid', 'Claim rows have semantic facts, and the index has no summary')
    if not isinstance(summary, dict):
        return aside('invalid', 'The semantic summary is not an object')
    if fmt != SCHEMA:
        return aside('unsupported', f'The semantic summary is in format {fmt or "(none)"}; '
                                    f'this version reads {SCHEMA}')
    defs = schema('manifest-index')['$defs']
    where = 'semantic'
    try:
        check(summary, {'$ref': '#/$defs/semantic', '$defs': defs})
        for i, f in sorted(facts.items()):
            where = f'claims/{i}/semantic'
            check(f, {'$ref': '#/$defs/semanticClaim', '$defs': defs})
    except ValidationError as e:
        return aside('invalid', 'Invalid semantic summary at '
                     + '/'.join([where, *map(str, e.absolute_path)]))
    return {'state': 'loaded', 'summary': summary}


# The most bytes `load_published_audit` reads of each file of an audit: a larger one is refused,
# and with it the audit (`limit_of` gives the limit of a file by its path).
DESCRIPTOR_LIMIT = 1_000_000
INDEX_LIMIT = 20_000_000
FILE_LIMIT = 10_000_000
WORK_LIMIT = 2_000_000
EXPANSION_LIMIT = 2_000_000
PDF_LIMIT = 100_000_000


def limit_of(path: str, index: str = "data/index.json") -> int | None:
    """The most bytes the loader reads of the audit's file at `path` (relative to the audit's
    directory; `index` is where its descriptor puts the index), or None for a file it does not
    read (the reader's own files, the map's)."""
    if path == "audit.json":
        return DESCRIPTOR_LIMIT
    if path == index:
        return INDEX_LIMIT
    for prefix, limit in (("data/claims/", FILE_LIMIT), ("data/decls/", FILE_LIMIT),
                          ("data/work/", WORK_LIMIT), ("data/expansions/", EXPANSION_LIMIT)):
        if path.startswith(prefix):
            return limit
    if path.startswith("data/") and path.endswith(".pdf"):
        return PDF_LIMIT
    return None


def load_published_audit(paper: dict, project: dict, listing: dict, fetch) -> dict:
    """Fetch and validate one snapshot. ``fetch(url, byte_limit)`` returns bytes.

    The public paper identity and version must match the listing. PDF coordinates remain
    attached to the audit's verified PDF bytes. The original paper PDF keeps its own anchors.
    All claim chunks and their declaration closure are required; partial snapshots are refused.
    The index's semantic summary is optional data beside the evidence: the record carries it as
    `semantic_summary` (`semantic_part`), and one this version cannot read is set aside, with
    why, while the audit's statuses and claims load as they would without it.
    """
    base = listing['url'].rstrip('/') + '/'
    u = urlsplit(base)
    if u.scheme != 'https' or not u.hostname or u.query or u.fragment or u.username or u.password:
        raise AuditError('Use an HTTPS audit directory')

    downloaded = 0
    lock = Lock()
    def read_bytes(path, limit):
        nonlocal downloaded
        raw = fetch(relative_url(base, path), limit)
        with lock:
            downloaded += len(raw)
            if len(raw) > limit or downloaded > 512_000_000:
                raise AuditError("Audit exceeds the download limit")
        return raw

    def read(path, limit=FILE_LIMIT):
        value = json.loads(read_bytes(path, limit))
        if not isinstance(value, dict):
            raise AuditError("Audit data must be a JSON object")
        return value

    def contract(obj, name):
        try:
            validate(obj, name)
        except ValidationError as e:
            raise AuditError(f"Invalid {name} data at " + "/".join(map(str, e.absolute_path))) from e

    d = read('audit.json', DESCRIPTOR_LIMIT)
    if d.get('schema') != 'machinechecked/audit@1':
        raise AuditError('Unsupported audit descriptor; rebuild the audit')
    f = d.get('formalisation') or {}
    if f.get('repository', '').lower() != project['repository'].lower():
        raise AuditError('Audit repository differs from the listed project')
    if not re.fullmatch(r'[0-9a-f]{40}', f.get('commit') or ''):
        raise AuditError('Audit needs a full project commit')
    matches = [p for p in d.get('papers', []) if
               (p.get('id') == paper['id'] or
                (paper['id'].startswith('curated:') and p.get('url') in
                 [v for v in paper.get('links', {}).values() if v]))]
    if len(matches) != 1:
        raise AuditError('Audit needs one matching public paper identifier')
    public = matches[0]
    expected_version = project.get('paper_version')
    if expected_version and public.get('version') != expected_version:
        raise AuditError('Audit paper version differs from the listing')
    pinned = paper_version(public.get('paper_version'))
    # A listing that names the version it lists this audit under (`version`, an identifier as
    # `paper_version.id` gives it) needs an audit that pins that version.
    if listing.get('version') and not (pinned and same_version(listing['version'], pinned['id'])):
        raise AuditError('Audit pins another version of the paper than the listing names')
    raw_index = read(d['data'], INDEX_LIMIT)
    idx = deepcopy(raw_index)
    if idx.get('schema') != mf.SCHEMA:
        raise AuditError('Audit uses older reader data; rebuild with the current MachineChecked version')
    if idx.get('release') != d.get('release') or not d.get('release'):
        raise AuditError('Audit descriptor and data name different releases')
    if idx.get('project', {}).get('commit') != f['commit'] or idx.get('project', {}).get('repository', '').lower() != f['repository'].lower():
        raise AuditError('Audit descriptor and data name different project revisions')
    # The semantic summary is checked apart from the evidence (`semantic_part`): one this version
    # cannot read is set aside, and the audit loads without it.
    summary, facts = take_semantic(idx)
    # Validate shape after normalising unknown codes, never using labels as logic.
    for row in idx.get('claims', []):
        code = row.get('status_code')
        row.update(fields(code if code in STATUSES else 'unknown'))
    contract(idx, 'manifest-index')
    semantic = semantic_part(summary, facts)
    if semantic and semantic['state'] == 'loaded':
        for i, row_facts in facts.items():
            idx['claims'][i]['semantic'] = row_facts
    ps = idx.get('papers', [])
    matched = [p for p in ps if p.get('id') == public.get('key')] if public.get('key') else ps if len(ps) == 1 else []
    if len(matched) != 1:
        raise AuditError('Audit needs an unambiguous internal paper key')
    ap = matched[0]
    revision = ap.get('revision') or ap.get('source_commit')
    if paper_version(ap.get('paper_version')) != pinned:
        raise AuditError('Audit descriptor and data name different paper versions')
    if not revision or revision != public.get('revision'):
        raise AuditError('Audit paper revisions disagree')
    rows = [c for c in idx.get('claims', []) if c.get('paper') == ap['id']]
    if len(rows) > 5000 or len({c['id'] for c in rows}) != len(rows):
        raise AuditError('Audit claim inventory is too large or has duplicate identifiers')

    def work(rec, row):
        """The accepted workspace records the passport names (published_work.py), checked to
        belong to this claim and release; they are readings and change no status."""
        if rec['work'] != 'work/' + row['file']:
            raise AuditError('Audit workspace records are not where the claim names them')
        w = read('data/' + rec['work'], WORK_LIMIT)
        contract(w, 'published-work')
        if w.get('claim') != rec['id'] or w.get('release') != idx['release']:
            raise AuditError('Audit workspace records disagree with their claim')
        for rd in w.get('readings') or []:
            # What a kept version map says across a revision concerns the published findings.
            shown = {f.get('id') for f in rd.get('findings') or []}
            if any(f.get('id') not in shown for r in rd.get('revisions') or []
                   for f in r.get('findings') or []):
                raise AuditError('Audit revisions name a finding the audit does not publish')
        return w

    def claim(row):
        rec = read('data/claims/' + row['file'])
        try:
            rec = expand(rec)
        except SharedTermsError as e:
            raise AuditError(f"Audit claim {row.get('id')}: {e}") from e
        expected_code = rec.get('status_code') if rec.get('status_code') in STATUSES else 'unknown'
        if expected_code != row.get('status_code') or any(rec.get(k) != row.get(k) for k in ('id', 'paper')) or rec.get('release') != idx['release'] or rec.get('schema') != mf.SCHEMA:
            raise AuditError('Audit claim chunk disagrees with its index')
        code = rec.get('status_code')
        # Unknown codes stay unknown, independently of the supplied display label/class.
        rec = {**rec, **fields(code if code in STATUSES else 'unknown')}
        contract(rec, 'manifest-claim')
        anchor = rec.get('anchor')
        if row.get('anchor') != mf.index_anchor(anchor, (anchor or {}).get('kind', 'unlocated')):
            raise AuditError('Audit claim locations disagree with the index')
        if rec.get('work') is not None:
            rec['work'] = work(rec, row)
        return {**row, **fields(rec['status_code']), 'record': rec,
                'link': '/read/?audit=' + quote(base, safe='') +
                        '#/r/' + quote(idx['release'], safe='') + '/read/' + quote(ap['id'], safe='') + '/' + quote(rec['id'], safe='')}

    with ThreadPoolExecutor(max_workers=8) as pool:
        records = list(pool.map(claim, rows))
        keys = sorted({k for c in records for k in c['record'].get('decls', {}).values()})
        if len(keys) > 10000:
            raise AuditError('Audit declaration closure is too large')
        def declaration(key):
            if not re.fullmatch(r'[0-9a-f]{24}', key):
                raise AuditError('Invalid declaration key')
            rec = read('data/decls/' + key + '.json')
            if mf.record_key(rec) != key:
                raise AuditError('Audit declaration hash mismatch')
            return key, rec
        store = dict(pool.map(declaration, keys))

        # Definitions expanded at their applications, stored on their own and referred to by
        # key from statements, declarations and other expansions (`mf.split_expansions`).
        def expansion(key):
            if not re.fullmatch(r'[0-9a-f]{24}', key):
                raise AuditError('Invalid expansion key')
            rec = read('data/expansions/' + key + '.json', EXPANSION_LIMIT)
            if mf.record_key(rec) != key:
                raise AuditError('Audit expansion hash mismatch')
            return key, rec
        expansions = {}
        wanted = set().union(*(mf.expansion_keys(c['record']) for c in records),
                             *(mf.expansion_keys(r) for r in store.values()))
        while wanted:
            if len(expansions) + len(wanted) > 100_000:
                raise AuditError('Audit has too many expansions')
            got = dict(pool.map(expansion, sorted(wanted)))
            expansions.update(got)
            wanted = set().union(*(mf.expansion_keys(r) for r in got.values())) - set(expansions)
    pdfs = {}
    edition = None
    if ap.get('pdf'):
        raw = read_bytes('data/' + ap['pdf'], PDF_LIMIT)
        digest = hashlib.sha256(raw).hexdigest()
        if not raw.startswith(b'%PDF') or digest != ap.get('pdf_sha256'):
            raise AuditError('Audit PDF hash mismatch')
        edition = 'audit-' + digest
        pdfs[edition] = raw
    audited_paper = {**ap, 'pdf': f'papers/{edition}.pdf' if edition else None,
                     'pdf_url': None, 'edition': edition, 'revision': revision}
    # A changing publication must be retried as a whole on the next build.
    if read('audit.json', DESCRIPTOR_LIMIT) != d or read(d['data'], INDEX_LIMIT) != raw_index:
        raise AuditError('Audit changed during download; retry the build')
    return {'author': d.get('author') or listing.get('author'), 'url': base,
            'commit': f['commit'], 'release': idx['release'], 'version': audit_version(d),
            'paper_version': pinned,
            'claims': records, 'store': store, 'expansions': expansions, 'pdfs': pdfs, 'paper': audited_paper,
            'context': {k: idx.get(k) for k in ('release', 'evidence', 'project', 'lean', 'issues', 'site_url', 'created', 'tool')},
            'gates': idx.get('gates', {}).get(ap['id']), 'state': 'loaded',
            **({'semantic_summary': semantic} if semantic else {})}
