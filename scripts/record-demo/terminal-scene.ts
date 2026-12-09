import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface RealCliOutputs {
  relateTraceCmd: string;
  relateTraceOut: string;
  vaultCmd: string;
  vaultOut: string;
  mcpCmd: string;
  mcpOut: string;
}

/**
 * Command line as HTML: flags and paths never wrap inside themselves (a break after "--" or in
 * "./case-vault-out" would not retype as a valid command); only the quoted Cypher may wrap.
 */
function cmdHtml(cmd: string): string {
  return (cmd.match(/"[^"]*"|\S+/g) ?? [])
    .map((tok) =>
      tok.startsWith('"')
        ? escapeHtml(tok)
        : `<span style="white-space:nowrap">${escapeHtml(tok)}</span>`
    )
    .join(" ");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Executes the real Relate CLI, Markdown Vault export + Relate vault query,
 * and read-only MCP stdio handshake so Scene 5 displays 100% authentic outputs.
 */
export function captureRealCliOutputs(rootDir: string, workDir: string): RealCliOutputs {
  // The vault is written to <workDir>/case-vault-out and queried from workDir, so the commands
  // shown on screen below are exactly the commands that produce the output shown under them.
  const vaultDir = path.join(workDir, "case-vault-out");
  fs.rmSync(vaultDir, { recursive: true, force: true });

  const traceCypher =
    "MATCH (po:PurchaseOrder {id: 'PO-CT-2041'})-[:FOR_STYLE|USES|SOURCED_FROM|MADE_FROM|PRODUCED_BY]->{1,6}(s:Supplier)-[:CANDIDATE_MATCH {confirmed:true}]->(e:LegalEntity) MATCH p=(e)-[:OWNED_BY|SUBORDINATE_ORGAN_OF]->{0,7}(top:LegalEntity) MATCH (top)-[:LISTED_ON]->(l:List) RETURN po.id AS po, s.raw_name AS supplier, length(p) AS hops, round(reduce(x=1.0,r IN relationships(p)|x*coalesce(r.pct,1.0))*10000)/100 AS stake_pct, l.name AS list ORDER BY list";
  const relateTraceArgs = ["--mode", "table", "-d", "store/clearthread.rl", "--read-only", traceCypher];
  const relateTraceCmd = `relate ${relateTraceArgs.slice(0, -1).join(" ")} "${traceCypher}"`;

  const relateTraceOut = execFileSync("relate", relateTraceArgs, {
    cwd: rootDir,
    encoding: "utf8",
  }).trim();

  // Generate Relate Markdown Vault via CLI, then query it natively via `relate --snapshot-format markdown`
  execFileSync(
    process.execPath,
    [
      path.join(rootDir, "bin", "clearthread.mjs"),
      "screen",
      path.join(rootDir, "data", "sample-boms", "po-batch.csv"),
      "--confirm-top",
      "--export-vault",
      vaultDir,
    ],
    { cwd: rootDir, encoding: "utf8" }
  );

  const vaultCypher =
    "MATCH (po:PurchaseOrder) RETURN po.name AS po, po.check_a_verdict AS check_a, po.check_b_status AS check_b, po.unexplained_kg AS gap_kg ORDER BY po";
  const vaultQueryArgs = [
    "--mode",
    "table",
    "--snapshot-format",
    "markdown",
    "--markdown-body-properties",
    "body",
    "-d",
    "./case-vault-out",
    vaultCypher,
  ];
  const vaultCmd = `npx clearthread screen data/sample-boms/po-batch.csv --confirm-top --export-vault ./case-vault-out && relate ${vaultQueryArgs.slice(0, -1).join(" ")} "${vaultCypher}"`;

  const vaultOut = execFileSync("relate", vaultQueryArgs, {
    cwd: workDir,
    encoding: "utf8",
  }).trim();

  const mcpCmd =
    'relate serve --database store/clearthread.rl --mcp stdio --read-only';
  const mcpInitPayload =
    '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"clearthread-demo","version":"1.0"}}}\n';

  const mcpOut = execFileSync(
    "relate",
    [
      "serve",
      "--database",
      path.join(rootDir, "store", "clearthread.rl"),
      "--mcp",
      "stdio",
      "--read-only",
    ],
    { cwd: rootDir, input: mcpInitPayload, encoding: "utf8" }
  ).trim();

  return {
    relateTraceCmd,
    relateTraceOut,
    vaultCmd,
    vaultOut,
    mcpCmd,
    mcpOut,
  };
}

/**
 * Generates an animated 1920x1080 HTML page that reveals the real CLI/Vault/MCP blocks
 * during Beat 5a and cross-fades cleanly into the Closing Card during Beat 5b.
 */
export function buildScene5Html(
  outputs: RealCliOutputs,
  beat5aDurationMs: number,
  beat5bDurationMs: number
): string {
  const step1At = 200;
  const step2At = Math.round(beat5aDurationMs * 0.28);
  const step3At = Math.round(beat5aDurationMs * 0.56);
  const outroAt = Math.round(beat5aDurationMs + 150);
  const totalMs = Math.round(beat5aDurationMs + beat5bDurationMs);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    width: 1920px;
    height: 1080px;
    overflow: hidden;
    background: #0b1117;
    color: #e6edf3;
    font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
  }
  .stage {
    position: relative;
    width: 1920px;
    height: 1080px;
    padding: 44px 68px 110px;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .stage-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .stage-title {
    font-size: 30px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: #f8fafc;
  }
  .stage-badge {
    background: #132a33;
    border: 1px solid #266073;
    color: #7dd3fc;
    padding: 8px 18px;
    border-radius: 999px;
    font-size: 18px;
    font-weight: 600;
  }
  .terminal-win {
    flex: 1;
    background: #111822;
    border: 1px solid #263244;
    border-radius: 16px;
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .titlebar {
    height: 44px;
    background: #182230;
    border-bottom: 1px solid #263244;
    padding: 0 18px;
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 15px;
    color: #94a3b8;
  }
  .dot { width: 12px; height: 12px; border-radius: 50%; }
  .dot-r { background: #ef4444; }
  .dot-y { background: #f59e0b; }
  .dot-g { background: #10b981; }
  .term-body {
    padding: 24px 30px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 18px;
    line-height: 1.42;
    display: grid;
    gap: 18px;
    align-content: start;
  }
  .block {
    opacity: 0;
    transform: translateY(10px);
    transition: opacity 0.38s ease, transform 0.38s ease;
    border-left: 3px solid #0f4c5c;
    padding-left: 16px;
  }
  .block.visible {
    opacity: 1;
    transform: translateY(0);
  }
  .cmd-label {
    font-family: ui-sans-serif, system-ui, sans-serif;
    font-size: 13px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #38bdf8;
    margin-bottom: 4px;
  }
  .cmd {
    color: #86efac;
    font-weight: 600;
    white-space: pre-wrap;
    word-break: break-word;
    margin-bottom: 6px;
  }
  .out {
    margin: 0;
    color: #e2e8f0;
    white-space: pre-wrap;
    word-break: break-word;
    font-size: 16px;
  }
  .outro {
    position: absolute;
    inset: 0;
    background: radial-gradient(circle at 30% 25%, #123642 0%, #0b1117 65%);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 64px 96px 120px;
    gap: 22px;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.45s ease;
  }
  .outro.visible {
    opacity: 1;
  }
  .outro h1 {
    margin: 0;
    font-size: 86px;
    letter-spacing: -0.03em;
    color: #ffffff;
  }
  .outro p.sub {
    margin: 0;
    font-size: 36px;
    color: #7dd3fc;
    font-weight: 600;
  }
  .pill-row {
    display: flex;
    gap: 14px;
    flex-wrap: wrap;
    justify-content: center;
    margin-top: 8px;
  }
  .pill {
    padding: 10px 22px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(125, 211, 252, 0.35);
    font-size: 20px;
    color: #e2e8f0;
  }
  .links-card {
    margin-top: 12px;
    background: rgba(15, 23, 42, 0.85);
    border: 1px solid #266073;
    border-radius: 14px;
    padding: 20px 34px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 24px;
    line-height: 1.7;
    color: #f8fafc;
  }
</style>
</head>
<body>
  <div class="stage">
    <div class="stage-header">
      <div class="stage-title">Same Embedded Relate Graph — Terminal, Markdown Vault &amp; MCP</div>
      <div class="stage-badge">store/clearthread.rl (3,032 entities · 2,891 equity edges · 22 XPCC bridges)</div>
    </div>

    <div class="terminal-win">
      <div class="titlebar">
        <span class="dot dot-r"></span>
        <span class="dot dot-y"></span>
        <span class="dot dot-g"></span>
        <span>zsh — clearthread (Relate v1.5.0)</span>
      </div>
      <div class="term-body">
        <div id="b1" class="block">
          <div class="cmd-label">1. Direct Single-File .rl QPP Query (6 Hops -&gt; XPCC, 26.01% Stake)</div>
          <div class="cmd">$ ${cmdHtml(outputs.relateTraceCmd)}</div>
          <pre class="out">${escapeHtml(outputs.relateTraceOut)}</pre>
        </div>

        <div id="b2" class="block">
          <div class="cmd-label">2. Native Relate Markdown Vault Export &amp; Query</div>
          <div class="cmd">$ ${cmdHtml(outputs.vaultCmd)}</div>
          <pre class="out">${escapeHtml(outputs.vaultOut)}</pre>
        </div>

        <div id="b3" class="block">
          <div class="cmd-label">3. Built-in Read-Only MCP Server (.mcp.json)</div>
          <div class="cmd">$ ${cmdHtml(outputs.mcpCmd)}</div>
          <pre class="out">${escapeHtml(outputs.mcpOut)}</pre>
        </div>
      </div>
    </div>

    <div id="outro" class="outro">
      <h1>ClearThread</h1>
      <p class="sub">Zero-Cloud UFLPA Triage on Relate by Neo4j</p>
      <div class="pill-row">
        <span class="pill">Single-File .rl Store</span>
        <span class="pill">:memory: WASM Worker</span>
        <span class="pill">Relate Markdown Vault</span>
        <span class="pill">Read-Only MCP</span>
      </div>
      <div class="links-card">
        <div>Live App: https://clearthread-eta.vercel.app/</div>
        <div>GitHub: &nbsp;&nbsp;https://github.com/dileepab/clearthread</div>
      </div>
    </div>
  </div>

  <script>
    window.__scene5Done = false;
    setTimeout(() => document.getElementById("b1").classList.add("visible"), ${step1At});
    setTimeout(() => document.getElementById("b2").classList.add("visible"), ${step2At});
    setTimeout(() => document.getElementById("b3").classList.add("visible"), ${step3At});
    setTimeout(() => document.getElementById("outro").classList.add("visible"), ${outroAt});
    setTimeout(() => { window.__scene5Done = true; }, ${totalMs});
  </script>
</body>
</html>`;
}
