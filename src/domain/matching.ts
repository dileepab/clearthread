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

function trigramDiceSets(
  a: string,
  ta: Set<string>,
  b: string,
  tb: Set<string>
): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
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

interface PreparedQuery {
  qNorm: string;
  qPy: string;
  qCompact: string;
  qTrigrams: Set<string>;
  qExpanded: string;
  qExpandedTrigrams: Set<string>;
  qTokenVariants: string[][];
}

interface PreparedVariant {
  cand: string;
  cCompact: string;
  cTrigrams: Set<string>;
  cTokenSet: Set<string>;
  isPinyinCand: boolean;
}

interface PreparedEntity {
  entity: SeedEntity;
  variants: PreparedVariant[];
}

const ENTITY_INDEX_CACHE = new WeakMap<SeedEntity[], PreparedEntity[]>();
const SINGLE_ENTITY_CACHE = new WeakMap<SeedEntity, PreparedEntity>();

function prepareQuery(rawName: string): PreparedQuery | null {
  const qNorm = normalizeName(rawName);
  if (!qNorm) return null;
  const hasHan = /[\u4e00-\u9fff]/.test(rawName);
  const qPy = hasHan ? normalizeName(toPinyin(rawName)) : qNorm;
  const qTokens = qNorm.split(" ").filter((t) => t && !NOISE_TOKENS.has(t));
  const qCompact = cleanCompact(qPy || qNorm);
  const qExpanded = qTokens
    .flatMap((t) => EN_TO_ZH_PINYIN_GLOSS[t] ?? [t])
    .join("");

  return {
    qNorm,
    qPy,
    qCompact,
    qTrigrams: trigrams(qCompact),
    qExpanded,
    qExpandedTrigrams: trigrams(qExpanded),
    qTokenVariants: qTokens.map((qt) => [qt, ...(EN_TO_ZH_PINYIN_GLOSS[qt] ?? [])]),
  };
}

function prepareSingleEntity(entity: SeedEntity): PreparedEntity {
  const cached = SINGLE_ENTITY_CACHE.get(entity);
  if (cached) return cached;

  const pinyinNorm = normalizeName(entity.name_pinyin);
  const variants = entity.search_name
    .split(" | ")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((cand) => {
      const cCompact = cleanCompact(cand);
      const cTokens = cand.split(" ").filter((t) => t && !NOISE_TOKENS.has(t));
      return {
        cand,
        cCompact,
        cTrigrams: trigrams(cCompact),
        cTokenSet: new Set(cTokens),
        isPinyinCand: Boolean(pinyinNorm) && cand === pinyinNorm,
      };
    });

  const prepared: PreparedEntity = { entity, variants };
  SINGLE_ENTITY_CACHE.set(entity, prepared);
  return prepared;
}

function getPreparedEntities(entities: SeedEntity[]): PreparedEntity[] {
  let indexed = ENTITY_INDEX_CACHE.get(entities);
  if (!indexed) {
    indexed = entities.map(prepareSingleEntity);
    ENTITY_INDEX_CACHE.set(entities, indexed);
  }
  return indexed;
}

function scorePrepared(
  pq: PreparedQuery,
  pe: PreparedEntity
): { score: number; method: string } {
  let bestScore = 0;
  let bestMethod = "trigram";

  for (const v of pe.variants) {
    if (v.cand === pq.qNorm || (pq.qPy && v.cand === pq.qPy)) {
      return { score: 1.0, method: "exact" };
    }
    const diceDirect = trigramDiceSets(
      pq.qCompact,
      pq.qTrigrams,
      v.cCompact,
      v.cTrigrams
    );
    const diceExpanded = trigramDiceSets(
      pq.qExpanded,
      pq.qExpandedTrigrams,
      v.cCompact,
      v.cTrigrams
    );

    let matchedTokens = 0;
    for (const variants of pq.qTokenVariants) {
      if (variants.some((tok) => v.cCompact.includes(tok) || v.cTokenSet.has(tok))) {
        matchedTokens++;
      }
    }
    const tokenRecall =
      pq.qTokenVariants.length > 0 ? matchedTokens / pq.qTokenVariants.length : 0;
    const score = Math.max(diceDirect, 0.55 * diceExpanded + 0.45 * tokenRecall);

    if (score > bestScore) {
      bestScore = score;
      bestMethod = v.isPinyinCand ? "pinyin+trigram" : "trigram";
    }
  }

  return { score: Number(bestScore.toFixed(4)), method: bestMethod };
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
  const pq = prepareQuery(rawName);
  if (!pq) return { score: 0, method: "trigram" };
  return scorePrepared(pq, prepareSingleEntity(entity));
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
  const pq = prepareQuery(supplierName);
  if (!pq) return [];

  const preparedEntities = getPreparedEntities(entities);
  const matches: ScoredEntityMatch[] = [];

  for (const pe of preparedEntities) {
    const { score, method } = scorePrepared(pq, pe);
    if (score >= threshold) {
      matches.push({ entity: pe.entity, score, method });
    }
  }

  matches.sort(
    (a, b) => b.score - a.score || a.entity.id.localeCompare(b.entity.id)
  );
  return matches.slice(0, limit);
}
