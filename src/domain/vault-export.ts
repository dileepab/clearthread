import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { formatEffectiveStake, formatEquityPct, groupExposurePaths } from "./engine.js";
import type { PoTriageReport, SeedMeta } from "./types.js";

function sanitizeSlug(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]+/g, "_");
}

type RelLink =
  | string
  | {
      target: string;
      [key: string]: string | number | boolean;
    };

function serializeScalar(val: string | number | boolean): string {
  if (typeof val === "string") {
    return JSON.stringify(val);
  }
  return String(val);
}

function writeVaultEntityNote(
  rootDir: string,
  label: string,
  key: string,
  props: Record<string, string | number | boolean>,
  rels: Record<string, RelLink[]>,
  body: string
): string {
  const labelDir = path.join(rootDir, label);
  fs.mkdirSync(labelDir, { recursive: true });

  const lines: string[] = ["---", `type: ${label}`, `name: ${serializeScalar(key)}`];

  for (const [k, v] of Object.entries(props)) {
    if (k === "type" || k === "name") continue;
    lines.push(`${k}: ${serializeScalar(v)}`);
  }

  for (const [relType, items] of Object.entries(rels)) {
    if (items.length === 0) continue;
    lines.push(`${relType}:`);
    for (const item of items) {
      if (typeof item === "string") {
        lines.push(`  - ${serializeScalar(item)}`);
      } else {
        const entries = Object.entries(item).filter(([rk]) => rk !== "target");
        if (entries.length === 0) {
          lines.push(`  - ${serializeScalar(item.target)}`);
        } else {
          const [firstKey, firstVal] = entries[0];
          lines.push(`  - ${firstKey}: ${serializeScalar(firstVal)}`);
          for (const [rk, rv] of entries.slice(1)) {
            lines.push(`    ${rk}: ${serializeScalar(rv)}`);
          }
          lines.push(`    target: ${serializeScalar(item.target)}`);
        }
      }
    }
  }

  lines.push("---", "", body.trim(), "");
  const relPath = path.posix.join(label, `${key}.md`);
  fs.writeFileSync(path.join(labelDir, `${key}.md`), lines.join("\n"), "utf8");
  return relPath;
}

function writeLabelIndex(rootDir: string, label: string, keys: string[]): string {
  const labelDir = path.join(rootDir, label);
  fs.mkdirSync(labelDir, { recursive: true });
  const sorted = [...keys].sort((a, b) => a.localeCompare(b));
  const content = [
    `# ${label}`,
    "",
    ...sorted.map((k) => `- [[${label}/${k}]]`),
    "",
  ].join("\n");
  fs.writeFileSync(path.join(labelDir, "index.md"), content, "utf8");
  return path.posix.join(label, "index.md");
}

/** Real path of p; for a path that does not exist yet, the real path of its nearest existing parent. */
function canonicalPath(p: string): string {
  let existing = path.resolve(p);
  const rest: string[] = [];
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    rest.unshift(path.basename(existing));
    existing = parent;
  }
  let real = existing;
  try {
    real = fs.realpathSync.native(existing);
  } catch {
    // keep the resolved path
  }
  return path.join(real, ...rest);
}

/**
 * The export replaces its target folder, so only allow a new or empty folder, or one that
 * already holds a ClearThread vault. Never the filesystem root, the home folder, the current
 * folder or any folder that contains it.
 */
export function assertSafeVaultDir(outDir: string): void {
  // Compare real on-disk paths, so other spellings of the same folder (different letter case on
  // macOS, /tmp vs /private/tmp, symlinks) cannot get past the checks.
  const target = canonicalPath(outDir);
  const cwd = canonicalPath(process.cwd());
  const forbidden = [path.parse(target).root, os.homedir()].map(canonicalPath);
  const containsCwd = cwd === target || cwd.startsWith(target + path.sep);
  if (forbidden.includes(target) || containsCwd) {
    throw new Error(
      `Refusing to export the vault into ${target}: the export replaces that folder. Choose a new folder such as ./case-vault-out.`
    );
  }
  if (!fs.existsSync(target)) return;
  if (!fs.statSync(target).isDirectory()) {
    throw new Error(`Refusing to export the vault into ${target}: it is a file, not a folder.`);
  }
  const entries = fs.readdirSync(target).filter((name) => name !== ".DS_Store");
  if (entries.length === 0) return;
  const readme = path.join(target, "README.md");
  // relate rewrites the front matter on any write to the vault and drops the quotes.
  const isClearThreadVault =
    fs.existsSync(readme) && /^case_tool:\s*"?ClearThread\b/m.test(fs.readFileSync(readme, "utf8"));
  if (!isClearThreadVault) {
    throw new Error(
      `Refusing to export the vault into ${target}: the folder is not empty and does not hold an earlier ClearThread vault. Choose a new or empty folder.`
    );
  }
}

/**
 * Exports a genuine Relate Markdown-Vault store (`--snapshot-format markdown --markdown-body-properties body`)
 * that is simultaneously git-diffable, Obsidian-readable, and directly queryable via `relate -d <dir>`.
 */
export function exportInvestigationVault(
  outDir: string,
  reports: PoTriageReport[],
  meta: SeedMeta
): { dir: string; filesWritten: string[] } {
  assertSafeVaultDir(outDir);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const filesWritten: string[] = [];

  const rootReadmeLines = [
    "---",
    "type: Vault",
    'name: "README"',
    'case_tool: "ClearThread"',
    `uflpa_fetched_at: ${serializeScalar(meta.uflpa_fetched_at)}`,
    `wro_fetched_at: ${serializeScalar(meta.wro_fetched_at)}`,
    `c4ads_version: ${serializeScalar(meta.c4ads_version)}`,
    `po_count: ${reports.length}`,
    "---",
    "",
    "# ClearThread UFLPA Pre-Shipment Triage Vault",
    "",
    "> **Disclaimer:** Triage aid over dated public snapshots. Not a legal determination.",
    "",
    "Open directly as a Relate Markdown Vault (run inside this folder):",
    "```bash",
    `relate --snapshot-format markdown --markdown-body-properties body -d . "MATCH (po:PurchaseOrder) RETURN po.name, po.check_a_verdict, po.check_b_status"`,
    "```",
    "",
    "## Purchase Orders",
    ...reports.map(
      (r) =>
        `- [[PurchaseOrder/${sanitizeSlug(r.po_id)}]] — Check A: \`${r.check_a_verdict}\`, Check B: \`${r.check_b_status}\` (${r.total_unexplained_kg} kg gap)`
    ),
    "",
  ];
  fs.writeFileSync(path.join(outDir, "README.md"), rootReadmeLines.join("\n"), "utf8");
  filesWritten.push("README.md");

  const poKeys = new Set<string>();
  const supplierData = new Map<
    string,
    {
      raw_name: string;
      country: string;
      lot_ids: string[];
      stages: string[];
      confirmedTargets: Map<string, { target: string; list_name: string; effective_stake: number }>;
    }
  >();
  const lotData = new Map<
    string,
    PoTriageReport["reconciliation_lots"][number]
  >();
  const entityData = new Map<
    string,
    {
      entity_id: string;
      display_name: string;
      name_en: string;
      name_pinyin: string;
      address: string;
      is_xpcc_root: boolean;
      ownedBy: Map<string, { target: string; pct: number | null; source: string; source_url: string }>;
      organOf: Map<string, { target: string; derived: boolean; basis: string; source_url: string; scope_url?: string }>;
    }
  >();

  const ensureEntity = (node: {
    id: string;
    name: string;
    name_en: string;
    name_pinyin: string;
    address: string;
    is_xpcc_root: boolean;
  }): string => {
    const key = sanitizeSlug(node.id);
    if (!entityData.has(key)) {
      entityData.set(key, {
        entity_id: node.id,
        display_name: node.name,
        name_en: node.name_en,
        name_pinyin: node.name_pinyin,
        address: node.address,
        is_xpcc_root: node.is_xpcc_root,
        ownedBy: new Map(),
        organOf: new Map(),
      });
    }
    return key;
  };

  for (const r of reports) {
    const poKey = sanitizeSlug(r.po_id);
    poKeys.add(poKey);

    for (const s of r.suppliers) {
      const supKey = sanitizeSlug(s.supplier_id);
      if (!supplierData.has(supKey)) {
        supplierData.set(supKey, {
          raw_name: s.supplier_name,
          country: s.supplier_country,
          lot_ids: s.lot_ids,
          stages: s.stages,
          confirmedTargets: new Map(),
        });
      }
    }

    for (const lot of r.reconciliation_lots) {
      lotData.set(sanitizeSlug(lot.lot_id), lot);
    }

    for (const p of r.exposure_paths) {
      const supKey = sanitizeSlug(p.supplier_id);
      const matchedKey = sanitizeSlug(p.matched_entity_id);
      const supEntry = supplierData.get(supKey);
      if (supEntry && !supEntry.confirmedTargets.has(matchedKey)) {
        supEntry.confirmedTargets.set(matchedKey, {
          target: `[[LegalEntity/${matchedKey}]]`,
          list_name: p.list_name,
          effective_stake: Number(p.effective_stake.toFixed(4)),
        });
      }

      if (p.hops.length === 0) {
        ensureEntity({
          id: p.matched_entity_id,
          name: p.matched_entity_name,
          name_en: p.matched_entity_en,
          name_pinyin: p.matched_entity_pinyin,
          address: p.matched_entity_address,
          is_xpcc_root: false,
        });
      }

      for (const hop of p.hops) {
        const fromKey = ensureEntity(hop.from);
        const toKey = ensureEntity(hop.to);
        const fromEntry = entityData.get(fromKey)!;
        if (hop.edge.derived || hop.edge.type === "SUBORDINATE_ORGAN_OF") {
          fromEntry.organOf.set(toKey, {
            target: `[[LegalEntity/${toKey}]]`,
            derived: true,
            basis: hop.edge.basis ?? "XPCC administrative organ",
            source_url: hop.edge.source_url,
            scope_url: hop.edge.scope_url,
          });
        } else {
          fromEntry.ownedBy.set(toKey, {
            target: `[[LegalEntity/${toKey}]]`,
            pct: hop.edge.pct,
            source: hop.edge.source,
            source_url: hop.edge.source_url,
          });
        }
      }
    }

    const bodyLines = [
      `# Purchase Order ${r.po_id}`,
      "",
      `- **Shipment:** ${r.shipment_id} -> ${r.dest_market}`,
      `- **Brand:** ${r.brand} (${r.qty_pcs} pcs)`,
      `- **Check A Verdict:** \`${r.check_a_verdict}\``,
      `- **Check B Status:** \`${r.check_b_status}\` (${r.total_declared_input_kg} kg declared vs ${r.total_required_input_kg} kg required -> ${r.total_unexplained_kg} kg unexplained)`,
      "",
      "## Suppliers",
      ...r.suppliers.map(
        (s) =>
          `- [[Supplier/${sanitizeSlug(s.supplier_id)}]] (${s.supplier_name}, \`${s.supplier_country}\`)`
      ),
      "",
      "## Quantity Reconciliation Lots",
      ...r.reconciliation_lots.map(
        (l) =>
          `- [[Lot/${sanitizeSlug(l.lot_id)}]] (${l.stage}/${l.process_type}): out=${l.kg_out} kg, yield=${l.process_yield}, required=${l.required_input_kg} kg, declared=${l.declared_input_kg} kg, gap=${l.unexplained_kg} kg -> **${l.status}**`
      ),
    ];

    if (r.exposure_paths.length > 0) {
      const grouped = groupExposurePaths(r.exposure_paths);
      bodyLines.push("", "## Confirmed Ownership Exposure Paths");
      for (const g of grouped) {
        const p = g.primary;
        const stakeLabel = formatEffectiveStake(p.effective_stake, p.undisclosed_hops);
        bodyLines.push(
          `- **${g.listNames.join(" + ")}** via [[LegalEntity/${sanitizeSlug(p.matched_entity_id)}]] -> [[LegalEntity/${sanitizeSlug(p.listed_entity_id)}]] (${p.equity_hops} equity hops, ${p.organ_bridges} derived organ bridge, effective stake ${stakeLabel})`
        );
      }
    }

    filesWritten.push(
      writeVaultEntityNote(
        outDir,
        "PurchaseOrder",
        poKey,
        {
          po_id: r.po_id,
          shipment_id: r.shipment_id,
          dest_market: r.dest_market,
          brand: r.brand,
          qty_pcs: r.qty_pcs,
          check_a_verdict: r.check_a_verdict,
          check_b_status: r.check_b_status,
          unexplained_kg: r.total_unexplained_kg,
          synthetic: true,
        },
        {
          HAS_SUPPLIER: r.suppliers.map((s) => `[[Supplier/${sanitizeSlug(s.supplier_id)}]]`),
          RECONCILES_LOT: r.reconciliation_lots.map(
            (l) => `[[Lot/${sanitizeSlug(l.lot_id)}]]`
          ),
        },
        bodyLines.join("\n")
      )
    );
  }

  for (const [lotKey, lot] of lotData.entries()) {
    const supKey = sanitizeSlug(lot.supplier_id);
    filesWritten.push(
      writeVaultEntityNote(
        outDir,
        "Lot",
        lotKey,
        {
          lot_id: lot.lot_id,
          stage: lot.stage,
          process_type: lot.process_type,
          origin_claim: lot.origin_claim,
          kg_out: lot.kg_out,
          process_yield: lot.process_yield,
          required_input_kg: lot.required_input_kg,
          declared_input_kg: lot.declared_input_kg,
          unexplained_kg: lot.unexplained_kg,
          status: lot.status,
          synthetic: true,
        },
        {
          PRODUCED_BY: supplierData.has(supKey) ? [`[[Supplier/${supKey}]]`] : [],
        },
        `# Lot ${lot.lot_id}\n\n- **Supplier:** [[Supplier/${supKey}]] (${lot.supplier_name})\n- **Status:** \`${lot.status}\` (unexplained gap: ${lot.unexplained_kg} kg)`
      )
    );
  }

  for (const [supKey, sup] of supplierData.entries()) {
    filesWritten.push(
      writeVaultEntityNote(
        outDir,
        "Supplier",
        supKey,
        {
          supplier_id: supKey,
          raw_name: sup.raw_name,
          country: sup.country,
          synthetic: true,
        },
        {
          CONFIRMED_MATCH: Array.from(sup.confirmedTargets.values()).map((x) => x.target),
        },
        `# ${sup.raw_name}\n\n- **Country:** \`${sup.country}\`\n- **Lots:** ${sup.lot_ids.join(", ")}\n- **Stages:** ${sup.stages.join(", ")}`
      )
    );
  }

  for (const [entKey, ent] of entityData.entries()) {
    filesWritten.push(
      writeVaultEntityNote(
        outDir,
        "LegalEntity",
        entKey,
        {
          entity_id: ent.entity_id,
          display_name: ent.display_name,
          name_en: ent.name_en,
          name_pinyin: ent.name_pinyin,
          address: ent.address,
          is_xpcc_root: ent.is_xpcc_root,
          ...(ent.organOf.size > 0
            ? {
                derived_organ_bridge: true,
                organ_bridge_basis: Array.from(ent.organOf.values())
                  .map((b) => b.basis)
                  .join("; "),
              }
            : {}),
        },
        {
          OWNED_BY: Array.from(ent.ownedBy.values()).map((x) => x.target),
          SUBORDINATE_ORGAN_OF: Array.from(ent.organOf.values()).map((x) => x.target),
        },
        [
          `# ${ent.display_name}`,
          "",
          ent.name_en ? `- **English:** ${ent.name_en}` : "",
          ent.name_pinyin ? `- **Pinyin:** ${ent.name_pinyin}` : "",
          ent.address ? `- **Address:** ${ent.address}` : "",
          ...Array.from(ent.ownedBy.values()).map(
            (o) =>
              `- **Owned By:** ${o.target} (${o.pct !== null ? formatEquityPct(o.pct) : "undisclosed %"} · [source](${o.source_url}))`
          ),
          ...Array.from(ent.organOf.values()).map(
            (b) =>
              `- **Subordinate Organ Of (DERIVED link: an explicit assumption by ClearThread, not an equity record):** ${b.target} (basis: ${b.basis} · [C4ADS record](${b.source_url})${b.scope_url ? ` · [CBP WRO scope](${b.scope_url})` : ""})`
          ),
        ]
          .filter(Boolean)
          .join("\n")
      )
    );
  }

  if (poKeys.size > 0) {
    filesWritten.push(writeLabelIndex(outDir, "PurchaseOrder", Array.from(poKeys)));
  }
  if (lotData.size > 0) {
    filesWritten.push(writeLabelIndex(outDir, "Lot", Array.from(lotData.keys())));
  }
  if (supplierData.size > 0) {
    filesWritten.push(writeLabelIndex(outDir, "Supplier", Array.from(supplierData.keys())));
  }
  if (entityData.size > 0) {
    filesWritten.push(writeLabelIndex(outDir, "LegalEntity", Array.from(entityData.keys())));
  }

  return { dir: outDir, filesWritten };
}
