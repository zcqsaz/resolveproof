"""Render the edited ResolveProof production walkthrough from real capture files.

Usage: python release/make_demo.py --check
       python release/make_demo.py --encode-block
       python release/make_demo.py --render
"""

import argparse
import asyncio
import json
import math
import re
import subprocess
import tempfile
from pathlib import Path

import edge_tts
from PIL import Image, ImageDraw, ImageFont


HERE = Path(__file__).resolve().parent
CAPTURE = HERE / "capture"
STORYBOARD = HERE / "storyboard.json"
MOVIE = HERE / "ResolveProof-demo.mp4"
SUBTITLES = HERE / "ResolveProof-demo.srt"
SIZE = (1920, 1080)
FPS = 24
EXTENSIONS = (".mp4", ".mov", ".webm", ".png", ".jpg", ".jpeg", ".webp")


def run(*args, cwd=None):
    subprocess.run(args, cwd=cwd, check=True)


def duration(path):
    value = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
        text=True,
    )
    return float(value.strip())


def capture_for(name):
    for ext in EXTENSIONS:
        path = CAPTURE / (name + ext)
        if path.is_file():
            return path
    return None


def font(size, bold=False):
    names = ("segoeuib.ttf", "arialbd.ttf") if bold else ("segoeui.ttf", "arial.ttf")
    for name in names:
        path = Path("C:/Windows/Fonts") / name
        if path.exists():
            return ImageFont.truetype(str(path), size)
    return ImageFont.load_default()


def overlay(path, heading, provenance):
    image = Image.new("RGBA", SIZE, (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, SIZE[0], 76), fill=(17, 27, 42, 255))
    draw.rectangle((0, 958, SIZE[0], SIZE[1]), fill=(17, 27, 42, 255))
    draw.text((40, 15), heading, font=font(37, True), fill=(255, 255, 255))
    label = provenance
    small = font(19)
    width = draw.textbbox((0, 0), label, font=small)[2]
    draw.text((SIZE[0] - width - 40, 28), label, font=small, fill=(185, 208, 224))
    image.save(path)


def timestamp(seconds):
    millis = round(seconds * 1000)
    return f"{millis // 3600000:02}:{millis // 60000 % 60:02}:{millis // 1000 % 60:02},{millis % 1000:03}"


async def speech(text, voice, path):
    for attempt in range(3):
        boundaries = []
        try:
            with path.open("wb") as output:
                async for chunk in edge_tts.Communicate(text, voice, rate="-4%").stream():
                    if chunk["type"] == "audio":
                        output.write(chunk["data"])
                    elif chunk["type"] == "SentenceBoundary":
                        boundaries.append((chunk["offset"] / 10_000_000, (chunk["offset"] + chunk["duration"]) / 10_000_000, chunk["text"].strip()))
            if path.stat().st_size:
                return boundaries
        except Exception:
            if attempt == 2:
                raise
        await asyncio.sleep(attempt + 1)
    raise RuntimeError("Edge TTS returned empty audio")


def scene_subtitles(text, boundaries, audio_seconds, start):
    if not boundaries:
        sentences = [item.strip() for item in re.findall(r"[^.!?]+[.!?]?", text) if item.strip()]
        total = sum(len(item) for item in sentences)
        offset = 0
        boundaries = []
        for sentence in sentences:
            begin = audio_seconds * offset / total
            offset += len(sentence)
            boundaries.append((begin, audio_seconds * offset / total, sentence))
    captions = []
    for begin, end, sentence in boundaries:
        words = sentence.split()
        count = min(max(1, math.ceil(len(sentence) / 58), math.ceil(len(words) / 11)), max(1, len(words) // 3))
        groups = []
        offset = 0
        weak_ending = {"a", "an", "the", "and", "or", "but", "to", "for", "of", "in", "on", "with", "at", "from", "because", "should", "would", "could", "one", "this", "that", "its", "their", "is", "are", "was", "were", "has", "have", "had", "not", "each", "while", "possible", "resolved", "synthetic", "applicable", "reviewed", "public", "production", "library", "confluence", "jira", "closure", "checkout"}
        weak_start = {"and", "or", "but", "of", "for", "to", "in", "with", "as", "is", "are", "was", "were"}
        for group_index in range(count - 1):
            remaining_groups = count - group_index
            target = len(" ".join(words[offset:])) / remaining_groups
            end_options = range(offset + 3, len(words) - 3 * (remaining_groups - 1) + 1)
            split = min(end_options, key=lambda point: (
                abs(len(" ".join(words[offset:point])) - target)
                + (35 if words[point - 1].lower().strip(".,;:!?\"") in weak_ending else 0)
                + (20 if words[point].lower().strip(".,;:!?\"") in weak_start else 0)
                + (15 if len(" ".join(words[offset:point])) > 68 else 0)
            ))
            groups.append(" ".join(words[offset:split]))
            offset = split
        groups.append(" ".join(words[offset:]))
        weights = [len(group) for group in groups]
        total = sum(weights)
        position = 0
        for group, weight in zip(groups, weights):
            first = start + begin + (end - begin) * position / total
            position += weight
            last = start + begin + (end - begin) * position / total
            captions.append((first, last, group))
    for index, (first, last, caption) in enumerate(captions):
        next_start = captions[index + 1][0] if index + 1 < len(captions) else start + audio_seconds + 0.25
        captions[index] = (first, min(max(first + 0.35, last + 0.08), next_start - 0.04), caption)
    return captions


def encode_block_capture():
    source = CAPTURE / "block-live"
    record = json.loads((source / "capture.json").read_text(encoding="utf-8"))
    frames = record["frames"]
    offsets = [frame["offsetMs"] for frame in frames]
    if len(frames) < 2 or offsets != sorted(offsets) or offsets[0] != 0:
        raise ValueError("The real capture offsets are incomplete or out of order")
    lines = ["ffconcat version 1.0"]
    edited_ms = 0
    for index, frame in enumerate(frames):
        image = source / frame["file"]
        if not image.is_file():
            raise FileNotFoundError(image)
        next_offset = offsets[index + 1] if index + 1 < len(frames) else record["durationMs"]
        raw_ms = next_offset - offsets[index]
        # The nine-second capture gap is a tool wait. Keep one second of that real frame.
        hold_ms = min(raw_ms, 1000) if raw_ms > 3000 else raw_ms
        edited_ms += hold_ms
        lines.extend((f"file '{image.as_posix()}'", f"duration {hold_ms / 1000:.3f}"))
    lines.append(f"file '{(source / frames[-1]['file']).as_posix()}'")
    target = CAPTURE / "04-rpq2-blocked.mp4"
    with tempfile.TemporaryDirectory(prefix="resolveproof-frames-") as folder:
        manifest = Path(folder) / "frames.ffconcat"
        manifest.write_text("\n".join(lines) + "\n", encoding="utf-8")
        run(
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-threads", "2", "-filter_threads", "2",
            "-f", "concat", "-safe", "0", "-i", str(manifest), "-vf", f"fps={FPS}",
            "-t", f"{edited_ms / 1000:.3f}", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "19",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(target),
        )
    print(f"Encoded {target.name}: {duration(target):.2f}s from {record['durationMs'] / 1000:.2f}s real capture; one tool-wait gap shortened")


def render_scene(source, layer, audio, seconds, target):
    still = source.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp")
    source_args = ["-loop", "1", "-framerate", str(FPS), "-i", str(source)] if still else ["-i", str(source)]
    video_filter = (
        f"[0:v]fps={FPS},setpts=PTS-STARTPTS,scale=1920:882:force_original_aspect_ratio=decrease,"
        "pad=1920:882:(ow-iw)/2:(oh-ih)/2:color=0xE5EBF0,"
        "pad=1920:1080:0:76:color=0x111B2A,"
        f"tpad=stop_mode=clone:stop_duration=300,trim=duration={seconds:.3f},setsar=1[base];"
        "[base][1:v]overlay=0:0:format=auto,format=yuv420p[v]"
    )
    run(
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-threads", "2", "-filter_threads", "2",
        *source_args, "-i", str(layer), "-i", str(audio), "-filter_complex", video_filter,
        "-map", "[v]", "-map", "2:a", "-af", "adelay=250:all=1,apad", "-t", f"{seconds:.3f}",
        "-r", str(FPS), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2",
        str(target),
    )


async def render(storyboard, sources):
    captions = []
    elapsed = 0.0
    with tempfile.TemporaryDirectory(prefix="resolveproof-demo-") as folder:
        temp = Path(folder)
        clips = []
        for index, (scene, source) in enumerate(zip(storyboard["scenes"], sources)):
            audio = temp / f"audio-{index:02}.mp3"
            layer = temp / f"overlay-{index:02}.png"
            clip = temp / f"scene-{index:02}.mp4"
            boundaries = await speech(scene["narration"], storyboard["voice"], audio)
            audio_seconds = duration(audio)
            scene_seconds = max(audio_seconds + 1.15, duration(source) + 0.4 if source.suffix.lower() in (".mp4", ".mov", ".webm") else 0)
            if source.suffix.lower() in (".mp4", ".mov", ".webm"):
                provenance = "REAL OPERATION CAPTURE  ·  WAIT EDITED  ·  SYNTHETIC QA"
            elif scene["capture"] == "10-install":
                provenance = "PRODUCTION INSTALL PAGE"
            else:
                provenance = "PRODUCTION SCREENSHOT  ·  SYNTHETIC QA FIXTURE"
            overlay(layer, scene["heading"], provenance)
            render_scene(source, layer, audio, scene_seconds, clip)
            captions.extend(scene_subtitles(scene["narration"], boundaries, audio_seconds, elapsed + 0.25))
            elapsed += duration(clip)
            clips.append(clip)
            print(f"{scene['id']}: {scene_seconds:.1f}s from {source.name}")

        if elapsed >= 285:
            raise RuntimeError(f"Demo duration {elapsed:.1f}s exceeds the under-five-minute requirement.")
        SUBTITLES.write_text(
            "\n\n".join(f"{i}\n{timestamp(a)} --> {timestamp(b)}\n{text}" for i, (a, b, text) in enumerate(captions, 1)) + "\n",
            encoding="utf-8",
        )
        listing = temp / "clips.txt"
        listing.write_text("\n".join(f"file '{clip.name}'" for clip in clips) + "\n", encoding="utf-8")
        joined = temp / "joined.mp4"
        run("ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(listing), "-c", "copy", str(joined), cwd=temp)
        style = "FontName=Segoe UI,FontSize=10,PrimaryColour=&H00FFFFFF,OutlineColour=&H002A1B11,BorderStyle=1,Outline=0.4,Shadow=0,MarginV=7,MarginL=18,MarginR=18,Alignment=2"
        run(
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-threads", "2", "-filter_threads", "2",
            "-i", str(joined), "-vf", f"subtitles={SUBTITLES.name}:force_style='{style}'",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
            "-c:a", "copy", "-movflags", "+faststart", str(MOVIE), cwd=HERE,
        )
    print(f"Rendered {MOVIE.name} ({duration(MOVIE):.1f}s) and {SUBTITLES.name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    choice = parser.add_mutually_exclusive_group(required=True)
    choice.add_argument("--check", action="store_true", help="list the expected real capture files")
    choice.add_argument("--encode-block", action="store_true", help="encode the timestamped RPQ-2 real frame capture")
    choice.add_argument("--render", action="store_true", help="generate narration, subtitles, and MP4")
    args = parser.parse_args()
    if args.encode_block:
        encode_block_capture()
        return
    storyboard = json.loads(STORYBOARD.read_text(encoding="utf-8"))
    scenes = storyboard["scenes"]
    sources = [capture_for(scene["capture"]) for scene in scenes]
    print(f"{len(scenes)} scenes, {sum(len(scene['narration'].split()) for scene in scenes)} spoken words")
    for scene, source in zip(scenes, sources):
        print(f"{scene['capture']}: {source.name if source else 'MISSING'}")
    if args.check:
        return
    missing = [scene["capture"] for scene, source in zip(scenes, sources) if source is None]
    if missing:
        raise SystemExit(f"Missing real captures in {CAPTURE}: {', '.join(missing)}")
    asyncio.run(render(storyboard, sources))


if __name__ == "__main__":
    main()
