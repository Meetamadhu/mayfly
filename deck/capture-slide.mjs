/**
 * Re-record one slide from index-clean.html and splice it into mayfly-animated.mp4.
 * Run: node deck/capture-slide.mjs s2
 */
import { chromium } from "playwright";
import { mkdirSync, existsSync, rmSync, renameSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const slideId = process.argv[2] || "s2";
const match = /^s(\d+)$/.exec(slideId);
if (!match) {
  console.error("Usage: node deck/capture-slide.mjs s2");
  process.exit(1);
}
const slideNum = Number(match[1]);
const slideIndex = slideNum - 1;

const here = dirname(fileURLToPath(import.meta.url));
const htmlPath = join(here, "index-clean.html");
const rawDir = join(here, `video-raw-${slideId}`);
const animated = join(here, "mayfly-animated.mp4");
const ffmpeg =
  process.env.FFMPEG ||
  "C:\\Users\\madhu\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-9.1-full_build\\bin\\ffmpeg.exe";

const HOLD_MS = slideId === "s2" ? 6500 : 5000;
const W = 1280;
const H = 720;
const SLIDE_SEC = 5;

function runFfmpeg(args) {
  const result = spawnSync(ffmpeg, args, { encoding: "utf8" });
  if (result.status !== 0) {
    console.error(result.stderr || result.stdout);
    throw new Error(`ffmpeg failed (${result.status})`);
  }
}

async function main() {
  if (existsSync(rawDir)) rmSync(rawDir, { recursive: true, force: true });
  mkdirSync(rawDir, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: W, height: H },
    deviceScaleFactor: 1,
    recordVideo: { dir: rawDir, size: { width: W, height: H } },
  });
  const page = await context.newPage();
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(400);

  await page.evaluate((id) => {
    document.querySelectorAll(".slide").forEach((el) => {
      el.classList.remove("inview");
      el.querySelectorAll(".logo").forEach((l) => l.classList.remove("play"));
    });
    document.getElementById(id)?.scrollIntoView({ block: "center" });
  }, slideId);
  await page.waitForTimeout(120);

  await page.evaluate((id) => {
    const slide = document.querySelector(`#${id} .slide`);
    if (!slide) return;
    void slide.offsetWidth;
    slide.classList.add("inview");
    slide.querySelectorAll(".logo").forEach((l) => l.classList.add("play"));
  }, slideId);

  await page.waitForTimeout(HOLD_MS);
  await context.close();
  await browser.close();

  const files = readdirSync(rawDir).filter((f) => f.endsWith(".webm"));
  const newest = files
    .map((f) => ({ f, t: statSync(join(rawDir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)[0];
  if (!newest) throw new Error("No webm recorded");
  const webm = join(rawDir, newest.f);
  const mp4 = join(rawDir, `${slideId}.mp4`);
  const clip = join(rawDir, `${slideId}-5s.mp4`);

  console.log(`Encoding ${slideId}…`);
  runFfmpeg([
    "-y",
    "-i",
    webm,
    "-vf",
    `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=0xf4f7f5,fps=24,format=yuv420p`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-an",
    "-movflags",
    "+faststart",
    mp4,
  ]);
  // Skip page-load / scroll setup so the 5s clip starts on this slide's animation.
  const setupSec = 1.05;
  runFfmpeg([
    "-y",
    "-ss",
    String(setupSec),
    "-i",
    mp4,
    "-vf",
    `tpad=stop_mode=clone:stop_duration=3,trim=duration=${SLIDE_SEC},setpts=PTS-STARTPTS,fps=24,format=yuv420p`,
    "-an",
    "-t",
    String(SLIDE_SEC),
    clip,
  ]);

  const before = join(rawDir, "before.mp4");
  const after = join(rawDir, "after.mp4");
  const start = slideIndex * SLIDE_SEC;
  const afterStart = start + SLIDE_SEC;

  console.log("Splitting original…");
  runFfmpeg(["-y", "-i", animated, "-t", String(start), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-an", "-pix_fmt", "yuv420p", before]);
  runFfmpeg(["-y", "-ss", String(afterStart), "-i", animated, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-an", "-pix_fmt", "yuv420p", after]);

  const list = join(rawDir, "concat.txt");
  writeFileSync(list, [before, clip, after].map((p) => `file '${p.replace(/\\/g, "/")}'`).join("\n"));

  const outTmp = join(rawDir, "animated-new.mp4");
  console.log("Concat…");
  runFfmpeg(["-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", outTmp]);

  const bak = join(here, "mayfly-animated.bak.mp4");
  if (existsSync(bak)) rmSync(bak);
  renameSync(animated, bak);
  renameSync(outTmp, animated);
  console.log(`Updated ${animated} (${slideId})`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
