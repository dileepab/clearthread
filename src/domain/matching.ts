import { normalizeName, toPinyin } from "./normalize.js";
import type { SeedEntity } from "./types.js";

export const DEFAULT_MATCH_THRESHOLD = 0.65;

/**
 * Compact Chinese-to-English industry gloss used strictly for explainable
 * cross-script supplier matching (zero embeddings, zero LLM).
 */
const EN_TO_ZH_PINYIN_GLOSS: Record<string, string[]> = {
  cotton: ["mian", "mianye", "mianma"],
  linen: ["ma", "mianma"],
  textile: ["fangzhi"],
  textiles: ["fangzhi"],
  spinning: ["fangsha"],
  yarn: ["sha"],
  ginnery: ["zhahuachang"],
  ginning: ["zhahua"],
  agricultural: ["nongye"],
  agriculture: ["nongye"],
  development: ["kaifa"],
  trade: ["maoyi", "shangmao"],
  industry: ["shiye", "ye"],
  industrial: ["gongye"],
  xinjiang: ["xinjiang"],
  xpcc: ["xinjiangshengchanjianshebingtuan", "bingtuan"],
};

const NOISE_TOKENS = new Set([
  "you",
  "xian",
  "gong",
  "si",
  "ze",
  "ren",
  "pvt",
  "limited",
  "ltd",
  "co",
  "corp",
  "inc",
  "mills",
  "exports",
]);

function trigrams(s: string): Set<string> {
  const padded = `  ${s} `;
  const set = new Set<string>();
  for (let i = 0; i <= padded.length - 3; i++) {
    set.add(padded.slice(i, i + 3));
  }
  return set;
}

function trigramDice(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = trigrams(a);
  const tb = trigrams(b);
  let hit = 0;
  for (const t of ta) {
    if (tb.has(t)) hit++;
  }
  return (2 * hit) / (ta.size + tb.size);
}

function cleanCompact(s: string): string {
  return s
    .replace(/\b(you\s*xian\s*gong\s*si|ze\s*ren\s*gong\s*si)\b/g, "")
    .replace(/\s+/g, "");
}

export interface ScoredEntityMatch {
  entity: SeedEntity;
  score: number;
  method: string;
}

export function scoreSupplierAgainstEntity(
  rawName: string,
  entity: SeedEntity
): { score: number; method: string } {
  const qNorm = normalizeName(rawName);
  if (!qNorm) return { score: 0, method: "trigram" };

  const qPy = normalizeName(toPinyin(rawName));
  const qTokens = qNorm.split(" ").filter((t) => t && !NOISE_TOKENS.has(t));
  const qCompact = cleanCompact(qPy || qNorm);
  const qExpanded = qTokens
    .flatMap((t) => EN_TO_ZH_PINYIN_GLOSS[t] ?? [t])
    .join("");

  const candVariants = entity.search_name
    .split(" | ")
    .map((s) => s.trim())
    .filter(Boolean);
  const pinyinNorm = normalizeName(entity.name_pinyin);

  let bestScore = 0;
  let bestMethod = "trigram";

  for (const cand of candVariants) {
    if (cand === qNorm || (qPy && cand === qPy)) {
      return { score: 1.0, method: "exact" };
    }
    const cTokens = cand.split(" ").filter((t) => t && !NOISE_TOKENS.has(t));
    const cCompact = cleanCompact(cand);
    const diceDirect = trigramDice(qCompact, cCompact);
    const diceExpanded = trigramDice(qExpanded, cCompact);
    const isPinyinCand = Boolean(pinyinNorm) && cand === pinyinNorm;

    let matchedTokens = 0;
    for (const qt of qTokens) {
      const variants = [qt, ...(EN_TO_ZH_PINYIN_GLOSS[qt] ?? [])];
      if (variants.some((v) => cCompact.includes(v) || cTokens.includes(v))) {
        matchedTokens++;
      }
    }
    const tokenRecall = qTokens.length > 0 ? matchedTokens / qTokens.length : 0;
    const score = Math.max(diceDirect, 0.55 * diceExpanded + 0.45 * tokenRecall);

    if (score > bestScore) {
      bestScore = score;
      bestMethod = isPinyinCand ? "pinyin+trigram" : "trigram";
    }
  }

  return { score: Number(bestScore.toFixed(4)), method: bestMethod };
}

/**
 * Finds ranked candidate LegalEntity matches for an invoice supplier string.
 * Never confirms automatically; caller stores `confirmed: false` unless user confirms.
 */
export function findCandidateEntities(
  supplierName: string,
  entities: SeedEntity[],
  options: { threshold?: number; limit?: number } = {}
): ScoredEntityMatch[] {
  const threshold = options.threshold ?? DEFAULT_MATCH_THRESHOLD;
  const limit = options.limit ?? 3;

  const matches: ScoredEntityMatch[] = [];
  for (const entity of entities) {
    const { score, method } = scoreSupplierAgainstEntity(supplierName, entity);
    if (score >= threshold) {
      matches.push({ entity, score, method });
    }
  }

  matches.sort(
    (a, b) => b.score - a.score || a.entity.id.localeCompare(b.entity.id)
  );
  return matches.slice(0, limit);
}
