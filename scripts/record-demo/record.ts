import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { buildScene5Html, captureRealCliOutputs, type RealCliOutputs } from "./terminal-scene.js";
import { buildNarrationAndSubtitles, type TimedBeat } from "./tts.js";

const ROOT = process.cwd();
const WORK_DIR = path.join(ROOT, ".playwright-temp", "demo-build");
const OUT_DIR = path.join(ROOT, "demo-output");
const DOCS_DIR = path.join(ROOT, "docs");
const PREVIEW_PORT = 4173;
const PREVIEW_URL = `http://127.0.0.1:${PREVIEW_PORT}/`;

const VIEW_W = 1920;
const VIEW_H = 1080;
const SCALE = 1;

function resolveChromiumExecutable(): string | undefined {
  const defaultPath = chromium.executablePath();
  if (fs.existsSync(defaultPath)) {
    return defaultPath;
  }
  const cacheRoot = path.join(os.homedir(), "Library", "Caches", "ms-playwright");
  if (fs.existsSync(cacheRoot)) {
    const dirs = fs
      .readdirSync(cacheRoot)
      .filter((d) => d.startsWith("chromium-"))
      .sort()
      .reverse();
    for (const d of dirs) {
      const candidates = [
        path.join(
          cacheRoot,
          d,
          "chrome-mac-arm64",
          "Google Chrome for Testing.app",
          "Contents",
          "MacOS",
          "Google Chrome for Testing"
        ),
        path.join(
          cacheRoot,
          d,
          "chrome-mac",
          "Google Chrome for Testing.app",
          "Contents",
          "MacOS",
          "Google Chrome for Testing"
        ),
      ];
      for (const c of candidates) {
        if (fs.existsSync(c)) return c;
      }
    }
  }
  return undefined;
}

async function waitForHttpReady(url: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for preview server at ${url}`);
}

function startVitePreview(): ChildProcess {
  return spawn(
    "npx",
    [
      "vite",
      "preview",
      "--config",
      "web/vite.config.ts",
      "--port",
      String(PREVIEW_PORT),
      "--strictPort",
      "--host",
      "127.0.0.1",
    ],
    { cwd: ROOT, stdio: "ignore" }
  );
}

const CURSOR_AND_HOOK_INIT_SCRIPT = `
(() => {
  if (window.__clearthreadCursorInstalled) return;
  window.__clearthreadCursorInstalled = true;

  const install = () => {
    if (!document.body || document.getElementById("__demo-cursor")) return;
    const style = document.createElement("style");
    style.textContent = \`
      html {
        font-size: 19.5px !important;
      }
      .app-shell {
        max-inline-size: 1540px !important;
      }
      .path-svg {
        max-inline-size: 1460px !important;
      }
      #__demo-cursor {
        position: fixed;
        top: 0;
        left: 0;
        width: 26px;
        height: 26px;
        margin: -13px 0 0 -13px;
        border-radius: 50%;
        border: 3px solid #0f4c5c;
        background: rgba(15, 76, 92, 0.14);
        box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.9), 0 4px 14px rgba(0, 0, 0, 0.25);
        pointer-events: none;
        z-index: 2147483647;
        transform: translate3d(-100px, -100px, 0) scale(1);
        transition: transform 0.08s ease-out, background 0.15s ease;
      }
      #__demo-cursor.clicking {
        transform: var(--cursor-pos, translate3d(-100px, -100px, 0)) scale(0.76);
        background: rgba(180, 35, 24, 0.28);
        border-color: #b42318;
      }
      .__demo-pulse {
        position: fixed;
        width: 34px;
        height: 34px;
        margin: -17px 0 0 -17px;
        border-radius: 50%;
        border: 2px solid #b42318;
        pointer-events: none;
        z-index: 2147483646;
        animation: __demo-ripple 0.55s ease-out forwards;
      }
      @keyframes __demo-ripple {
        from { transform: scale(0.6); opacity: 0.95; }
        to   { transform: scale(2.0); opacity: 0; }
      }
      #__demo-hook {
        position: fixed;
        inset: 0;
        z-index: 2147483640;
        background: radial-gradient(circle at 25% 22%, #133b49 0%, #0b1117 70%);
        color: #f8fafc;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        text-align: center;
        padding: 48px 72px 96px;
        gap: 18px;
        opacity: 1;
        transition: opacity 0.55s ease;
      }
      #__demo-hook.hidden {
        opacity: 0;
        pointer-events: none;
      }
      #__demo-hook .hook-kicker {
        background: rgba(239, 68, 68, 0.16);
        border: 1px solid rgba(252, 165, 165, 0.45);
        color: #fecaca;
        padding: 6px 16px;
        border-radius: 999px;
        font-size: 15px;
        font-weight: 700;
        letter-spacing: 0.06em;
        text-transform: uppercase;
      }
      #__demo-hook h1 {
        margin: 0;
        font-size: 46px;
        line-height: 1.16;
        max-width: 1120px;
        letter-spacing: -0.025em;
        color: #ffffff;
      }
      #__demo-hook p {
        margin: 0;
        font-size: 22px;
        max-width: 960px;
        color: #93c5fd;
        font-weight: 500;
      }
      #__demo-hook .hook-badges {
        display: flex;
        gap: 12px;
        flex-wrap: wrap;
        justify-content: center;
        margin-top: 8px;
      }
      #__demo-hook .hook-badge {
        background: rgba(255, 255, 255, 0.08);
        border: 1px solid rgba(125, 211, 252, 0.35);
        color: #e2e8f0;
        padding: 8px 18px;
        border-radius: 999px;
        font-size: 16px;
        font-weight: 600;
      }
    \`;
    document.head.appendChild(style);

    if (window.__enableHookOverlay) {
      const hook = document.createElement("div");
      hook.id = "__demo-hook";
      hook.innerHTML = \`
        <span class="hook-kicker">U.S. Customs Port Detention Risk (UFLPA)</span>
        <h1>Trace Every Cotton Tier &amp; Spinning Lot Quantity — Offline, on One Laptop</h1>
        <p>ClearThread joins private exporter BOMs with 3,032 real corporate ownership &amp; federal list records 100% locally on Relate by Neo4j.</p>
        <div class="hook-badges">
          <span class="hook-badge">5 Equity Hops + 1 Derived Link (QPP)</span>
          <span class="hook-badge">Lot Quantity Cross-Check</span>
          <span class="hook-badge">Single-File .rl + :memory: WASM + Markdown Vault + MCP</span>
        </div>
      \`;
      document.body.appendChild(hook);
    }

    const cursor = document.createElement("div");
    cursor.id = "__demo-cursor";
    document.body.appendChild(cursor);

    let lastX = -100;
    let lastY = -100;
    window.addEventListener("mousemove", (e) => {
      lastX = e.clientX;
      lastY = e.clientY;
      const pos = \`translate3d(\${lastX}px, \${lastY}px, 0)\`;
      cursor.style.setProperty("--cursor-pos", pos);
      cursor.style.transform = pos;
    }, { passive: true });

    window.addEventListener("mousedown", () => {
      cursor.classList.add("clicking");
      const ripple = document.createElement("div");
      ripple.className = "__demo-pulse";
      ripple.style.left = lastX + "px";
      ripple.style.top = lastY + "px";
      document.body.appendChild(ripple);
      setTimeout(() => ripple.remove(), 600);
    }, { passive: true });

    window.addEventListener("mouseup", () => {
      cursor.classList.remove("clicking");
    }, { passive: true });
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", install);
  } else {
    install();
  }
})();
`;

async function sleep(ms: number): Promise<void> {
  if (ms > 0) await new Promise((r) => setTimeout(r, ms));
}

async function waitForScrollIdle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    let last = window.scrollY;
    let stable = 0;
    for (let i = 0; i < 35; i++) {
      await new Promise((r) => setTimeout(r, 45));
      const cur = window.scrollY;
      if (Math.abs(cur - last) < 1) {
        stable++;
        if (stable >= 3) break;
      } else {
        stable = 0;
        last = cur;
      }
    }
  });
}

async function smoothScrollTo(
  page: Page,
  locator: Locator,
  block: "center" | "start" | "nearest" = "center"
): Promise<void> {
  await locator.evaluate((el, b) => {
    el.scrollIntoView({ behavior: "smooth", block: b });
  }, block);
  await waitForScrollIdle(page);
  await sleep(120);
}

async function smoothMoveTo(
  page: Page,
  locator: Locator,
  steps = 20
): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error("Target element has no bounding box");
  }
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y, { steps });
  return { x, y };
}

async function smoothClick(
  page: Page,
  locator: Locator,
  options: { scroll?: "center" | "start" | "nearest"; pauseBeforeClickMs?: number } = {}
): Promise<void> {
  if (options.scroll) {
    await smoothScrollTo(page, locator, options.scroll);
  }
  await smoothMoveTo(page, locator, 22);
  await sleep(options.pauseBeforeClickMs ?? 160);
  await page.mouse.down();
  await sleep(80);
  await page.mouse.up();
}

async function runBeatTimed(
  beat: TimedBeat,
  fn: () => Promise<void>
): Promise<void> {
  const started = Date.now();
  await fn();
  const elapsedMs = Date.now() - started;
  const remainingMs = beat.slotDurationSec * 1000 - elapsedMs;
  if (remainingMs > 20) {
    await sleep(remainingMs);
  }
}

interface RecordedRange {
  scene: number;
  rawStartSec: number;
  rawEndSec: number;
  targetDurationSec: number;
}

interface Clip {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A full-viewport-sized clip starting at document y, moved up if the page ends before it does. */
async function fullWidthClip(page: Page, y: number): Promise<Clip> {
  const docH = await page.evaluate(() => document.documentElement.scrollHeight);
  return { x: 0, y: Math.max(0, Math.min(y, docH - VIEW_H)), width: VIEW_W, height: VIEW_H };
}

/**
 * Screenshot a document-coordinate clip. Text blocks that would be cut by the top or bottom
 * edge are hidden for the shot, so no image ends in half a line of text.
 */
async function captureClean(page: Page, filePath: string, clip: Clip): Promise<void> {
  await page.evaluate(({ y, height }) => {
    const top = y;
    const bottom = y + height;
    const blocks = document.querySelectorAll(
      "p, li, h1, h2, h3, h4, pre, tr, label, button, .hop-item, .candidate-card, .legend-item"
    );
    for (const el of Array.from(blocks)) {
      const r = el.getBoundingClientRect();
      const t = r.top + window.scrollY;
      const b = r.bottom + window.scrollY;
      if ((t < top && b > top + 1) || (t < bottom - 1 && b > bottom)) {
        (el as HTMLElement).style.visibility = "hidden";
        el.setAttribute("data-shot-hidden", "1");
      }
    }
  }, clip);
  await page.screenshot({ path: filePath, fullPage: true, clip });
  await page.evaluate(() => {
    for (const el of Array.from(document.querySelectorAll("[data-shot-hidden]"))) {
      (el as HTMLElement).style.visibility = "";
      el.removeAttribute("data-shot-hidden");
    }
  });
}

async function captureStaticVisualAssets(
  browser: Browser,
  cliOutputs: RealCliOutputs
): Promise<void> {
  fs.mkdirSync(DOCS_DIR, { recursive: true });

  // 1. Capture crisp UI screenshots at 1536x960 @ 1.25x (1920x1200 / 1920x1080)
  const ctx = await browser.newContext({
    viewport: { width: VIEW_W, height: VIEW_H },
    deviceScaleFactor: SCALE,
    reducedMotion: "reduce",
  });
  const page = await ctx.newPage();
  await page.goto(PREVIEW_URL, { waitUntil: "networkidle" });
  await page
    .locator(".engine-pill", { hasText: "Relate WASM :memory: • Seed" })
    .waitFor({ timeout: 25_000 });
  await page.locator("button:has-text('Confirm Match')").click();
  await page.locator(".path-svg").waitFor({ timeout: 10_000 });
  await sleep(250);

  // README hero: the PO verdict card and the connected graph, cropped to the app column so the
  // text stays readable at README width. Gallery 1: the same view at full 1920x1080.
  const hero = await page.evaluate(() => {
    const card = document.querySelector(".verdict-card")!.getBoundingClientRect();
    const graph = document.querySelector(".graph-scroll")!.getBoundingClientRect();
    const y = card.top + window.scrollY - 16;
    return {
      x: Math.max(0, card.left + window.scrollX - 24),
      y,
      width: card.width + 48,
      height: graph.bottom + window.scrollY + 24 - y,
    };
  });
  await captureClean(page, path.join(DOCS_DIR, "hero-connected-graph.png"), hero);
  await captureClean(
    page,
    path.join(OUT_DIR, "gallery-1-ownership-graph.png"),
    await fullWidthClip(page, hero.y)
  );

  // Gallery 2: Quick Screen Any Supplier showing Aksu Yongheng (<= 51.26%, 2 paths + SVG graph).
  // Start at the selected candidate card (Aksu Yongheng), so its graph follows below it.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.locator("button.try-chip", { hasText: "Aksu Yongheng Cotton" }).click();
  await page.locator(".quick-results .path-svg").waitFor({ timeout: 10_000 });
  await sleep(150);
  const selectedTop = await page.evaluate(
    () =>
      document.querySelector(".candidate-card-selected")!.getBoundingClientRect().top +
      window.scrollY -
      12
  );
  await captureClean(
    page,
    path.join(OUT_DIR, "gallery-2-quick-supplier-screen.png"),
    await fullWidthClip(page, selectedTop)
  );

  // Close Quick Screen & capture Gallery 3: Quantity Reconciliation (PO-CT-2042)
  await page.locator("button:has-text('Close Lookup')").click();
  await page.locator(".po-tab", { hasText: "PO-CT-2042" }).click();
  await sleep(200);
  // Start the image just above the PO tabs. When the page is too short to scroll that far,
  // start at the nearest panel edge instead, so no heading is cut in half at the top.
  // (No named helpers inside evaluate: tsx would wrap them in a __name() the page lacks.)
  const clipY = await page.evaluate((viewH) => {
    const maxY = Math.max(0, document.documentElement.scrollHeight - viewH);
    const strip = document.querySelector(".po-strip");
    const wanted = strip ? strip.getBoundingClientRect().top + window.scrollY - 16 : maxY;
    if (wanted <= maxY) return wanted;
    const edges = Array.from(document.querySelectorAll(".app-main > *"))
      .map((el) => el.getBoundingClientRect().top + window.scrollY - 16)
      .filter((y) => y <= maxY);
    return edges.length ? Math.max(...edges) : maxY;
  }, VIEW_H);
  await captureClean(page, path.join(OUT_DIR, "gallery-3-quantity-reconciliation.png"), {
    x: 0,
    y: clipY,
    width: VIEW_W,
    height: VIEW_H,
  });
  await ctx.close();

  // 2. Gallery 4: Terminal CLI + Markdown Vault + MCP (1920x1080)
  const termHtml = buildScene5Html(cliOutputs, 20_000, 10_000);
  const termSnapHtmlPath = path.join(WORK_DIR, "term-snap.html");
  fs.writeFileSync(termSnapHtmlPath, termHtml, "utf8");
  const termCtx = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
  });
  const termPage = await termCtx.newPage();
  await termPage.goto(`file://${termSnapHtmlPath}`);
  await termPage.evaluate(() => {
    document.getElementById("b1")?.classList.add("visible");
    document.getElementById("b2")?.classList.add("visible");
    document.getElementById("b3")?.classList.add("visible");
  });
  await sleep(450);
  await termPage.screenshot({
    path: path.join(OUT_DIR, "gallery-4-cli-vault-mcp.png"),
  });
  // Also keep gallery-3-cli-vault-mcp.png / gallery-2-quantity-reconciliation.png up to date
  fs.copyFileSync(
    path.join(OUT_DIR, "gallery-3-quantity-reconciliation.png"),
    path.join(OUT_DIR, "gallery-2-quantity-reconciliation.png")
  );
  fs.copyFileSync(
    path.join(OUT_DIR, "gallery-4-cli-vault-mcp.png"),
    path.join(OUT_DIR, "gallery-3-cli-vault-mcp.png")
  );
  await termCtx.close();

  // 3. Devpost 3:2 Thumbnail (1200x800)
  const thumbHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    width: 1200px;
    height: 800px;
    overflow: hidden;
    background: radial-gradient(circle at 22% 20%, #144352 0%, #0b1117 72%);
    color: #f8fafc;
    font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
  }
  .card {
    width: 1200px;
    height: 800px;
    padding: 58px 68px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .top-pill {
    display: inline-block;
    background: rgba(125, 211, 252, 0.14);
    border: 1px solid rgba(125, 211, 252, 0.45);
    color: #7dd3fc;
    padding: 8px 18px;
    border-radius: 999px;
    font-size: 18px;
    font-weight: 700;
    letter-spacing: 0.04em;
  }
  h1 {
    margin: 14px 0 10px;
    font-size: 82px;
    letter-spacing: -0.03em;
    line-height: 1.02;
    color: #ffffff;
  }
  .subtitle {
    margin: 0;
    font-size: 31px;
    line-height: 1.32;
    color: #cbd5e1;
    max-width: 980px;
    font-weight: 500;
  }
  .graph-strip {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 24px 0;
  }
  .gnode {
    flex: 1;
    padding: 16px 18px;
    border-radius: 12px;
    font-size: 16px;
    font-weight: 700;
  }
  .g-bom { background: rgba(14, 116, 144, 0.28); border: 1.5px solid #38bdf8; color: #e0f2fe; }
  .g-join { background: rgba(15, 118, 110, 0.3); border: 1.5px dashed #5eead4; color: #ccfbf1; }
  .g-eq { background: rgba(255, 255, 255, 0.08); border: 1.5px solid #f87171; color: #fee2e2; }
  .g-xpcc { background: rgba(180, 35, 24, 0.36); border: 2px solid #ef4444; color: #ffffff; }
  .gsmall { display: block; font-size: 13px; font-weight: 500; opacity: 0.85; margin-top: 4px; }
  .arrow { color: #94a3b8; font-size: 24px; font-weight: 700; }
  .bottom {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
  }
  .tag {
    background: rgba(15, 23, 42, 0.8);
    border: 1px solid #334155;
    padding: 10px 18px;
    border-radius: 999px;
    font-size: 17px;
    font-weight: 600;
    color: #e2e8f0;
  }
</style>
</head>
<body>
  <div class="card">
    <div>
      <div class="top-pill">BUILT ON RELATE BY NEO4J · 100% OFFLINE</div>
      <h1>ClearThread</h1>
      <p class="subtitle">UFLPA Multi-Hop Ownership &amp; Cotton Quantity Reconciliation Triage for SME Apparel Exporters</p>
    </div>

    <div class="graph-strip">
      <div class="gnode g-bom">PO-CT-2041 → Lots<span class="gsmall">Private Exporter BOM</span></div>
      <span class="arrow">→</span>
      <div class="gnode g-join">Pinyin + Trigram<span class="gsmall">Human-Confirmed Join</span></div>
      <span class="arrow">→</span>
      <div class="gnode g-eq">5 Equity Hops + Bridge<span class="gsmall">3,032 Real Entities</span></div>
      <span class="arrow">→</span>
      <div class="gnode g-xpcc">XPCC (26.01%)<span class="gsmall">DHS UFLPA + CBP WRO</span></div>
    </div>

    <div class="bottom">
      <span class="tag">store/clearthread.rl</span>
      <span class="tag">:memory: Relate WASM</span>
      <span class="tag">Markdown Vaults</span>
      <span class="tag">Read-Only MCP</span>
      <span class="tag">20.5 t Yield Gap Check</span>
    </div>
  </div>
</body>
</html>`;
  const thumbHtmlPath = path.join(WORK_DIR, "thumb.html");
  fs.writeFileSync(thumbHtmlPath, thumbHtml, "utf8");
  const thumbCtx = await browser.newContext({
    viewport: { width: 1200, height: 800 },
    deviceScaleFactor: 1,
  });
  const thumbPage = await thumbCtx.newPage();
  await thumbPage.goto(`file://${thumbHtmlPath}`);
  await thumbPage.screenshot({
    path: path.join(OUT_DIR, "devpost-thumbnail-1200x800.png"),
  });
  await thumbCtx.close();
}

async function main(): Promise<void> {
  // --stills-only: refresh the README hero, gallery PNGs and thumbnail without touching the video.
  const stillsOnly = process.argv.includes("--stills-only");
  fs.rmSync(WORK_DIR, { recursive: true, force: true });
  fs.mkdirSync(WORK_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log("1. Ensuring fresh Vite production bundle...");
  execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit" });

  if (stillsOnly) {
    const cliOutputs = captureRealCliOutputs(ROOT, WORK_DIR);
    const previewProc = startVitePreview();
    try {
      await waitForHttpReady(PREVIEW_URL);
      const browser = await chromium.launch({
        executablePath: resolveChromiumExecutable(),
        headless: true,
      });
      try {
        await captureStaticVisualAssets(browser, cliOutputs);
      } finally {
        await browser.close();
      }
    } finally {
      previewProc.kill("SIGTERM");
    }
    console.log(`Stills written to ${OUT_DIR} and ${path.join(DOCS_DIR, "hero-connected-graph.png")}`);
    return;
  }

  console.log("2. Generating edge-tts voiceover & timed captions...");
  const audio = buildNarrationAndSubtitles(ROOT, WORK_DIR, OUT_DIR);
  for (const s of audio.scenes) {
    console.log(
      `   Scene ${s.scene}: ${s.startSec.toFixed(2)}s -> ${s.endSec.toFixed(2)}s (${s.durationSec.toFixed(2)}s)`
    );
  }
  console.log(`   Total narration duration: ${audio.totalDurationSec.toFixed(2)}s`);

  console.log("3. Capturing real CLI, Markdown Vault, and MCP outputs for Scene 5...");
  const cliOutputs = captureRealCliOutputs(ROOT, WORK_DIR);

  const execPath = resolveChromiumExecutable();
  const previewProc = startVitePreview();

  const videoTempDir = path.join(WORK_DIR, "videos");
  fs.mkdirSync(videoTempDir, { recursive: true });

  let browserVideoPath: string | null = null;
  let terminalVideoPath: string | null = null;
  const sceneRanges: RecordedRange[] = [];

  try {
    await waitForHttpReady(PREVIEW_URL);
    const browser = await chromium.launch({
      executablePath: execPath,
      headless: true,
    });

    try {
      console.log("3b. Capturing README hero screenshot, gallery PNGs, and 3:2 thumbnail...");
      await captureStaticVisualAssets(browser, cliOutputs);

      // --- Record Scenes 1-4 in continuous 125%-zoomed 1920x1080 Playwright session ---
      const context = await browser.newContext({
        viewport: { width: VIEW_W, height: VIEW_H },
        deviceScaleFactor: SCALE,
        recordVideo: {
          dir: videoTempDir,
          size: { width: 1920, height: 1080 },
        },
      });
      await context.addInitScript("window.__enableHookOverlay = true;");
      await context.addInitScript(CURSOR_AND_HOOK_INIT_SCRIPT);

      const page = await context.newPage();
      const videoEpochMs = Date.now();
      await page.goto(PREVIEW_URL, { waitUntil: "networkidle" });
      await page
        .locator(".engine-pill", { hasText: "Relate WASM :memory: • Seed" })
        .waitFor({ timeout: 25_000 });
      await page.locator("button:has-text('Confirm Match')").waitFor({ timeout: 15_000 });
      await sleep(250);

      const beatMap = new Map(audio.beats.map((b) => [b.id, b]));
      const sceneMap = new Map(audio.scenes.map((s) => [s.scene, s]));

      // Scene 1: 5s Hook Overlay -> Fade into 125% Live App + NEEDS_REVIEW Candidate Card
      const s1RawStart = (Date.now() - videoEpochMs) / 1000;
      await runBeatTimed(beatMap.get("1a")!, async () => {
        const hookHoldMs = Math.min(5200, Math.max(4200, beatMap.get("1a")!.slotDurationSec * 700));
        await sleep(hookHoldMs);
        await page.evaluate(() => {
          document.getElementById("__demo-hook")?.classList.add("hidden");
        });
        await sleep(600);
        await smoothMoveTo(page, page.locator(".po-tab", { hasText: "PO-CT-2041" }), 18);
      });
      await runBeatTimed(beatMap.get("1b")!, async () => {
        const candPanel = page.locator(".confirm-panel");
        await smoothScrollTo(page, candPanel, "center");
        await smoothMoveTo(page, page.locator(".confirm-panel .candidate-card"), 20);
      });
      const s1RawEnd = (Date.now() - videoEpochMs) / 1000;
      sceneRanges.push({
        scene: 1,
        rawStartSec: s1RawStart,
        rawEndSec: s1RawEnd,
        targetDurationSec: sceneMap.get(1)!.durationSec,
      });

      // Scene 2: Full PO -> XPCC Connected Traversal + What-If + Quick Screen (Aksu <= 51.26%, 2 paths)
      const s2RawStart = (Date.now() - videoEpochMs) / 1000;
      await runBeatTimed(beatMap.get("2a")!, async () => {
        await smoothClick(page, page.locator("button:has-text('Confirm Match')"), {
          scroll: "center",
        });
        await page.locator(".path-svg").waitFor({ timeout: 10_000 });
        await sleep(500);
        await smoothScrollTo(page, page.locator(".path-svg").first(), "center");
        await sleep(2200);
        await smoothClick(page, page.locator(".hop-list button:has-text('Hop 6')"), {
          scroll: "center",
        });
      });
      await runBeatTimed(beatMap.get("2b")!, async () => {
        const swapBtn = page.locator("button:has-text('Simulate Supplier Swap (What-If)')");
        await smoothClick(page, swapBtn, { scroll: "center" });
        await page.locator(".whatif-card").waitFor({ timeout: 10_000 });
        await sleep(1600);

        const aksuChip = page.locator("button.try-chip", { hasText: "Aksu Yongheng Cotton" });
        await smoothClick(page, aksuChip, { scroll: "center" });
        await page.locator(".quick-results .path-svg").waitFor({ timeout: 10_000 });
        await smoothScrollTo(page, page.locator(".quick-results .path-svg"), "center");
        await sleep(1500);
        const path2Btn = page.locator(".quick-results button:has-text('Path 2/2')");
        if ((await path2Btn.count()) > 0) {
          await smoothClick(page, path2Btn, { pauseBeforeClickMs: 120 });
        }
      });
      const s2RawEnd = (Date.now() - videoEpochMs) / 1000;
      sceneRanges.push({
        scene: 2,
        rawStartSec: s2RawStart,
        rawEndSec: s2RawEnd,
        targetDurationSec: sceneMap.get(2)!.durationSec,
      });

      // Scene 3: Quantity Reconciliation (PO-CT-2042 + live yield + PO-CT-2043)
      const s3RawStart = (Date.now() - videoEpochMs) / 1000;
      await runBeatTimed(beatMap.get("3a")!, async () => {
        const closeQuick = page.locator("button:has-text('Close Lookup')");
        if ((await closeQuick.count()) > 0) {
          await closeQuick.click();
        }
        const po2Tab = page.locator(".po-tab", { hasText: "PO-CT-2042" });
        await smoothClick(page, po2Tab, { scroll: "center" });
        await sleep(350);
        const reconPanel = page.locator(".data-table");
        await smoothScrollTo(page, reconPanel, "center");
        await smoothMoveTo(page, page.locator(".data-table tbody td").nth(5), 20);
      });
      await runBeatTimed(beatMap.get("3b")!, async () => {
        const yieldInput = page.locator("input[type='number']").first();
        await smoothClick(page, yieldInput, { scroll: "center", pauseBeforeClickMs: 120 });
        await yieldInput.fill("0.88");
        await sleep(1300);
        const po3Tab = page.locator(".po-tab", { hasText: "PO-CT-2043" });
        await smoothClick(page, po3Tab, { scroll: "center" });
      });
      const s3RawEnd = (Date.now() - videoEpochMs) / 1000;
      sceneRanges.push({
        scene: 3,
        rawStartSec: s3RawStart,
        rawEndSec: s3RawEnd,
        targetDurationSec: sceneMap.get(3)!.durationSec,
      });

      // Scene 4: Live WASM Cypher Drawer
      const s4RawStart = (Date.now() - videoEpochMs) / 1000;
      await runBeatTimed(beatMap.get("4a")!, async () => {
        await smoothClick(page, page.locator(".po-tab", { hasText: "PO-CT-2041" }), {
          scroll: "center",
          pauseBeforeClickMs: 90,
        });
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
        await sleep(350);
        await smoothClick(page, page.locator("button:has-text('Show the Cypher')"), {
          pauseBeforeClickMs: 140,
        });
        await page.locator("dialog.cypher-dialog[open]").waitFor({ timeout: 5_000 });
        await sleep(250);
        await smoothClick(page, page.locator("button:has-text('Run Check A (QPP Trace)')"));
        await page.locator(".cypher-results").waitFor({ timeout: 10_000 });
      });
      await runBeatTimed(beatMap.get("4b")!, async () => {
        await smoothClick(
          page,
          page.locator("button:has-text('Inspect 22 XPCC Organ Bridges')")
        );
        await page
          .locator(".cypher-results", { hasText: "Returned 22 row(s)" })
          .waitFor({ timeout: 10_000 });
      });
      const s4RawEnd = (Date.now() - videoEpochMs) / 1000;
      sceneRanges.push({
        scene: 4,
        rawStartSec: s4RawStart,
        rawEndSec: s4RawEnd,
        targetDurationSec: sceneMap.get(4)!.durationSec,
      });

      const videoHandle = page.video()!;
      await context.close();
      browserVideoPath = await videoHandle.path();

      // --- Record Scene 5 (Real Terminal CLI/Vault/MCP + Closing Card) ---
      const s5Audio = sceneMap.get(5)!;
      const beat5a = beatMap.get("5a")!;
      const beat5b = beatMap.get("5b")!;
      const htmlPath = path.join(WORK_DIR, "scene5.html");
      fs.writeFileSync(
        htmlPath,
        buildScene5Html(
          cliOutputs,
          beat5a.slotDurationSec * 1000,
          beat5b.slotDurationSec * 1000
        ),
        "utf8"
      );

      const termCtx = await browser.newContext({
        viewport: { width: 1920, height: 1080 },
        deviceScaleFactor: 1,
        recordVideo: {
          dir: videoTempDir,
          size: { width: 1920, height: 1080 },
        },
      });
      const termPage = await termCtx.newPage();
      const s5EpochMs = Date.now();
      await termPage.goto(`file://${htmlPath}`);
      await termPage.waitForFunction(
        () => (window as unknown as { __scene5Done?: boolean }).__scene5Done === true,
        {
          timeout: Math.ceil((s5Audio.durationSec + 10) * 1000),
        }
      );
      const s5RawDur = (Date.now() - s5EpochMs) / 1000;
      const termVideoHandle = termPage.video()!;
      await termCtx.close();
      terminalVideoPath = await termVideoHandle.path();

      sceneRanges.push({
        scene: 5,
        rawStartSec: 0,
        rawEndSec: s5RawDur,
        targetDurationSec: s5Audio.durationSec,
      });
    } finally {
      await browser.close();
    }
  } finally {
    previewProc.kill("SIGTERM");
  }

  if (!browserVideoPath || !terminalVideoPath) {
    throw new Error("Missing recorded Playwright video files");
  }

  console.log("4. Normalizing & syncing per-scene clips with ffmpeg...");
  const clipPaths: string[] = [];
  for (const r of sceneRanges) {
    const src = r.scene === 5 ? terminalVideoPath : browserVideoPath;
    const rawClipDur = Math.max(0.5, r.rawEndSec - r.rawStartSec);
    const ptsScale = r.targetDurationSec / rawClipDur;
    const outClip = path.join(WORK_DIR, `scene-${r.scene}.mp4`);

    console.log(
      `   Scene ${r.scene}: raw=${rawClipDur.toFixed(2)}s -> target=${r.targetDurationSec.toFixed(2)}s (pts=${ptsScale.toFixed(3)})`
    );

    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-ss",
        r.rawStartSec.toFixed(3),
        "-to",
        r.rawEndSec.toFixed(3),
        "-i",
        src,
        "-vf",
        `scale=1920:1080,fps=30,setpts=${ptsScale.toFixed(6)}*PTS`,
        "-t",
        r.targetDurationSec.toFixed(3),
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "14",
        "-pix_fmt",
        "yuv420p",
        outClip,
      ],
      { stdio: "pipe" }
    );
    clipPaths.push(outClip);
  }

  const videoConcatList = path.join(WORK_DIR, "video-concat.txt");
  fs.writeFileSync(
    videoConcatList,
    clipPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n") + "\n",
    "utf8"
  );

  const stitchedRawMp4 = path.join(WORK_DIR, "stitched-silent.mp4");
  execFileSync(
    "ffmpeg",
    ["-y", "-f", "concat", "-safe", "0", "-i", videoConcatList, "-c", "copy", stitchedRawMp4],
    { stdio: "pipe" }
  );

  console.log("5. Burning lower-third captions & muxing edge-tts narration into demo-output/clearthread-demo.mp4...");
  const finalMp4 = path.join(OUT_DIR, "clearthread-demo.mp4");
  const escapedAssPath = audio.assPath.replace(/\\/g, "/").replace(/:/g, "\\:");

  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i",
      stitchedRawMp4,
      "-i",
      audio.narrationWavPath,
      "-vf",
      `ass='${escapedAssPath}'`,
      "-c:v",
      "libx264",
      "-preset",
      "medium",
      "-crf",
      "18",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-shortest",
      "-movflags",
      "+faststart",
      finalMp4,
    ],
    { stdio: "pipe" }
  );

  const probeJson = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration,size:stream=codec_type,codec_name,width,height,pix_fmt",
      "-of",
      "json",
      finalMp4,
    ],
    { encoding: "utf8" }
  );
  const probe = JSON.parse(probeJson) as {
    format: { duration: string; size: string };
    streams: Array<{
      codec_type: string;
      codec_name: string;
      width?: number;
      height?: number;
      pix_fmt?: string;
    }>;
  };
  const vStream = probe.streams.find((s) => s.codec_type === "video");
  const aStream = probe.streams.find((s) => s.codec_type === "audio");
  const finalDuration = Number(probe.format.duration);

  if (!vStream || vStream.width !== 1920 || vStream.height !== 1080) {
    throw new Error(`Expected 1920x1080 video stream, got ${JSON.stringify(vStream)}`);
  }
  if (!aStream) {
    throw new Error("Final MP4 is missing an audio stream");
  }
  if (finalDuration < 80 || finalDuration > 119) {
    throw new Error(`Expected final MP4 duration between 80s and 119s, got ${finalDuration}s`);
  }

  console.log("ClearThread demo video & screenshots generated successfully:");
  console.log(
    JSON.stringify(
      {
        mp4: finalMp4,
        srt: audio.srtPath,
        hero: path.join(DOCS_DIR, "hero-connected-graph.png"),
        duration_sec: Number(finalDuration.toFixed(2)),
        size_mb: Number((Number(probe.format.size) / (1024 * 1024)).toFixed(2)),
        video: vStream,
        audio: aStream,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
