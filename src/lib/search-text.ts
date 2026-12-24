// Text folding shared by the search parser, the lexicon and the matcher, so
// "Café", "cafe" and "CAFÉ" are the same word wherever they come from.

/** Lower case, no accents, punctuation to single spaces. `&` survives: H&M, C&A. */
export function normalizeText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{N}&]+/gu, " ")
    .trim();
}

/**
 * A light Dutch/English stem: enough to make singular and plural meet
 * (verzekering/verzekeringen, fiets/fietsen, huis/huizen, grocery/groceries).
 * Only ever compared with another stem, never shown.
 */
export function stem(word: string): string {
  let w = word;
  if (w.length < 4 || /\d/.test(w)) return w;
  if (w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.endsWith("en") && w.length >= 5) {
    w = w.slice(0, -2);
    w = w.replace(/([b-df-hj-np-tv-xz])\1$/, "$1").replace(/z$/, "s").replace(/v$/, "f");
  }
  if (w.length >= 4 && /[^siu]s$/.test(w)) w = w.slice(0, -1);
  // "essen" must not shrink to "es" and start matching other short words.
  if (w.length < 3) return word;
  return w.replace(/(aa|ee|oo|uu)(?=[^aeiou]*$)/, (v) => v[0]);
}

/**
 * Edit distance where swapping two neighbours counts as one slip, given up on
 * (returns `max + 1`) as soon as it must exceed `max`.
 */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let beforePrev: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d = Math.min(d, beforePrev[j - 2] + 1);
      }
      row.push(d);
      best = Math.min(best, d);
    }
    if (best > max) return max + 1;
    beforePrev = prev;
    prev = row;
  }
  return prev[b.length];
}
