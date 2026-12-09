import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "@relate/relate";
import { buildBomGraphBatch, parseBomCsv } from "../domain/bom.js";
import {
  createNodeRunner,
  evaluateAllPos,
  formatEffectiveStake,
  formatEquityPct,
  groupExposurePaths,
  loadBomBatch,
  runWhatIfSupplierSwap,
  screenSingleSupplier,
} from "../domain/engine.js";
import { DEFAULT_YIELD_CONFIG } from "../domain/reconcile.js";
import type { SeedPayload, YieldConfig } from "../domain/types.js";
import { exportInvestigationVault } from "../domain/vault-export.js";

function printHelp(): void {
  console.log(`
ClearThread CLI — Offline UFLPA Forced-Labour & Quantity Reconciliation Triage

Usage:
  clearthread screen <bom.csv> [options]
  clearthread lookup "<supplier name or entity id>" [options]

Options:
  --store <path>          Relate .rl store path (default: store/clearthread.rl)
  --seed <path>           Seed JSON path for entity matching (default: web/public/seed.json)
  --confirm-top           Confirm the top candidate for every supplier (demo/testing; in real use a person confirms each match)
  --confirm <supId=entId> Confirm a specific supplier->entity match (repeatable)
  --carded-yield <num>    Carded spinning yield (default: ${DEFAULT_YIELD_CONFIG.carded})
  --combed-yield <num>    Combed spinning yield (default: ${DEFAULT_YIELD_CONFIG.combed})
  --what-if <po:lot:name> Simulate counterfactual supplier swap via Relate begin/rollback
  --export-vault <dir>    Export investigation as a Relate Markdown Vault (Obsidian-compatible);
                          <dir> must be new, empty or an earlier ClearThread vault (it is replaced)
  --json                  Output structured JSON report
  -h, --help              Show this help
`);
}

function parseArgs(argv: string[]): {
  command: string;
  csvPath?: string;
  rawTarget?: string;
  storePath: string;
  seedPath: string;
  confirmTop: boolean;
  confirmedPairs: Array<{ supplierId: string; entityId: string }>;
  yieldConfig: YieldConfig;
  whatIf?: { poId: string; lotId: string; replacementName: string };
  exportVaultDir?: string;
  json: boolean;
} {
  const args = [...argv];
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    printHelp();
    process.exit(0);
  }

  const command = args.shift()!;
  let csvPath: string | undefined;
  let rawTarget: string | undefined;
  let storePath = path.join(process.cwd(), "store", "clearthread.rl");
  let seedPath = path.join(process.cwd(), "web", "public", "seed.json");
  let confirmTop = false;
  const confirmedPairs: Array<{ supplierId: string; entityId: string }> = [];
  const yieldConfig: YieldConfig = { ...DEFAULT_YIELD_CONFIG };
  let whatIf: { poId: string; lotId: string; replacementName: string } | undefined;
  let exportVaultDir: string | undefined;
  let json = false;

  while (args.length > 0) {
    const tok = args.shift()!;
    if (tok === "--store") storePath = path.resolve(args.shift() ?? "");
    else if (tok === "--seed") seedPath = path.resolve(args.shift() ?? "");
    else if (tok === "--confirm-top") confirmTop = true;
    else if (tok === "--confirm") {
      const pair = args.shift() ?? "";
      const [supplierId, entityId] = pair.split("=");
      if (!supplierId || !entityId) {
        throw new Error(`Invalid --confirm value "${pair}"; expected supplierId=entityId`);
      }
      confirmedPairs.push({ supplierId, entityId });
    } else if (tok === "--carded-yield") {
      const val = Number(args.shift());
      if (!Number.isFinite(val) || val <= 0 || val > 1) {
        throw new Error("Invalid --carded-yield; expected number in (0, 1]");
      }
      yieldConfig.carded = val;
    } else if (tok === "--combed-yield") {
      const val = Number(args.shift());
      if (!Number.isFinite(val) || val <= 0 || val > 1) {
        throw new Error("Invalid --combed-yield; expected number in (0, 1]");
      }
      yieldConfig.combed = val;
    } else if (tok === "--what-if") {
      const spec = args.shift() ?? "";
      const [poId, lotId, ...rest] = spec.split(":");
      const replacementName = rest.join(":");
      if (!poId || !lotId || !replacementName) {
        throw new Error(
          `Invalid --what-if "${spec}"; expected PO_ID:LOT_ID:ReplacementSupplierName`
        );
      }
      whatIf = { poId, lotId, replacementName };
    } else if (tok === "--export-vault") {
      const dir = args.shift();
      if (!dir || dir.startsWith("-")) {
        throw new Error("--export-vault needs a folder path, e.g. --export-vault ./case-vault-out");
      }
      exportVaultDir = path.resolve(dir);
    } else if (tok === "--json") {
      json = true;
    } else if (!tok.startsWith("-") && !csvPath) {
      rawTarget = tok;
      csvPath = path.resolve(tok);
    } else {
      throw new Error(`Unknown argument: ${tok}`);
    }
  }

  return {
    command,
    csvPath,
    rawTarget,
    storePath,
    seedPath,
    confirmTop,
    confirmedPairs,
    yieldConfig,
    whatIf,
    exportVaultDir,
    json,
  };
}

/**
 * Opens a Relate store and explains the most likely open failure for someone following the README:
 * relate CLI v1.6.0+ upgrades a store in place when it opens it without --read-only, and the pinned
 * @relate/relate@1.5.0 then fails to open it with a bare "internal error" (no detail is exposed).
 */
function openStore(storePath: string, options?: { readOnly?: boolean }): Database {
  try {
    return Database.open(storePath, options);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Could not open the Relate store (${message}).\n` +
        "If a relate CLI v1.6.0 or newer opened store/clearthread.rl without --read-only, it upgraded the file " +
        "in place to a snapshot format @relate/relate@1.5.0 cannot read.\n" +
        "Restore the committed copy with: git checkout store/clearthread.rl",
      { cause: err }
    );
  }
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.command !== "screen" && opts.command !== "lookup") {
    throw new Error(`Unsupported command "${opts.command}". Run "clearthread --help".`);
  }
  if (!fs.existsSync(opts.storePath)) {
    throw new Error(`Relate store not found: ${opts.storePath}`);
  }
  if (!fs.existsSync(opts.seedPath)) {
    throw new Error(`Seed JSON not found: ${opts.seedPath}`);
  }

  const seedPayload = JSON.parse(fs.readFileSync(opts.seedPath, "utf8")) as SeedPayload;

  if (opts.command === "lookup") {
    const queryArg = (opts.rawTarget ?? "").trim();
    if (!queryArg) {
      throw new Error('Missing "<supplier name>" argument for lookup.');
    }
    const db = openStore(opts.storePath, { readOnly: true });
    const conn = db.connect();
    const runner = createNodeRunner(conn);
    const res = screenSingleSupplier(runner, seedPayload.entities, queryArg);
    if (opts.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    console.log(`ClearThread Single-Supplier Lookup: "${res.query}" (${res.elapsed_ms} ms)`);
    if (res.candidates.length === 0) {
      console.log("  Verdict: CLEAR (0 matching UFLPA / C4ADS entities above threshold)");
      return;
    }
    for (const c of res.candidates) {
      console.log(
        `  Candidate: ${c.entity_name} (${c.entity_id}) [score=${c.score}, method=${c.method}] => ${c.verdict}`
      );
      const grouped = groupExposurePaths(c.exposure_paths);
      if (grouped.length > 0) {
        console.log(
          `    Ownership Paths (${grouped.length} distinct path${grouped.length > 1 ? "s" : ""}):`
        );
        grouped.forEach((g, idx) => {
          const p = g.primary;
          const stakeStr = formatEffectiveStake(p.effective_stake, p.undisclosed_hops, {
            ascii: true,
          });
          console.log(
            `      Route ${idx + 1}/${grouped.length} [${g.listNames.join(" + ")}]: ${p.matched_entity_name} -> ${p.listed_entity_name} | equity_hops=${p.equity_hops}, organ_bridges=${p.organ_bridges}, effective_stake ${p.undisclosed_hops > 0 ? stakeStr : `= ${stakeStr}`}`
          );
          for (const hop of p.hops) {
            const label = hop.edge.derived
              ? `SUBORDINATE_ORGAN_OF [derived: ${hop.edge.basis ?? "XPCC"}]`
              : `OWNED_BY (${hop.edge.pct !== null ? formatEquityPct(hop.edge.pct) : "pct undisclosed"})`;
            const scopeNote = hop.edge.scope_url ? ` | scope: ${hop.edge.scope_url}` : "";
            console.log(
              `        ${hop.from.name} --[${label}]--> ${hop.to.name} (${hop.edge.source_url}${scopeNote})`
            );
          }
        });
      }
    }
    return;
  }

  if (!opts.csvPath) {
    throw new Error("Missing <bom.csv> argument. Run \"clearthread --help\".");
  }
  if (!fs.existsSync(opts.csvPath)) {
    throw new Error(`BOM CSV not found: ${opts.csvPath}`);
  }
  const csvText = fs.readFileSync(opts.csvPath, "utf8");
  const bomRows = parseBomCsv(csvText);
  const batch = buildBomGraphBatch(bomRows, seedPayload.entities, {
    confirmAll: opts.confirmTop,
    confirmedPairs: opts.confirmedPairs,
  });

  // Work on a temporary copy of the committed .rl store so store/clearthread.rl remains untouched
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearthread-cli-"));
  const tmpRl = path.join(tmpDir, "session.rl");
  fs.copyFileSync(opts.storePath, tmpRl);

  try {
    const db = openStore(tmpRl);
    const conn = db.connect();
    const runner = createNodeRunner(conn);
    loadBomBatch(runner, batch);
    const reports = evaluateAllPos(runner, opts.yieldConfig);

    const whatIfDiff = opts.whatIf
      ? runWhatIfSupplierSwap(runner, {
          poId: opts.whatIf.poId,
          lotId: opts.whatIf.lotId,
          replacementSupplierName: opts.whatIf.replacementName,
          yieldConfig: opts.yieldConfig,
        })
      : null;

    const vaultResult = opts.exportVaultDir
      ? exportInvestigationVault(opts.exportVaultDir, reports, seedPayload.meta)
      : null;

    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            meta: seedPayload.meta,
            reports,
            what_if: whatIfDiff,
            vault: vaultResult,
            disclaimer:
              "Triage aid over dated public snapshots. Not a legal determination.",
          },
          null,
          2
        )
      );
      return;
    }

    console.log("ClearThread — UFLPA Pre-Shipment Triage Report");
    console.log(
      `Snapshots: UFLPA ${seedPayload.meta.uflpa_fetched_at} | CBP WRO ${seedPayload.meta.wro_fetched_at} (data ${seedPayload.meta.wro_dataset_updated_at}) | C4ADS ${seedPayload.meta.c4ads_version}`
    );
    console.log(
      "Disclaimer: Triage aid over dated public snapshots. Not a legal determination.\n"
    );

    for (const r of reports) {
      console.log(
        `[${r.po_id}] ${r.brand} | ${r.qty_pcs} pcs | ${r.shipment_id} -> ${r.dest_market}`
      );
      console.log(
        `  Check A (Ownership Exposure): ${r.check_a_verdict} | Check B (Quantity Reconciliation): ${r.check_b_status}`
      );

      if (r.unconfirmed_candidates.length > 0) {
        console.log("  Candidate Matches Requiring Confirmation (not auto-accused):");
        for (const c of r.unconfirmed_candidates) {
          console.log(
            `    - ${c.supplier_id} "${c.supplier_name}" ~> ${c.entity_name} (${c.entity_id}) [score=${c.score}, method=${c.method}]`
          );
          console.log(
            `      Re-run with --confirm ${c.supplier_id}=${c.entity_id} (or --confirm-top)`
          );
        }
      }

      if (r.exposure_paths.length > 0) {
        const grouped = groupExposurePaths(r.exposure_paths);
        console.log(
          `  Confirmed Exposure Paths (${grouped.length} distinct ownership path${grouped.length > 1 ? "s" : ""}):`
        );
        grouped.forEach((g, idx) => {
          const p = g.primary;
          const stakeStr = formatEffectiveStake(p.effective_stake, p.undisclosed_hops, {
            ascii: true,
          });
          const routeLabel =
            grouped.length > 1 ? `Route ${idx + 1}/${grouped.length} ` : "";
          console.log(
            `    * ${routeLabel}[${g.listNames.join(" + ")}] "${p.supplier_name}" -> ${p.matched_entity_name} -> ${p.listed_entity_name} | equity_hops=${p.equity_hops}, organ_bridges=${p.organ_bridges}, effective_stake ${p.undisclosed_hops > 0 ? stakeStr : `= ${stakeStr}`}`
          );
          for (const hop of p.hops) {
            const label = hop.edge.derived
              ? `SUBORDINATE_ORGAN_OF [derived: ${hop.edge.basis ?? "XPCC"}]`
              : `OWNED_BY (${hop.edge.pct !== null ? formatEquityPct(hop.edge.pct) : "pct undisclosed"})`;
            const scopeNote = hop.edge.scope_url ? ` | scope: ${hop.edge.scope_url}` : "";
            console.log(
              `        ${hop.from.name} --[${label}]--> ${hop.to.name} (${hop.edge.source_url}${scopeNote})`
            );
          }
        });
      }

      if (r.reconciliation_lots.length > 0) {
        console.log("  Check B Quantity Reconciliation Lots:");
        for (const lot of r.reconciliation_lots) {
          console.log(
            `    - ${lot.lot_id} (${lot.stage}/${lot.process_type}, "${lot.origin_claim}"): out=${lot.kg_out} kg @ yield=${lot.process_yield} => required=${lot.required_input_kg} kg vs declared=${lot.declared_input_kg} kg => gap=${lot.unexplained_kg} kg [${lot.status}]`
          );
        }
      }
      console.log("");
    }

    if (whatIfDiff) {
      console.log(
        `[What-If Supplier Swap: ${whatIfDiff.transaction_mode}, rolled_back=${whatIfDiff.rolled_back}]`
      );
      console.log(
        `  Lot ${whatIfDiff.lot_id}: "${whatIfDiff.original_supplier_name}" -> "${whatIfDiff.replacement_supplier_name}"`
      );
      console.log(
        `  Before: Check A=${whatIfDiff.before.check_a_verdict}, Check B=${whatIfDiff.before.check_b_status}`
      );
      console.log(
        `  After:  Check A=${whatIfDiff.after.check_a_verdict}, Check B=${whatIfDiff.after.check_b_status}`
      );
      console.log("");
    }

    if (vaultResult) {
      console.log(
        `[Relate Markdown Vault Export] Wrote ${vaultResult.filesWritten.length} files to ${vaultResult.dir}`
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

try {
  main();
} catch (err) {
  console.error(`clearthread: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
