"""
Per-slide narration for mayfly-animated.mp4.
Holds each 5s slide (freeze last frame) until that slide's audio finishes.
"""
from __future__ import annotations

import asyncio
import json
import subprocess
import wave
from pathlib import Path

import edge_tts

HERE = Path(__file__).resolve().parent
VIDEO = HERE / "mayfly-animated.mp4"
OUT = HERE / "mayfly-animated-narrated.mp4"
WORK = HERE / "narration-sync"
FFMPEG = Path(
    r"C:\Users\madhu\AppData\Local\Microsoft\WinGet\Packages"
    r"\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe"
    r"\ffmpeg-9.1-full_build\bin\ffmpeg.exe"
)
FFPROBE = FFMPEG.with_name("ffprobe.exe")

SLIDE_SEC = 5.0
LEAD_SEC = 0.55  # let cards/words start before voice
TAIL_SEC = 0.3
GAP_SEC = 0.12  # short breath between explaining beats
# Explanatory delivery: clearer pace, brighter base, lifts on hooks
RATE = "-5%"
VOICE = "en-US-ChristopherNeural"
PITCH_BASE = "+6Hz"
PITCH_LIFT = "+16Hz"

# Beats per slide. First / punch lines use the higher tone.
SCRIPTS: list[list[str]] = [
    # 1 title
    [
        "Mayfly.",
        "A live preview for every pull request.",
        "And it sleeps when nobody is looking.",
    ],
    # 2 problem
    [
        "Here's the problem.",
        "Reviewers cannot see the change — a diff shows code, not behaviour.",
        "Always-on previews cost money.",
        "And nobody cleans up.",
    ],
    # 3 difference
    [
        "So what's the difference?",
        "Shared staging versus a preview per pull request.",
        "On the left, everyone shares one environment, and asks which branch is on it.",
        "On the right, each pull request gets its own — awake while someone looks, asleep when idle, removed on merge.",
    ],
    # 4 idea
    [
        "The idea, in one picture.",
        "One pull request — four things happen by themselves.",
        "Build starts. The link lands on the pull request.",
        "It sleeps when idle. And it is removed on close.",
    ],
    # 5 solution
    [
        "The solution.",
        "One link per pull request, managed from open to delete.",
        "The pull request opens, and Mayfly builds it. The link appears.",
        "Idle — it sleeps. A visit wakes it. The pull request closes — and it is gone.",
    ],
    # 6 under the hood
    [
        "Under the hood.",
        "Three pull requests. Three previews. Each in its own state.",
        "Awake, asleep, or building.",
        "Close or merge — and the preview is removed.",
    ],
    # 7 cheap
    [
        "Why is it cheap?",
        "You pay for the minutes a preview is actually being used.",
        "Sleep when idle. A lifetime limit. Caps per developer.",
        "And a budget view, so you can see it.",
    ],
    # 8 saving
    [
        "Here's the saving.",
        "Awake only while someone is looking.",
        "Always-on runs all day.",
        "Mayfly sleeps between visits.",
    ],
    # 9 built
    [
        "What is built today?",
        "A working product.",
        "Board and admin. Review on the preview. Settings. Cost and schedules.",
        "Operations. And an installable app.",
    ],
    # 10 safe
    [
        "Safe by design.",
        "Pull-request code is untrusted — so previews are locked down.",
        "Locked-down containers. Docker behind a filter. Signed webhooks.",
        "Admin access. Encrypted variables. And an optional preview password.",
    ],
    # 11 status
    [
        "Where we are.",
        "Working product today.",
        "Before it is a business: no shared pool yet, logs stay in memory,",
        "no private board, and no team accounts.",
    ],
    # 12 model
    [
        "Business model — still a hypothesis.",
        "Who it is for.",
        "How it could be sold.",
        "And what we would measure with pilots.",
    ],
    # 13 next
    [
        "What comes next?",
        "Now: pilot with a few teams.",
        "Next: a private board and durable logs.",
        "Later: multi-server, accounts, and a managed hosted option.",
    ],
    # 14 close
    [
        "See it run.",
        "Open a pull request. Get a link.",
        "Let it sleep.",
        "Merge — and it is gone.",
    ],
]


def run(args: list[str]) -> None:
    r = subprocess.run(args, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr or r.stdout or f"failed: {args[:4]}")


def probe_duration(path: Path) -> float:
    out = subprocess.check_output(
        [
            str(FFPROBE),
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "json",
            str(path),
        ],
        text=True,
    )
    return float(json.loads(out)["format"]["duration"])


def write_silence_wav(path: Path, seconds: float, rate: int = 24000) -> None:
    n = int(rate * seconds)
    with wave.open(str(path), "w") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"\x00\x00" * n)


async def tts(text: str, mp3: Path, pitch: str) -> None:
    await edge_tts.Communicate(text, VOICE, rate=RATE, pitch=pitch).save(str(mp3))


def beat_pitch(index: int, total: int) -> str:
    """Hooks and punch lines a bit higher — like someone explaining with emphasis."""
    if index == 0 or index == total - 1 or index % 2 == 0:
        return PITCH_LIFT
    return PITCH_BASE


def build_slide_audio(idx: int, beats: list[str]) -> Path:
    lead = WORK / f"s{idx:02d}_lead.wav"
    gap = WORK / f"s{idx:02d}_gap.wav"
    tail = WORK / f"s{idx:02d}_tail.wav"
    out = WORK / f"s{idx:02d}.m4a"
    write_silence_wav(lead, LEAD_SEC)
    write_silence_wav(gap, GAP_SEC)
    write_silence_wav(tail, TAIL_SEC)

    parts: list[Path] = [lead]
    for i, beat in enumerate(beats):
        clip = WORK / f"s{idx:02d}_b{i}.mp3"
        pitch = beat_pitch(i, len(beats))
        asyncio.run(tts(beat, clip, pitch))
        parts.append(clip)
        if i < len(beats) - 1:
            parts.append(gap)
    parts.append(tail)

    inputs: list[str] = []
    for p in parts:
        inputs.extend(["-i", str(p)])
    n = len(parts)
    labels = "".join(f"[{i}:a]" for i in range(n))
    run(
        [
            str(FFMPEG),
            "-y",
            *inputs,
            "-filter_complex",
            f"{labels}concat=n={n}:v=0:a=1[a]",
            "-map",
            "[a]",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            str(out),
        ]
    )
    return out


def extend_video(src: Path, dur: float, dest: Path) -> None:
    """Play src then freeze last frame until dur."""
    src_dur = probe_duration(src)
    pad = max(0.0, dur - src_dur + 0.05)
    if pad < 0.05:
        run(
            [
                str(FFMPEG),
                "-y",
                "-i",
                str(src),
                "-t",
                f"{dur:.3f}",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "20",
                "-pix_fmt",
                "yuv420p",
                "-an",
                str(dest),
            ]
        )
        return
    # tpad stop_mode=clone holds last frame
    run(
        [
            str(FFMPEG),
            "-y",
            "-i",
            str(src),
            "-vf",
            f"tpad=stop_mode=clone:stop_duration={pad:.3f},fps=24,format=yuv420p",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "20",
            "-an",
            "-t",
            f"{dur:.3f}",
            str(dest),
        ]
    )


def main() -> None:
    assert VIDEO.exists(), VIDEO
    if WORK.exists():
        for p in WORK.glob("*"):
            p.unlink()
    else:
        WORK.mkdir()

    lines = []
    clips = []
    for i, beats in enumerate(SCRIPTS):
        start = i * SLIDE_SEC
        print(f"Slide {i+1}: TTS…")
        audio = build_slide_audio(i + 1, beats)
        aud_dur = probe_duration(audio)
        need = max(SLIDE_SEC, aud_dur)
        print(f"  audio {aud_dur:.2f}s → hold {need:.2f}s")

        cut = WORK / f"v{i+1:02d}_cut.mp4"
        held = WORK / f"v{i+1:02d}_held.mp4"
        muxed = WORK / f"v{i+1:02d}.mp4"

        run(
            [
                str(FFMPEG),
                "-y",
                "-ss",
                f"{start:.3f}",
                "-i",
                str(VIDEO),
                "-t",
                f"{SLIDE_SEC:.3f}",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "20",
                "-pix_fmt",
                "yuv420p",
                "-an",
                str(cut),
            ]
        )
        extend_video(cut, need, held)
        run(
            [
                str(FFMPEG),
                "-y",
                "-i",
                str(held),
                "-i",
                str(audio),
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                "-b:a",
                "128k",
                "-shortest",
                str(muxed),
            ]
        )
        clips.append(muxed)
        lines.append(f"file '{muxed.as_posix()}'")

    list_path = WORK / "concat.txt"
    list_path.write_text("\n".join(lines), encoding="utf-8")
    print("Concat…")
    run(
        [
            str(FFMPEG),
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(list_path),
            "-c",
            "copy",
            str(OUT),
        ]
    )
    # rewrite narration.txt as joined script for reference
    (HERE / "narration.txt").write_text("\n\n".join(" ".join(beats) for beats in SCRIPTS) + "\n", encoding="utf-8")
    print(f"Done {OUT} ({probe_duration(OUT):.1f}s)")


if __name__ == "__main__":
    main()
