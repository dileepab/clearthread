import fs from "node:fs";
import path from "node:path";
import type { PoTriageReport, SeedMeta } from "./types.js";

function sanitizeSlug(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]+/g, "_");
}

function writeMarkdownNote(
  dir: string,
  filename: string,
  frontmatter: Record<string, string | number | boolean>,
  body: string
): void {
  const fmLines = Object.entries(frontmatter).map(([k, v]) =>
    typeof v === "string" ? `${k}: "${v.replace(/"/g, '\\"')}"` : `${k}: ${v}`
  );
  const content = `---\n${fmLines.join("\n")}\n---\n\n${body.trim()}\n`;
  fs.writeFileSync(path.join(dir, filename), content, "utf8");
}

/**
 * P1 Markdown Case-File Export: writes a git-diffable, Obsidian-readable Relate markdown vault
 * representing the PO investigation, suppliers, lots, and real C4ADS/XPCC ownership path.
 */
export function exportInvestigationVault(
  outDir: string,
  reports: PoTriageReport[],
  meta: SeedMeta
): { dir: string; filesWritten: string[] } {
  fs.mkdirSync(outDir, { recursive: true });
  const filesWritten: string[] = [];

  writeMarkdownNote(
    outDir,
    "README.md",
    {
      case_tool: "ClearThread v3.1",
      uflpa_fetched_at: meta.uflpa_fetched_at,
      wro_fetched_at: meta.wro_fetched_at,
      c4ads_version: meta.c4ads_version,
      po_count: reports.length,
    },
    [
      "# ClearThread UFLPA Pre-Shipment Triage Vault",
      "",
      "> **Disclaimer:** Triage aid over dated public snapshots. Not a legal determination.",
      "",
      "## Purchase Orders",
      ...reports.map(
        (r) =>
          `- [[${sanitizeSlug(r.po_id)}]] — Check A: \`${r.check_a_verdict}\`, Check B: \`${r.check_b_status}\` (${r.total_unexplained_kg} kg gap)`
      ),
    ].join("\n")
  );
  filesWritten.push("README.md");

  for (const r of reports) {
    const poFile = `${sanitizeSlug(r.po_id)}.md`;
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
          `- [[${sanitizeSlug(s.supplier_id)}]] (${s.supplier_name}, \`${s.supplier_country}\`)`
      ),
      "",
      "## Quantity Reconciliation Lots",
      ...r.reconciliation_lots.map(
        (l) =>
          `- \`${l.lot_id}\` (${l.stage}/${l.process_type}): out=${l.kg_out} kg, yield=${l.process_yield}, required=${l.required_input_kg} kg, declared=${l.declared_input_kg} kg, gap=${l.unexplained_kg} kg -> **${l.status}**`
      ),
    ];

    if (r.exposure_paths.length > 0) {
      bodyLines.push("", "## Confirmed Ownership Exposure Paths");
      for (const p of r.exposure_paths) {
        const pct = (p.effective_stake * 100).toFixed(2);
        bodyLines.push(
          `- **${p.list_name}** via [[${sanitizeSlug(p.matched_entity_id)}]] -> [[${sanitizeSlug(p.listed_entity_id)}]] (${p.equity_hops} equity hops, ${p.organ_bridges} derived organ bridge, effective stake ~${pct}%)`
        );
      }
    }

    writeMarkdownNote(
      outDir,
      poFile,
      {
        label: "PurchaseOrder",
        id: r.po_id,
        check_a_verdict: r.check_a_verdict,
        check_b_status: r.check_b_status,
        synthetic: true,
      },
      bodyLines.join("\n")
    );
    filesWritten.push(poFile);

    for (const s of r.suppliers) {
      const supFile = `${sanitizeSlug(s.supplier_id)}.md`;
      if (!filesWritten.includes(supFile)) {
        writeMarkdownNote(
          outDir,
          supFile,
          {
            label: "Supplier",
            id: s.supplier_id,
            raw_name: s.supplier_name,
            country: s.supplier_country,
            synthetic: true,
          },
          `# ${s.supplier_name}\n\n- Lots: ${s.lot_ids.join(", ")}\n- Stages: ${s.stages.join(", ")}`
        );
        filesWritten.push(supFile);
      }
    }

    for (const p of r.exposure_paths) {
      for (const hop of p.hops) {
        for (const node of [hop.from, hop.to]) {
          const entFile = `${sanitizeSlug(node.id)}.md`;
          if (!filesWritten.includes(entFile)) {
            writeMarkdownNote(
              outDir,
              entFile,
              {
                label: "LegalEntity",
                id: node.id,
                name: node.name,
                name_pinyin: node.name_pinyin,
                is_xpcc_root: node.is_xpcc_root,
              },
              [
                `# ${node.name}`,
                "",
                node.name_en ? `- **English:** ${node.name_en}` : "",
                node.name_pinyin ? `- **Pinyin:** ${node.name_pinyin}` : "",
                node.address ? `- **Address:** ${node.address}` : "",
                `- **Connected Hop:** [[${sanitizeSlug(hop.from.id)}]] --(${hop.edge.type}, pct=${hop.edge.pct ?? "unknown"}, derived=${hop.edge.derived})--> [[${sanitizeSlug(hop.to.id)}]]`,
                `- **Source:** ${hop.edge.source_url}`,
              ]
                .filter(Boolean)
                .join("\n")
            );
            filesWritten.push(entFile);
          }
        }
      }
    }
  }

  return { dir: outDir, filesWritten };
}
