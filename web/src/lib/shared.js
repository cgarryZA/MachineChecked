// A claim's clauses written with their repeated parts once (`shared_terms.py` of the engine):
// the table `shared` holds the strings, sorted and each written as the length of the prefix it
// shares with the one before and the rest, and the repeated subterms. In the clauses a string
// of the table is `{"@s": i}` and a subterm `{"@t": i}`. `expandClaim` gives back the clauses as
// the engine computed them; a claim without the table is returned as it is.

export const SHARED = "machinechecked/shared-terms@1";

export function expandClaim(rec) {
  if (!rec || typeof rec !== "object" || !("shared" in rec)) return rec;
  const sh = rec.shared;
  if (!sh || sh.schema !== SHARED) {
    const fmt = sh?.schema ?? "(none)";
    throw new Error(`this claim's data was written by a newer MachineChecked (its clauses are in `
      + `format ${fmt}; this reader reads ${SHARED}): update MachineChecked to read it`);
  }
  const strings = [];
  let prev = "";
  for (const e of sh.strings || []) {
    const s = Array.isArray(e) ? prev.slice(0, e[0]) + e[1] : e;
    strings.push(s);
    prev = s;
  }
  const terms = sh.terms || [];
  const dec = (o, depth) => {
    if (depth > 10000) throw new Error("this claim's shared clauses refer to themselves");
    if (Array.isArray(o)) return o.map((v) => dec(v, depth + 1));
    if (o && typeof o === "object") {
      const keys = Object.keys(o);
      if (keys.length === 1 && keys[0] === "@s") {
        if (!(o["@s"] in strings)) throw new Error("this claim's shared clauses are malformed");
        return strings[o["@s"]];
      }
      if (keys.length === 1 && keys[0] === "@t") {
        if (!(o["@t"] in terms)) throw new Error("this claim's shared clauses are malformed");
        return dec(terms[o["@t"]], depth + 1);
      }
      const out = {};
      for (const k of keys) out[k] = dec(o[k], depth + 1);
      return out;
    }
    return o;
  };
  const { shared, ...rest } = rec;
  return { ...rest, clauses: dec(rec.clauses || [], 0) };
}
