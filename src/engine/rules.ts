import type { Finding, NamingConvention, RegistryEntry, ThrowSite } from "./types";

/**
 * A006 — generic junk codes. Exact match (case-insensitive) so codes like
 * INTERNAL_ERROR_OK are not swallowed.
 */
export const GENERIC_CODE_RE = /^(ERROR|FAIL|FAILED|UNKNOWN|GENERIC|INTERNAL_ERROR)$/i;

/**
 * The three naming conventions compared for A005, in tie-break order.
 * - SCREAMING_SNAKE: family-prefixed numeric codes, e.g. USER_404
 * - camelCase:       e.g. userNotFound
 * - kebab-case:      e.g. order-missing
 */
const NAMING_PATTERNS: Array<[NamingConvention, RegExp]> = [
  ["SCREAMING_SNAKE", /^[A-Z]+_[0-9]{3}$/],
  ["camelCase", /^[a-z][a-zA-Z0-9]*$/],
  ["kebab-case", /^[a-z]+(-[a-z0-9]+)*$/],
];

/** First matching convention wins (deterministic tie-break by list order). */
export function namingConvention(code: string): NamingConvention | null {
  for (const [name, re] of NAMING_PATTERNS) {
    if (re.test(code)) return name;
  }
  return null;
}

// ── code-likeness (stricter than namingConvention — gates site extraction) ──
const RE_SCREAMING_NUMERIC = /^[A-Z]+_[0-9]{3}$/; // USER_404
const RE_SCREAMING = /^[A-Z][A-Z0-9_]*$/; // USER_NOT_FOUND, INTERNAL_ERROR
const RE_CAMEL_STRICT = /^[a-z]+([A-Z][a-zA-Z0-9]*)+$/; // userNotFound (needs internal capital)
const RE_KEBAB_DASHED = /^[a-z]+(-[a-z0-9]+)+$/; // order-missing (needs a dash)

/**
 * Does this string look like an error code? Gates which string literals the
 * site scanner may treat as codes (so `new Error("some message")` is not a
 * code, but `USER_404`, `userNotFound` and `order-missing` are).
 */
export function isCodeLike(code: string): boolean {
  if (code.length < 3 || code.length > 64) return false;
  return (
    RE_SCREAMING_NUMERIC.test(code) ||
    RE_SCREAMING.test(code) ||
    RE_CAMEL_STRICT.test(code) ||
    RE_KEBAB_DASHED.test(code)
  );
}

/** Problems that make a registry entry incomplete (rule A004). */
export function entryProblems(e: RegistryEntry): string[] {
  const problems: string[] = [];
  if (typeof e.message !== "string" || e.message.trim() === "") problems.push("a message");
  if (
    e.httpStatus === undefined ||
    !Number.isInteger(e.httpStatus) ||
    e.httpStatus < 400 ||
    e.httpStatus > 599
  ) {
    problems.push("a valid httpStatus (400-599)");
  }
  return problems;
}

export interface RulesInput {
  sites: Map<string, ThrowSite[]>;
  entries: Map<string, RegistryEntry[]>;
}

export interface RulesOutput {
  findings: Finding[];
}

function sortSites(sites: ThrowSite[]): ThrowSite[] {
  return [...sites].sort((a, b) =>
    a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1,
  );
}

function sortEntries(entries: RegistryEntry[]): RegistryEntry[] {
  return [...entries].sort((a, b) =>
    a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1,
  );
}

/** Most common convention among registry codes; null when the registry is empty. */
function dominantConvention(codes: string[]): NamingConvention | null {
  const counts = new Map<NamingConvention, number>();
  for (const code of codes) {
    const c = namingConvention(code);
    if (!c) continue;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let best: NamingConvention | null = null;
  let bestCount = 0;
  for (const [name] of NAMING_PATTERNS) {
    const n = counts.get(name) ?? 0;
    if (n > bestCount) {
      best = name;
      bestCount = n;
    }
  }
  return best;
}

/**
 * All finding rules — pure functions over (sites, entries).
 * Same input ⇒ same findings, same ids, same order (rule → code → file → line).
 */
export function applyRules(input: RulesInput): RulesOutput {
  const findings: Finding[] = [];
  const { sites, entries } = input;

  const siteCodes = [...sites.keys()].sort();
  const registeredCodes = [...entries.keys()].sort();
  const allCodes = [...new Set([...siteCodes, ...registeredCodes])].sort();

  // A006 owns generic codes — A005 deliberately skips them (more specific rule wins).
  const genericCodes = new Set(allCodes.filter((c) => GENERIC_CODE_RE.test(c)));

  // ── A001 — unregistered code (high) ──────────────────────────────────────
  for (const code of siteCodes) {
    if (entries.has(code)) continue;
    const first = sortSites(sites.get(code) ?? [])[0];
    if (!first) continue;
    findings.push({
      id: `A001:${code}:${first.file}:${first.line}`,
      code: "A001",
      severity: "high",
      title: `Unregistered error code: ${code}`,
      message: `${code} is thrown at ${first.file}:${first.line} but has no entry in any error registry — nothing documents this failure mode for clients or on-call engineers.`,
      fix: "Register it — an unregistered code is an undocumented failure mode.",
      key: code,
      file: first.file,
      line: first.line,
    });
  }

  // ── A002 — dead entry (medium) ───────────────────────────────────────────
  for (const code of registeredCodes) {
    if (sites.has(code)) continue;
    const first = sortEntries(entries.get(code) ?? [])[0];
    if (!first) continue;
    findings.push({
      id: `A002:${code}`,
      code: "A002",
      severity: "medium",
      title: `Dead registry entry: ${code}`,
      message: `${code} is registered at ${first.file}:${first.line} but is never thrown or referenced anywhere in the code — a ghost entry.`,
      fix: "Delete dead codes — registries with ghosts hide real ones.",
      key: code,
      file: first.file,
      line: first.line,
    });
  }

  // ── A003 — duplicate drift (high) ────────────────────────────────────────
  for (const code of siteCodes) {
    const list = sortSites(sites.get(code) ?? []);
    if (list.length < 2) continue;
    const messages = new Set(list.map((s) => s.message ?? ""));
    if (messages.size < 2) continue;
    const m1 = list[0].message ?? "(no message)";
    const other = list.find((s) => (s.message ?? "") !== (list[0].message ?? ""));
    const m2 = other ? (other.message ?? "(no message)") : "(no message)";
    findings.push({
      id: `A003:${code}`,
      code: "A003",
      severity: "high",
      title: `Duplicate drift: ${code}`,
      message: `${code} is thrown at ${list.length} locations with different messages — "${m1}" at ${list[0].file}:${list[0].line} vs "${m2}" at ${other?.file ?? "?"}:${other?.line ?? 0}.`,
      fix: "One code, one message — parameterize details instead of rewording.",
      key: code,
      file: list[0].file,
      line: list[0].line,
    });
  }

  // ── A004 — incomplete entry (medium) ─────────────────────────────────────
  for (const code of registeredCodes) {
    const list = sortEntries(entries.get(code) ?? []);
    const bad = list.find((e) => entryProblems(e).length > 0);
    if (!bad) continue;
    const problems = entryProblems(bad).join(" and ");
    findings.push({
      id: `A004:${code}`,
      code: "A004",
      severity: "medium",
      title: `Incomplete registry entry: ${code}`,
      message: `The registry entry for ${code} at ${bad.file}:${bad.line} is missing ${problems} — clients need a stable message and a valid HTTP status.`,
      fix: "Complete the entry — clients need a stable message + status.",
      key: code,
      file: bad.file,
      line: bad.line,
    });
  }

  // ── A005 — mixed naming (low; generic codes owned by A006) ───────────────
  const dominant = dominantConvention(registeredCodes);
  if (dominant) {
    const pattern = NAMING_PATTERNS.find(([name]) => name === dominant)?.[1];
    if (pattern) {
      for (const code of registeredCodes) {
        if (pattern.test(code) || genericCodes.has(code)) continue;
        findings.push({
          id: `A005:${code}`,
          code: "A005",
          severity: "low",
          title: `Naming convention drift: ${code}`,
          message: `${code} does not follow the dominant ${dominant} convention shared by the rest of the registry.`,
          fix: "Standardize — pick SCREAMING_SNAKE with family prefixes and migrate stragglers.",
          key: code,
        });
      }
    }
  }

  // ── A006 — generic code (info) ───────────────────────────────────────────
  for (const code of allCodes) {
    if (!genericCodes.has(code)) continue;
    const reg = sortEntries(entries.get(code) ?? [])[0];
    const site = sortSites(sites.get(code) ?? [])[0];
    const at = reg
      ? `registered at ${reg.file}:${reg.line}`
      : site
        ? `used at ${site.file}:${site.line}`
        : "known to the scanner";
    findings.push({
      id: `A006:${code}`,
      code: "A006",
      severity: "info",
      title: `Generic error code: ${code}`,
      message: `${code} is ${at} — a generic junk code that cannot say which failure actually happened.`,
      fix: "Generic codes defeat the registry — make failures describable.",
      key: code,
      file: reg?.file ?? site?.file,
      line: reg?.line ?? site?.line,
    });
  }

  findings.sort((a, b) => {
    if (a.code !== b.code) return a.code < b.code ? -1 : 1;
    const ka = a.key ?? "";
    const kb = b.key ?? "";
    if (ka !== kb) return ka < kb ? -1 : 1;
    const fa = a.file ?? "";
    const fb = b.file ?? "";
    if (fa !== fb) return fa < fb ? -1 : 1;
    return (a.line ?? 0) - (b.line ?? 0);
  });

  return { findings };
}
