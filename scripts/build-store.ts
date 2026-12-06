import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Database } from "@relate/relate";
import { buildBomGraphBatch, parseBomCsv } from "../src/domain/bom.js";
import { createNodeRunner, loadBomBatch } from "../src/domain/engine.js";
import { buildSearchName, normalizeName, toPinyin } from "../src/domain/normalize.js";
import { XPCC_ENTITY_ID, XPCC_NAME_PREFIX } from "../src/domain/queries.js";
import { seedNodeConnection } from "../src/domain/seed-loader.js";
import type {
  SeedEntity,
  SeedList,
  SeedListedOnEdge,
  SeedMeta,
  SeedOrganBridge,
  SeedOwnershipEdge,
  SeedPayload,
} from "../src/domain/types.js";

interface SourcesMeta {
  dhs_uflpa: { url: string; fetched_at: string; license: string };
  cbp_wro: {
    url: string;
    portal_url: string;
    dataset_updated_at: string;
    fetched_at: string;
    license: string;
  };
  c4ads_xinjiang: {
    url: string;
    index_url: string;
    version: string;
    updated_at: string;
    fetched_at: string;
    license: string;
  };
}

interface FtmEntity {
  id: string;
  caption: string;
  schema: "Company" | "Organization" | "Ownership";
  referents?: string[];
  properties: Record<string, string[]>;
}

const ROOT = process.cwd();
const RAW_DIR = path.join(ROOT, "data", "raw");
const STORE_DIR = path.join(ROOT, "store");
const WEB_PUBLIC_DIR = path.join(ROOT, "web", "public");

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#039;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const DHS_ALIAS_CLAUSE_RE =
  /^(?:also known as\b|formerly known as\b|including\b[^:]*:|and\s+(?:one|two|three|four|five|six|seven|eight|nine|\d+)\s+alias(?:es)?:|XPCC$)/i;

/**
 * Extracts balanced top-level alias clauses from DHS UFLPA entity strings
 * without corrupting nested parentheses (e.g. `(Shanshan)`, `(Dalian)`) or `(Group)`.
 */
function splitDhsRawName(rawName: string): { baseName: string; aliases: string[] } {
  const aliases: string[] = [];
  let base = "";
  let i = 0;

  while (i < rawName.length) {
    if (rawName[i] === "(") {
      let depth = 1;
      let j = i + 1;
      while (j < rawName.length && depth > 0) {
        if (rawName[j] === "(") depth++;
        else if (rawName[j] === ")") depth--;
        j++;
      }
      if (depth === 0) {
        const inner = rawName.slice(i + 1, j - 1).trim();
        if (DHS_ALIAS_CLAUSE_RE.test(inner)) {
          const cleanedInner = inner
            .replace(
              /^(?:also known as|formerly known as|including\s+[^:]+:|and\s+(?:one|two|three|four|five|six|seven|eight|nine|\d+)\s+alias(?:es)?:)\s*/i,
              ""
            )
            .replace(/;\s*(?:and\s+)?(?:also|formerly)\s+known\s+as\s+/gi, "; ")
            .replace(/\s+and\s+(?:also|formerly)\s+known\s+as\s+/gi, "; ")
            .trim();
          for (const part of cleanedInner.split(/;\s*(?:and\s+)?/i)) {
            const cleaned = part.trim();
            if (cleaned) aliases.push(cleaned);
          }
          i = j;
          continue;
        }
      }
    }
    base += rawName[i];
    i++;
  }

  const baseName = base
    .replace(/\s+/g, " ")
    .replace(
      /,?\s+and\s+(?:its\s+subordinate\s+and\s+affiliated\s+entities|subsidiaries)$/i,
      ""
    )
    .trim();

  return { baseName, aliases };
}

function parseDhsTableEntries(html: string): Array<{
  rawName: string;
  baseName: string;
  aliases: string[];
  section: string;
  effectiveDate: string;
}> {
  const sections = [
    "Section 2(d)(2)(B)(i)",
    "Section 2(d)(2)(B)(ii)",
    "Section 2(d)(2)(B)(v)",
  ];
  const tables = html.match(/<table[\s\S]*?<\/table>/gi) ?? [];
  if (tables.length < 3) {
    throw new Error(`Expected 3 DHS UFLPA tables, found ${tables.length}`);
  }

  const out: Array<{
    rawName: string;
    baseName: string;
    aliases: string[];
    section: string;
    effectiveDate: string;
  }> = [];

  for (let i = 0; i < 3; i++) {
    const rows = tables[i].match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
    for (const rowHtml of rows.slice(1)) {
      const cells = (rowHtml.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) ?? []).map((cell) =>
        decodeHtmlEntities(cell.replace(/<[^>]+>/g, " "))
      );
      const rawName = cells[0];
      const effectiveDate = cells[1] ?? "";
      if (!rawName) continue;

      const { baseName, aliases } = splitDhsRawName(rawName);
      out.push({
        rawName,
        baseName,
        aliases,
        section: sections[i],
        effectiveDate,
      });
    }
  }
  return out;
}

/**
 * RFC-4180 multi-line CSV parser so quoted Remarks/Entity fields containing newlines stay intact.
 */
function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (ch === '"') {
      if (inQuotes && csvText[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      row.push(cur);
      cur = "";
    } else if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (ch === "\r" && csvText[i + 1] === "\n") i++;
      row.push(cur);
      if (row.some((c) => c.trim().length > 0)) {
        rows.push(row);
      }
      row = [];
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur);
    if (row.some((c) => c.trim().length > 0)) {
      rows.push(row);
    }
  }
  return rows;
}

function parseCbpWroCsv(csvLatin1: string): Array<{
  effectiveDate: string;
  countryCode: string;
  country: string;
  merchandise: string;
  wroOrFinding: string;
  status: string;
  pressRelease: string;
  entity: string;
}> {
  const rows = parseCsvRows(csvLatin1.replace(/\u00a0/g, " "));
  if (rows.length < 2) {
    throw new Error("CBP WRO CSV appears empty");
  }

  const headers = rows[0].map((h) => h.trim());
  const idx = (name: string) => headers.indexOf(name);

  const results = [];
  for (const cols of rows.slice(1)) {
    const status = (cols[idx("Status")] ?? "").trim();
    const entity = (cols[idx("Entity")] ?? "").replace(/\s+/g, " ").trim();
    if (!entity || status.toLowerCase() !== "active") continue;
    results.push({
      effectiveDate: (cols[idx("Effective Date")] ?? "").trim(),
      countryCode: (cols[idx("Country Code")] ?? "").trim().toLowerCase(),
      country: (cols[idx("Country")] ?? "").trim(),
      merchandise: (cols[idx("Merchandise")] ?? "").trim(),
      wroOrFinding: (cols[idx("WRO/Finding")] ?? "").trim(),
      status,
      pressRelease: (cols[idx("Press Release")] ?? "").trim(),
      entity,
    });
  }
  return results;
}

function deterministicSlugId(prefix: string, normKey: string): string {
  const hash = crypto.createHash("sha256").update(normKey).digest("hex").slice(0, 16);
  return `${prefix}-${hash}`;
}

function buildSeedPayload(): SeedPayload {
  const sourcesMeta: SourcesMeta = JSON.parse(
    fs.readFileSync(path.join(RAW_DIR, "sources.meta.json"), "utf8")
  );
  const c4adsIndex = JSON.parse(
    fs.readFileSync(path.join(RAW_DIR, "c4ads_xinjiang.index.json"), "utf8")
  ) as { version: string; updated_at: string };

  const ftmRecords: FtmEntity[] = fs
    .readFileSync(path.join(RAW_DIR, "c4ads_xinjiang.entities.ftm.json"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as FtmEntity);

  const entityMap = new Map<string, SeedEntity>();
  const c4adsRefMap = new Map<string, string>();
  const c4adsNormNameMap = new Map<string, string>();

  // 1. Load C4ADS Companies & Organizations
  for (const rec of ftmRecords) {
    if (rec.schema !== "Company" && rec.schema !== "Organization") continue;
    const names = [rec.caption, ...(rec.properties.name ?? [])].filter(Boolean);
    const asciiName = names.find((n) => /^[\x20-\x7e]+$/.test(n)) ?? "";
    const hanName = names.find((n) => /[\u4e00-\u9fff]/.test(n)) ?? rec.caption;
    const namePinyin = toPinyin(hanName);
    const extraTokens =
      rec.id === XPCC_ENTITY_ID
        ? ["Xinjiang Production and Construction Corps", "XPCC", "Bingtuan"]
        : [];

    const seedEntity: SeedEntity = {
      id: rec.id,
      name: rec.caption,
      name_en:
        rec.id === XPCC_ENTITY_ID
          ? "Xinjiang Production and Construction Corps (XPCC)"
          : asciiName,
      name_pinyin: namePinyin,
      search_name: buildSearchName(names, extraTokens),
      country: (rec.properties.country ?? []).join(","),
      address: (rec.properties.address ?? []).join("; "),
      sector: (rec.properties.sector ?? []).join("; "),
      source: "C4ADS Long Shadows",
      is_xpcc_root: rec.id === XPCC_ENTITY_ID,
    };

    entityMap.set(rec.id, seedEntity);
    c4adsRefMap.set(rec.id, rec.id);
    for (const ref of rec.referents ?? []) {
      c4adsRefMap.set(ref, rec.id);
    }
    for (const n of names) {
      const k = normalizeName(n);
      if (k && !c4adsNormNameMap.has(k)) {
        c4adsNormNameMap.set(k, rec.id);
      }
    }
  }

  // 2. Load C4ADS Ownership edges
  const ownershipEdges: SeedOwnershipEdge[] = [];
  const hasParent = new Set<string>();
  const isParent = new Set<string>();

  for (const rec of ftmRecords) {
    if (rec.schema !== "Ownership") continue;
    const rawChild = rec.properties.asset?.[0];
    const rawOwner = rec.properties.owner?.[0];
    if (!rawChild || !rawOwner) continue;

    const childId = c4adsRefMap.get(rawChild);
    const parentId = c4adsRefMap.get(rawOwner);
    if (!childId || !parentId) {
      throw new Error(`Unresolved C4ADS ownership edge ${rec.id}: ${rawChild} -> ${rawOwner}`);
    }

    const rawPct = rec.properties.percentage?.[0];
    const pct = rawPct !== undefined ? Number(rawPct) : null;
    if (pct !== null && !Number.isFinite(pct)) {
      throw new Error(`Non-numeric percentage on ${rec.id}: ${rawPct}`);
    }

    ownershipEdges.push({
      id: rec.id,
      child_id: childId,
      parent_id: parentId,
      pct,
      pct_known: pct !== null,
      source: "C4ADS Long Shadows",
      source_url: `https://www.opensanctions.org/entities/${rec.id}/`,
      snapshot_version: c4adsIndex.version,
    });
    hasParent.add(childId);
    isParent.add(parentId);
  }

  // 3. Identify the 23 roots & construct the 22 documented XPCC organ bridge edges
  const rootIds = Array.from(isParent).filter((id) => !hasParent.has(id));
  if (rootIds.length !== 23) {
    throw new Error(`Expected 23 C4ADS roots, got ${rootIds.length}`);
  }
  if (!rootIds.includes(XPCC_ENTITY_ID)) {
    throw new Error(`Expected XPCC (${XPCC_ENTITY_ID}) among the 23 roots`);
  }

  const organBridges: SeedOrganBridge[] = [];
  for (const rootId of rootIds) {
    const ent = entityMap.get(rootId)!;
    if (!ent.name.startsWith(XPCC_NAME_PREFIX)) {
      throw new Error(`Root ${rootId} (${ent.name}) does not start with ${XPCC_NAME_PREFIX}`);
    }
    ent.is_xpcc_root = true;
    if (rootId === XPCC_ENTITY_ID) continue;

    organBridges.push({
      id: `bridge-${rootId}`,
      root_id: rootId,
      xpcc_id: XPCC_ENTITY_ID,
      basis: "name prefix 新疆生产建设兵团 per C4ADS Long Shadows",
      source: "ClearThread XPCC Division Bridge (per C4ADS Long Shadows)",
      source_url:
        "https://www.cbp.gov/newsroom/national-media-release/cbp-issues-detention-order-cotton-products-made-xinjiang-production",
    });
  }
  if (organBridges.length !== 22) {
    throw new Error(`Expected exactly 22 XPCC organ bridges, got ${organBridges.length}`);
  }

  // 4. Official Lists
  const lists: SeedList[] = [
    {
      id: "DHS_UFLPA",
      name: "DHS UFLPA",
      source_url: sourcesMeta.dhs_uflpa.url,
      fetched_at: sourcesMeta.dhs_uflpa.fetched_at,
      license: sourcesMeta.dhs_uflpa.license,
    },
    {
      id: "CBP_WRO",
      name: "CBP WRO",
      source_url: sourcesMeta.cbp_wro.portal_url,
      fetched_at: sourcesMeta.cbp_wro.fetched_at,
      license: sourcesMeta.cbp_wro.license,
    },
  ];

  // Track unique (entity_id, list_id) edges
  const listedMap = new Map<string, SeedListedOnEdge>();

  function resolveOrCreateListedEntity(
    baseName: string,
    aliases: string[],
    country: string,
    sourceLabel: string,
    idPrefix: string
  ): string {
    const norm = normalizeName(baseName);
    if (
      norm === "xinjiang production and construction" ||
      norm === "xinjiang production and construction corps" ||
      norm === "xinjiang production and construction corps xpcc" ||
      norm === "xinjiang production and construction xpcc"
    ) {
      return XPCC_ENTITY_ID;
    }

    const c4Match = c4adsNormNameMap.get(norm);
    if (c4Match) return c4Match;

    for (const alias of aliases) {
      const aliasMatch = c4adsNormNameMap.get(normalizeName(alias));
      if (aliasMatch) return aliasMatch;
    }

    const existingOfficial = Array.from(entityMap.values()).find(
      (e) =>
        (e.id.startsWith("dhs-uflpa-") || e.id.startsWith("cbp-wro-")) &&
        normalizeName(e.name) === norm
    );
    if (existingOfficial) {
      if (aliases.length > 0) {
        existingOfficial.search_name = buildSearchName([
          existingOfficial.name,
          ...existingOfficial.search_name.split(" | "),
          ...aliases,
        ]);
      }
      return existingOfficial.id;
    }

    const id = deterministicSlugId(idPrefix, norm || baseName);
    entityMap.set(id, {
      id,
      name: baseName,
      name_en: baseName,
      name_pinyin: toPinyin(baseName),
      search_name: buildSearchName([baseName, ...aliases]),
      country,
      address: "",
      sector: "",
      source: sourceLabel,
      is_xpcc_root: false,
    });
    return id;
  }

  // 5. Parse Official DHS UFLPA HTML
  const dhsHtml = fs.readFileSync(path.join(RAW_DIR, "dhs_uflpa_entity_list.html"), "utf8");
  const dhsEntries = parseDhsTableEntries(dhsHtml);
  for (const entry of dhsEntries) {
    const entityId = resolveOrCreateListedEntity(
      entry.baseName,
      entry.aliases,
      "cn",
      "DHS UFLPA Entity List",
      "dhs-uflpa"
    );
    const key = `${entityId}::DHS_UFLPA`;
    const existing = listedMap.get(key);
    if (existing) {
      if (!existing.section.includes(entry.section)) {
        existing.section = `${existing.section}; ${entry.section}`;
      }
    } else {
      listedMap.set(key, {
        entity_id: entityId,
        list_id: "DHS_UFLPA",
        program: "DHS UFLPA",
        section: entry.section,
        effective_date: entry.effectiveDate,
        source_url: sourcesMeta.dhs_uflpa.url,
        fetched_at: sourcesMeta.dhs_uflpa.fetched_at,
      });
    }
  }

  // 6. Parse Official CBP WRO CSV (latin1)
  const cbpCsv = fs.readFileSync(path.join(RAW_DIR, "cbp_wro_findings.csv"), "latin1");
  const cbpEntries = parseCbpWroCsv(cbpCsv);
  for (const entry of cbpEntries) {
    const cleanName = entry.entity.replace(/\s+and its subordinates$/i, "").trim();
    const entityId = resolveOrCreateListedEntity(
      cleanName,
      [],
      entry.countryCode,
      "CBP WRO & Findings",
      "cbp-wro"
    );
    const key = `${entityId}::CBP_WRO`;
    if (!listedMap.has(key)) {
      listedMap.set(key, {
        entity_id: entityId,
        list_id: "CBP_WRO",
        program: `CBP ${entry.wroOrFinding}`,
        section: entry.merchandise,
        effective_date: entry.effectiveDate,
        source_url: entry.pressRelease || sourcesMeta.cbp_wro.portal_url,
        fetched_at: sourcesMeta.cbp_wro.fetched_at,
      });
    }
  }

  // Deterministic ordering
  const entities = Array.from(entityMap.values()).sort((a, b) => a.id.localeCompare(b.id));
  ownershipEdges.sort((a, b) => a.id.localeCompare(b.id));
  organBridges.sort((a, b) => a.id.localeCompare(b.id));
  const listedOnEdges = Array.from(listedMap.values()).sort((a, b) =>
    `${a.entity_id}:${a.list_id}`.localeCompare(`${b.entity_id}:${b.list_id}`)
  );

  const meta: SeedMeta = {
    id: "clearthread-meta",
    uflpa_fetched_at: sourcesMeta.dhs_uflpa.fetched_at,
    wro_fetched_at: sourcesMeta.cbp_wro.fetched_at,
    wro_dataset_updated_at: sourcesMeta.cbp_wro.dataset_updated_at,
    c4ads_version: c4adsIndex.version,
    c4ads_updated_at: c4adsIndex.updated_at,
    entity_count: entities.length,
    ownership_edge_count: ownershipEdges.length,
    organ_bridge_count: organBridges.length,
    listed_edge_count: listedOnEdges.length,
  };

  return {
    meta,
    lists,
    entities,
    ownershipEdges,
    organBridges,
    listedOnEdges,
  };
}

function main(): void {
  fs.mkdirSync(STORE_DIR, { recursive: true });
  fs.mkdirSync(WEB_PUBLIC_DIR, { recursive: true });

  const payload = buildSeedPayload();
  const seedJson = JSON.stringify(payload);
  const seedSha256 = crypto.createHash("sha256").update(seedJson).digest("hex");

  const seedPath = path.join(WEB_PUBLIC_DIR, "seed.json");
  const shaPath = path.join(WEB_PUBLIC_DIR, "seed.sha256");
  fs.writeFileSync(seedPath, seedJson, "utf8");
  fs.writeFileSync(shaPath, `${seedSha256}  seed.json\n`, "utf8");

  const rlPath = path.join(STORE_DIR, "clearthread.rl");
  if (fs.existsSync(rlPath)) {
    fs.unlinkSync(rlPath);
  }

  const db = Database.open(rlPath);
  const conn = db.connect();
  const seedMs = seedNodeConnection(conn, payload);

  // Pre-seed the default synthetic 3-PO demo batch (`po-batch.csv`, with SUP-JINAN confirmed)
  // so read-only MCP (`relate serve -d store/clearthread.rl --mcp stdio --read-only`) and
  // direct `relate -d store/clearthread.rl` queries can inspect both public entities and POs out of the box.
  const demoCsv = fs.readFileSync(
    path.join(ROOT, "data", "sample-boms", "po-batch.csv"),
    "utf8"
  );
  const demoBatch = buildBomGraphBatch(parseBomCsv(demoCsv), payload.entities, {
    confirmedPairs: [{ supplierId: "SUP-JINAN", entityId: "NK-2SNXYZD85AWv2cZMoyTRhW" }],
  });
  loadBomBatch(createNodeRunner(conn), demoBatch);

  db.checkpoint();

  const counts = conn
    .query(
      `MATCH (e:LegalEntity) WITH count(e) AS entities
       MATCH ()-[o:OWNED_BY]->() WITH entities, count(o) AS owned_by
       MATCH ()-[b:SUBORDINATE_ORGAN_OF]->() WITH entities, owned_by, count(b) AS organ_bridges
       MATCH ()-[l:LISTED_ON]->() WITH entities, owned_by, organ_bridges, count(l) AS listed_on
       MATCH (po:PurchaseOrder) RETURN entities, owned_by, organ_bridges, listed_on, count(po) AS demo_pos`
    )
    .single();

  const manifest = {
    seed_sha256: seedSha256,
    seed_bytes: Buffer.byteLength(seedJson, "utf8"),
    rl_bytes: fs.statSync(rlPath).size,
    node_seed_ms: Number(seedMs.toFixed(1)),
    meta: payload.meta,
    verified_counts: counts,
  };
  fs.writeFileSync(
    path.join(STORE_DIR, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
    "utf8"
  );

  console.log("ClearThread store build complete:");
  console.log(JSON.stringify(manifest, null, 2));
}

main();
