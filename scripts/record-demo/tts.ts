import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { BEATS, SPEECH_RATE, VOICE, type BeatSpec } from "./storyboard.js";

export interface TimedBeat extends BeatSpec {
  audioPath: string;
  rawDurationSec: number;
  slotDurationSec: number;
  startSec: number;
  endSec: number;
}

export interface TimedScene {
  scene: 1 | 2 | 3 | 4 | 5;
  startSec: number;
  endSec: number;
  durationSec: number;
  beats: TimedBeat[];
}

export interface AudioBuildResult {
  beats: TimedBeat[];
  scenes: TimedScene[];
  totalDurationSec: number;
  narrationWavPath: string;
  srtPath: string;
  assPath: string;
}

function getAudioDurationSec(filePath: string): number {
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
  const dur = Number(out);
  if (!Number.isFinite(dur) || dur <= 0) {
    throw new Error(`Invalid ffprobe duration for ${filePath}: ${out}`);
  }
  return dur;
}

function formatSrtTime(seconds: number): string {
  const msTotal = Math.round(seconds * 1000);
  const ms = msTotal % 1000;
  const secTotal = Math.floor(msTotal / 1000);
  const s = secTotal % 60;
  const minTotal = Math.floor(secTotal / 60);
  const m = minTotal % 60;
  const h = Math.floor(minTotal / 60);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

function formatAssTime(seconds: number): string {
  const csTotal = Math.round(seconds * 100);
  const cs = csTotal % 100;
  const secTotal = Math.floor(csTotal / 100);
  const s = secTotal % 60;
  const minTotal = Math.floor(secTotal / 60);
  const m = minTotal % 60;
  const h = Math.floor(minTotal / 60);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs)}`;
}

function escapeAssText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}");
}

export function resolveEdgeTtsBin(rootDir: string): { cmd: string; prefixArgs: string[] } {
  const venvBin = path.join(rootDir, ".playwright-temp", "venv", "bin", "edge-tts");
  if (fs.existsSync(venvBin)) {
    return { cmd: venvBin, prefixArgs: [] };
  }
  return { cmd: "uvx", prefixArgs: ["edge-tts"] };
}

export function buildNarrationAndSubtitles(
  rootDir: string,
  workDir: string,
  outDir: string
): AudioBuildResult {
  const audioDir = path.join(workDir, "audio");
  fs.mkdirSync(audioDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const { cmd, prefixArgs } = resolveEdgeTtsBin(rootDir);
  const timedBeats: TimedBeat[] = [];
  let cursorSec = 0;

  for (const beat of BEATS) {
    const mp3Path = path.join(audioDir, `beat-${beat.id}.mp3`);
    const wavPath = path.join(audioDir, `beat-${beat.id}.wav`);
    const paddedWavPath = path.join(audioDir, `beat-${beat.id}-padded.wav`);

    execFileSync(
      cmd,
      [
        ...prefixArgs,
        "--voice",
        VOICE,
        "--rate",
        SPEECH_RATE,
        "--text",
        beat.text,
        "--write-media",
        mp3Path,
      ],
      { stdio: "pipe" }
    );

    // Convert to 48kHz stereo PCM WAV so concatenation is sample-exact
    execFileSync(
      "ffmpeg",
      ["-y", "-i", mp3Path, "-ar", "48000", "-ac", "2", wavPath],
      { stdio: "pipe" }
    );
    const rawDurationSec = getAudioDurationSec(wavPath);
    const slotDurationSec = Number((rawDurationSec + beat.pauseAfterSec).toFixed(3));

    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-i",
        wavPath,
        "-af",
        `apad=pad_dur=${beat.pauseAfterSec}`,
        "-t",
        slotDurationSec.toFixed(3),
        "-ar",
        "48000",
        "-ac",
        "2",
        paddedWavPath,
      ],
      { stdio: "pipe" }
    );

    const startSec = Number(cursorSec.toFixed(3));
    const endSec = Number((cursorSec + slotDurationSec).toFixed(3));
    timedBeats.push({
      ...beat,
      audioPath: paddedWavPath,
      rawDurationSec,
      slotDurationSec,
      startSec,
      endSec,
    });
    cursorSec = endSec;
  }

  // Concatenate all padded WAV beats and normalize loudness (EBU R128)
  const concatListPath = path.join(audioDir, "concat.txt");
  fs.writeFileSync(
    concatListPath,
    timedBeats.map((b) => `file '${b.audioPath.replace(/'/g, "'\\''")}'`).join("\n") + "\n",
    "utf8"
  );

  const rawCombinedWav = path.join(audioDir, "narration-raw.wav");
  const narrationWavPath = path.join(audioDir, "narration.wav");

  execFileSync(
    "ffmpeg",
    ["-y", "-f", "concat", "-safe", "0", "-i", concatListPath, "-c", "copy", rawCombinedWav],
    { stdio: "pipe" }
  );
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i",
      rawCombinedWav,
      "-af",
      "loudnorm=I=-16:TP=-1.5:LRA=11",
      "-ar",
      "48000",
      "-ac",
      "2",
      narrationWavPath,
    ],
    { stdio: "pipe" }
  );

  const totalDurationSec = getAudioDurationSec(narrationWavPath);

  // Build scene timing summaries
  const scenes: TimedScene[] = ([1, 2, 3, 4, 5] as const).map((sceneNum) => {
    const sb = timedBeats.filter((b) => b.scene === sceneNum);
    const startSec = sb[0].startSec;
    const endSec = sb[sb.length - 1].endSec;
    return {
      scene: sceneNum,
      startSec,
      endSec,
      durationSec: Number((endSec - startSec).toFixed(3)),
      beats: sb,
    };
  });

  // Write SRT captions
  const srtPath = path.join(outDir, "clearthread-demo.srt");
  const srtLines = timedBeats.map((b, idx) => {
    const capStart = b.startSec + 0.08;
    const capEnd = Math.min(b.endSec - 0.05, b.startSec + b.rawDurationSec + 0.15);
    return `${idx + 1}\n${formatSrtTime(capStart)} --> ${formatSrtTime(capEnd)}\n${b.caption}\n`;
  });
  fs.writeFileSync(srtPath, srtLines.join("\n"), "utf8");

  // Write styled ASS lower-third captions for ffmpeg burn-in
  const assPath = path.join(audioDir, "captions.ass");
  const assHeader = `[Script Info]
Title: ClearThread Demo Captions
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: LowerThird,Helvetica Neue,34,&H00FFFFFF,&H000000FF,&H24111827,&H24111827,-1,0,0,0,100,100,0,0,3,14,0,2,120,120,34,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const assEvents = timedBeats.map((b) => {
    const capStart = b.startSec + 0.08;
    const capEnd = Math.min(b.endSec - 0.05, b.startSec + b.rawDurationSec + 0.15);
    return `Dialogue: 0,${formatAssTime(capStart)},${formatAssTime(capEnd)},LowerThird,,0,0,0,,${escapeAssText(b.caption)}`;
  });
  fs.writeFileSync(assPath, assHeader + assEvents.join("\n") + "\n", "utf8");

  return {
    beats: timedBeats,
    scenes,
    totalDurationSec,
    narrationWavPath,
    srtPath,
    assPath,
  };
}
