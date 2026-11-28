// A docstring's inline marks, as the card draws them: `code`, **strong** and *emphasis*. The
// result is a list of runs of plain text, each with its mark, which the card puts into text nodes:
// nothing in a docstring is ever read as HTML.

export function paragraphs(doc) {
  return String(doc || "").trim().split(/\n{2,}/).filter(Boolean).map(runs);
}

export function runs(text) {
  const out = [];
  text.split("`").forEach((part, k) => {
    if (k % 2) { out.push({ mark: "code", text: part }); return; }
    // A mark opens and closes against its text, never against a space: `2 * 3 * 4` is not one.
    const re = /\*\*([^*\s](?:[^*\n]*?[^*\s])?)\*\*|\*([^*\s](?:[^*\n]*?[^*\s])?)\*/g;
    let at = 0, m;
    while ((m = re.exec(part))) {
      if (m.index > at) out.push({ mark: null, text: part.slice(at, m.index) });
      out.push(m[1] != null ? { mark: "strong", text: m[1] } : { mark: "em", text: m[2] });
      at = m.index + m[0].length;
    }
    if (at < part.length) out.push({ mark: null, text: part.slice(at) });
  });
  return out;
}
