import { pinyin } from "pinyin-pro";

const HAN_REGEX = /[\u4e00-\u9fff]/;

const LEGAL_SUFFIX_RE =
  /\b(co|ltd|limited|inc|incorporated|corp|corporation|company|llc|plc|llp|gmbh|sa|pte|pvt)\b/g;

/**
 * Transliterates Chinese characters to tone-free lowercase space-separated pinyin.
 * Returns empty string if input contains no Han characters.
 */
export function toPinyin(text: string): string {
  if (!HAN_REGEX.test(text)) {
    return "";
  }
  return pinyin(text, { toneType: "none", separator: " ", nonZh: "spaced" })
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normalizes Latin/English or Chinese entity names for deterministic matching.
 * Strips parenthetical alias clauses only when requested, folds `&` -> `and`,
 * removes legal suffixes and punctuation, and preserves Han characters.
 */
export function normalizeName(text: string): string {
  return text
    .toLowerCase()
    .replace(/&amp;/g, " and ")
    .replace(/&/g, " and ")
    .replace(/[()（）[\]【】.,;:'"!?/\\\-_]+/g, " ")
    .replace(LEGAL_SUFFIX_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Builds a single searchable field combining normalized raw names + pinyin tokens.
 */
export function buildSearchName(names: string[], extraTokens: string[] = []): string {
  const tokens = new Set<string>();
  for (const name of names) {
    const norm = normalizeName(name);
    if (norm) tokens.add(norm);
    const py = toPinyin(name);
    if (py) {
      const pyNorm = normalizeName(py);
      if (pyNorm) tokens.add(pyNorm);
    }
  }
  for (const extra of extraTokens) {
    const norm = normalizeName(extra);
    if (norm) tokens.add(norm);
  }
  return Array.from(tokens).join(" | ");
}
