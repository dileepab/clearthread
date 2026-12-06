import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Locator, type Page } from "playwright";
import { buildScene5Html, captureRealCliOutputs } from "./terminal-scene.js";
import { buildNarrationAndSubtitles, type TimedBeat } from "./tts.js";

const ROOT = process.cwd();
const WORK_DIR = path.join(ROOT, ".playwright-temp", "demo-build");
const OUT_DIR = path.join(ROOT, "demo-output");
const PREVIEW_PORT = 4173;
const PREVIEW_URL = `http://127.0.0.1:${PREVIEW_PORT}/`;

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

const CURSOR_INIT_SCRIPT = `
(() => {
  if (window.__clearthreadCursorInstalled) return;
  window.__clearthreadCursorInstalled = true;

  const install = () => {
    if (!document.body || document.getElementById("__demo-cursor")) return;
    const style = document.createElement("style");
    style.textContent = \`
      #__demo-cursor {
        position: fixed;
        top: 0;
        left: 0;
        width: 28px;
        height: 28px;
        margin: -14px 0 0 -14px;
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
        width: 36px;
        height: 36px;
        margin: -18px 0 0 -18px;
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
    \`;
    document.head.appendChild(style);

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

async function smoothScrollTo(
  page: Page,
  locator: Locator,
  block: "center" | "start" | "nearest" = "center"
): Promise<void> {
  await locator.evaluate((el, b) => {
    el.scrollIntoView({ behavior: "smooth", block: b });
  }, block);
  await sleep(520);
}

async function smoothMoveTo(
  page: Page,
  locator: Locator,
  steps = 22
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
  await smoothMoveTo(page, locator, 24);
  await sleep(options.pauseBeforeClickMs ?? 180);
  await page.mouse.down();
  await sleep(90);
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

function getMediaDurationSec(filePath: string): number {
  const out = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath,
    ],
    { encoding: "utf8" }
  ).trim();
  return Number(out);
}

async function main(): Promise<void> {
  fs.rmSync(WORK_DIR, { recursive: true, force: true });
  fs.mkdirSync(WORK_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log("1. Ensuring fresh Vite production bundle...");
  execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit" });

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
      // --- Record Scenes 1-4 in continuous 1920x1080 Playwright session ---
      const context = await browser.newContext({
        viewport: { width: 1920, height: 1080 },
        deviceScaleFactor: 1,
        recordVideo: {
          dir: videoTempDir,
          size: { width: 1920, height: 1080 },
        },
      });
      await context.addInitScript(CURSOR_INIT_SCRIPT);

      const page = await context.newPage();
      const videoEpochMs = Date.now();
      await page.goto(PREVIEW_URL, { waitUntil: "networkidle" });
      await page.locator(".engine-pill", { hasText: "Relate WASM :memory: • Seed" }).waitFor({
        timeout: 25_000,
      });
      await page.locator("button:has-text('Confirm Match')").waitFor({ timeout: 15_000 });
      await sleep(350);

      const beatMap = new Map(audio.beats.map((b) => [b.id, b]));
      const sceneMap = new Map(audio.scenes.map((s) => [s.scene, s]));

      // Scene 1: Hook & Load
      const s1RawStart = (Date.now() - videoEpochMs) / 1000;
      await runBeatTimed(beatMap.get("1a")!, async () => {
        await smoothMoveTo(page, page.locator(".po-tab", { hasText: "PO-CT-2041" }), 20);
        await sleep(700);
        await smoothMoveTo(page, page.locator(".po-tab", { hasText: "PO-CT-2042" }), 20);
        await sleep(700);
        await smoothMoveTo(page, page.locator(".po-tab", { hasText: "PO-CT-2043" }), 20);
      });
      await runBeatTimed(beatMap.get("1b")!, async () => {
        const candPanel = page.locator(".confirm-panel");
        await smoothScrollTo(page, candPanel, "center");
        await smoothMoveTo(page, page.locator(".candidate-card"), 22);
      });
      const s1RawEnd = (Date.now() - videoEpochMs) / 1000;
      sceneRanges.push({
        scene: 1,
        rawStartSec: s1RawStart,
        rawEndSec: s1RawEnd,
        targetDurationSec: sceneMap.get(1)!.durationSec,
      });

      // Scene 2: 5-Hop Ownership Trace + What-If
      const s2RawStart = (Date.now() - videoEpochMs) / 1000;
      await runBeatTimed(beatMap.get("2a")!, async () => {
        await smoothClick(page, page.locator("button:has-text('Confirm Match')"), {
          scroll: "center",
        });
        await page.locator(".path-svg").waitFor({ timeout: 10_000 });
        await sleep(650);
        await smoothScrollTo(page, page.locator(".path-svg"), "center");
      });
      await runBeatTimed(beatMap.get("2b")!, async () => {
        await sleep(1800);
        await smoothClick(page, page.locator(".hop-list button:has-text('Hop 1')"), {
          scroll: "center",
        });
        await sleep(2100);
        await smoothClick(page, page.locator(".hop-list button:has-text('Hop 6')"), {
          scroll: "center",
        });
        await sleep(1200);
      });
      await runBeatTimed(beatMap.get("2c")!, async () => {
        const swapBtn = page.locator("button:has-text('Simulate Supplier Swap (What-If)')");
        await smoothClick(page, swapBtn, { scroll: "center" });
        await page.locator(".whatif-card").waitFor({ timeout: 10_000 });
        await smoothScrollTo(page, page.locator(".whatif-card"), "center");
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
        const po2Tab = page.locator(".po-tab", { hasText: "PO-CT-2042" });
        await smoothClick(page, po2Tab, { scroll: "center" });
        await sleep(450);
        const reconPanel = page.locator(".data-table");
        await smoothScrollTo(page, reconPanel, "center");
        await smoothMoveTo(page, page.locator(".data-table tbody td").nth(5), 24);
      });
      await runBeatTimed(beatMap.get("3b")!, async () => {
        const yieldInput = page.locator("input[type='number']").first();
        await smoothClick(page, yieldInput, { scroll: "center", pauseBeforeClickMs: 120 });
        await yieldInput.fill("0.88");
        await sleep(1600);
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
        // Switch back to PO-CT-2041 so Run Check A returns the live 2 rows
        await smoothClick(page, page.locator(".po-tab", { hasText: "PO-CT-2041" }), {
          scroll: "center",
          pauseBeforeClickMs: 100,
        });
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
        await sleep(400);
        await smoothClick(page, page.locator("button:has-text('Show the Cypher')"), {
          pauseBeforeClickMs: 150,
        });
        await page.locator("dialog.cypher-dialog[open]").waitFor({ timeout: 5_000 });
        await sleep(300);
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
      await termPage.waitForFunction(() => (window as unknown as { __scene5Done?: boolean }).__scene5Done === true, {
        timeout: Math.ceil((s5Audio.durationSec + 10) * 1000),
      });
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
  if (finalDuration < 95 || finalDuration > 115) {
    throw new Error(`Expected final MP4 duration between 95s and 115s, got ${finalDuration}s`);
  }

  console.log("ClearThread demo video generated successfully:");
  console.log(
    JSON.stringify(
      {
        mp4: finalMp4,
        srt: audio.srtPath,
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
