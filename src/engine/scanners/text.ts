/**
 * text.ts — tiny shared helpers for the regex scanners:
 * line lookup, first-match line search, string-literal unescaping, regex escaping.
 * Deterministic and dependency-free.
 */

/** Build a 1-based line-number lookup over a text buffer (binary search). */
export function makeLineOf(text: string): (idx: number) => number {
  const lineStarts: number[] = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }
  return (idx: number): number => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= idx) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** Line of the FIRST match of a NON-global regex in text (1-based); 1 when no match. */
export function findLine(text: string, re: RegExp, lineOf: (idx: number) => number): number {
  const m = re.exec(text);
  return m ? lineOf(m.index) : 1;
}

/** Minimal string-literal unescape (\n, \t, and \X → X for everything else). */
export function unescapeString(s: string): string {
  return s.replace(/\\(.)/g, (_m, c: string) => (c === "n" ? "\n" : c === "t" ? "\t" : c));
}

/** Escape a literal string for embedding inside a RegExp constructor. */
export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
