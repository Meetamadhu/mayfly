/**
 * Record pitch.html animations to MP4 via Playwright + ffmpeg.
 * Run: node deck/capture-pitch.mjs
 */
import { chromium } from "playwright";
import { mkdirSync, existsSync, rmSync, renameSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const htmlPath = join(here, "pitch.html");
const rawDir = join(here, "video-raw");
const ffmpeg =
  process.env.FFMPEG ||
  "C:\\Users\\madhu\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-9.1-full_build\\bin\\ffmpeg.exe";

const SLIDES = ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"];
const HOLD_MS = 3200;
const W = 1920;
const H = 1080;

function runFfmpeg(args) {
  const result = spawnSync(ffmpeg, args, { encoding: "utf8" });
  if (result.status !== 0) {
    console.error(result.stderr || result.stdout);
    throw new Error(`ffmpeg failed (${result.status})`);
  }
}

async function recordOne(browser, slideId, outWebm) {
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
  await page.waitForTimeout(100);

  await page.evaluate((id) => {
    const slide = document.querySelector(`#${id} .slide`);
    if (!slide) return;
    void slide.offsetWidth;
    slide.classList.add("inview");
    slide.querySelectorAll(".logo").forEach((l) => l.classList.add("play"));
  }, slideId);

  await page.waitForTimeout(HOLD_MS);
  await context.close();

  const files = readdirSync(rawDir).filter((f) => f.endsWith(".webm") && !f.startsWith("s"));
  const newest = files
    .map((f) => ({ f, t: statSync(join(rawDir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)[0];
  if (!newest) throw new Error(`No webm for ${slideId}`);
  const src = join(rawDir, newest.f);
  if (existsSync(outWebm)) rmSync(outWebm);
  renameSync(src, outWebm);
}

async function main() {
  if (existsSync(rawDir)) rmSync(rawDir, { recursive: true, force: true });
  mkdirSync(rawDir, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const webms = [];

  for (const id of SLIDES) {
    console.log(`Recording ${id}…`);
    const webm = join(rawDir, `${id}.webm`);
    await recordOne(browser, id, webm);
    webms.push(webm);
  }
  await browser.close();

  const clips = [];
  for (const id of SLIDES) {
    const webm = join(rawDir, `${id}.webm`);
    const mp4 = join(here, `mayfly-pitch-${id}.mp4`);
    console.log(`Encoding ${id}…`);
    runFfmpeg([
      "-y",
      "-i",
      webm,
      "-vf",
      "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x020805,fps=30,format=yuv420p",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-an",
      "-movflags",
      "+faststart",
      mp4,
    ]);
    clips.push(mp4);
  }

  const list = join(rawDir, "concat.txt");
  writeFileSync(list, clips.map((p) => `file '${p.replace(/\\/g, "/")}'`).join("\n"));

  const full = join(here, "mayfly-pitch.mp4");
  console.log("Building full deck…");
  runFfmpeg(["-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", full]);

  console.log(`\nDone.`);
  console.log(`Full: ${full}`);
  for (const c of clips) console.log(`Clip: ${c}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
