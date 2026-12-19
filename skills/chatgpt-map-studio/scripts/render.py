#!/usr/bin/env python3
"""Render a local, trusted Python scene into a verified, constant-rate MP4 or a board."""
import argparse
from fractions import Fraction
import importlib.util
import json
import math
import re
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from PIL import Image, ImageOps


def load_scene(path):
    spec = importlib.util.spec_from_file_location("user_scene", path.resolve())
    module = importlib.util.module_from_spec(spec)
    sys.path.insert(0, str(path.resolve().parent))
    spec.loader.exec_module(module)
    if not callable(getattr(module, "frame", None)):
        raise ValueError("The scene must define frame(seconds, size) returning a Pillow image.")
    return module


def frame(module, t, size, supersample):
    draw_size = tuple(round(v * supersample) for v in size)
    image = module.frame(t, draw_size)
    if not isinstance(image, Image.Image) or image.size != draw_size:
        raise ValueError(f"frame({t:.4f}) returned the wrong image dimensions")
    if image.mode == "RGBA":
        raise ValueError("Composite the scene over its intended background before MP4 export.")
    image = image.convert("RGB")
    return image.resize(size, Image.Resampling.LANCZOS) if image.size != size else image


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("scene", type=Path)
    cli.add_argument("output", type=Path, help="MP4 output, or a PNG/JPEG for --board")
    cli.add_argument("--palette", type=Path, help="JSON object of named #rrggbb scene color overrides")
    cli.add_argument("--size", help="Output width x height, e.g. 1920x1080")
    cli.add_argument("--fps", type=int, help="Frames per second; default 60 for a movie, 24 for animated proofs")
    cli.add_argument("--supersample", type=float, default=1.5)
    cli.add_argument("--start", type=float, default=0)
    cli.add_argument("--end", type=float, help="Exclusive absolute end in seconds")
    cli.add_argument("--audio", type=Path, help="Audio on the same absolute clock, starting at zero")
    kind = cli.add_mutually_exclusive_group()
    kind.add_argument("--board", action="store_true", help="Draw twelve representative frames to a single image")
    kind.add_argument("--animated-preview", action="store_true", help="Pillow-only moving .webp or .gif, without sound")
    args = cli.parse_args()
    scene = load_scene(args.scene)
    if args.palette:
        if not isinstance(getattr(scene, "PALETTE", None), dict):
            cli.error("This scene must expose a PALETTE dictionary to accept color overrides.")
        try:
            overrides = json.loads(args.palette.read_text(encoding="utf-8"))
        except (OSError, ValueError) as error:
            cli.error(f"Cannot read palette: {error}")
        if not isinstance(overrides, dict) or not overrides:
            cli.error("Palette must be a JSON object with one or more role names.")
        for role, color in overrides.items():
            if role not in scene.PALETTE:
                cli.error(f"Unknown palette role {role!r}. Available: {', '.join(sorted(scene.PALETTE))}")
            if not isinstance(color, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                cli.error(f"Palette role {role!r} needs a six-digit #rrggbb color.")
        scene.PALETTE.update(overrides)
    size = tuple(map(int, args.size.lower().split("x"))) if args.size else tuple(scene.SIZE)
    if args.animated_preview and not args.size:
        scale = min(1, 480 / max(size))
        size = tuple(max(2, 2 * round(v*scale/2)) for v in size)
    if args.fps is None:
        args.fps = 24 if args.animated_preview else 60
    if len(size) != 2 or any(v < 2 or v % 2 for v in size):
        cli.error("H.264 output needs positive even width and height")
    if args.fps < 1 or not math.isfinite(args.supersample) or args.supersample < 1:
        cli.error("FPS must be positive and supersampling must be at least 1")
    end = args.end if args.end is not None else scene.DURATION
    if not 0 <= args.start < end <= scene.DURATION:
        cli.error("Clip interval must fit inside the authored scene")
    if args.audio and not args.audio.is_file():
        cli.error("The requested audio file is missing")
    # A clip is a subset of the master frame grid, also when its endpoints fall between frames.
    first = math.ceil(args.start * args.fps - 1e-9)
    stop = math.ceil(end * args.fps - 1e-9)
    count = stop - first
    if count < 1:
        cli.error("No output frame lands within the requested interval")
    out = args.output.resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    thumb = (288, 162) if size[0] >= size[1] else (108, 192)
    probes = sorted(set(round(i * (count - 1) / 11) for i in range(12)))
    if args.board:
        board = Image.new("RGB", (4 * thumb[0], 3 * thumb[1]), "#16191b")
        for j, offset in enumerate(probes):
            width = min(size[0], 640)
            sample = (width, max(1, round(width * size[1] / size[0])))
            still = frame(scene, (first + offset) / args.fps, sample, args.supersample)
            tile = ImageOps.contain(still, thumb)
            board.paste(tile, (thumb[0] * (j % 4), thumb[1] * (j // 4)))
        board.save(out)
        return

    if args.animated_preview:
        if out.suffix.lower() not in (".webp", ".gif") or args.audio:
            cli.error("Use a .webp or .gif path without --audio for a silent moving proof.")
        if count * size[0] * size[1] * 4 > 90 * 1024**2:
            cli.error("Moving proof exceeds the in-memory frame budget. Reduce its size, clip length or FPS.")
        if out.suffix.lower() == ".gif" and args.fps > 50:
            cli.error("Use WebP or a lower GIF frame rate for a useful duration per frame.")
        stills = [frame(scene, k / args.fps, size, args.supersample) for k in range(first, stop)]
        quantum = 10 if out.suffix.lower() == ".gif" else 1
        delay = [quantum * (round((k+1)*1000/(args.fps*quantum))-round(k*1000/(args.fps*quantum)))
                 for k in range(count)]
        with TemporaryDirectory(dir=out.parent) as scratch:
            encoded = Path(scratch) / out.name
            stills[0].save(encoded, save_all=True, append_images=stills[1:], duration=delay, loop=0)
            with Image.open(encoded) as probe:
                if count > 1 and probe.n_frames == 1 and not getattr(scene, "INTENTIONAL_STILL", False):
                    raise ValueError("Animated proof contains only one frame")
                print(f"Verified {probe.format} proof, {probe.n_frames} stored frames, {size[0]}×{size[1]}, silent.")
            encoded.replace(out)
        return

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        try:
            from imageio_ffmpeg import get_ffmpeg_exe
            ffmpeg = get_ffmpeg_exe()
        except ImportError:
            cli.error("MP4 needs FFmpeg or imageio-ffmpeg. Use --animated-preview or --board with Pillow.")
    with TemporaryDirectory(dir=out.parent) as temp:
        encoded = Path(temp) / "master.mp4"
        chosen = args.audio
        if not chosen and callable(getattr(scene, "write_audio", None)):
            chosen = Path(temp) / "design.wav"
            scene.write_audio(chosen, scene.DURATION)
        cmd = [ffmpeg, "-nostdin", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
               "-s", f"{size[0]}x{size[1]}", "-r", str(args.fps), "-i", "pipe:0"]
        if chosen:
            cmd += ["-ss", str(first / args.fps), "-i", str(chosen), "-map", "0:v:0", "-map", "1:a:0",
                    "-af", "apad", "-c:a", "aac", "-b:a", "192k"]
        cmd += ["-t", f"{count / args.fps:.12f}", "-c:v", "libx264", "-threads", "2", "-preset", "fast",
                "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(encoded)]
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
        try:
            for offset in range(count):
                image = frame(scene, (first + offset) / args.fps, size, args.supersample)
                proc.stdin.write(image.tobytes())
            proc.stdin.close()
            if proc.wait():
                raise RuntimeError("FFmpeg could not encode the project")
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
        # Decode every frame. framemd5 is available even where ffprobe is not.
        decoded = subprocess.check_output([ffmpeg, "-nostdin", "-v", "error", "-xerror", "-i", str(encoded),
                                           "-map", "0:v:0", "-f", "framemd5", "-"], text=True)
        rows = [line.split(",") for line in decoded.splitlines() if line and not line.startswith("#")]
        if len(rows) != count:
            raise ValueError(f"Decoded {len(rows)} frames; expected {count}")
        if any(int(row[2]) != i or int(row[3]) != 1 for i,row in enumerate(rows)):
            raise ValueError("Decoded presentation timestamps are discontinuous")
        timebase = next(line.split(": ", 1)[1] for line in decoded.splitlines() if line.startswith("#tb 0:"))
        if Fraction(timebase) != Fraction(1, args.fps):
            raise ValueError("Decoded clock differs from the requested frame rate")
        signatures = [row[-1].strip() for row in rows]
        if count > 1 and len(set(signatures)) == 1 and not getattr(scene, "INTENTIONAL_STILL", False):
            raise ValueError("Encoded film is completely static; inspect the scene clock")
        report = dict(width=size[0], height=size[1], fps=args.fps, frames=count,
                      duration=count/args.fps, uniqueDecodedFrames=len(set(signatures)), audio=bool(chosen),
                      firstSourceFrame=first, decodedTimebase=timebase, supersample=args.supersample)
        if isinstance(getattr(scene, "PALETTE", None), dict):
            report["palette"] = {key: value for key, value in scene.PALETTE.items()
                                 if isinstance(value, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", value)}
        if ffprobe := shutil.which("ffprobe"):
            result = json.loads(subprocess.check_output([ffprobe, "-v", "error", "-show_streams",
                                                        "-of", "json", str(encoded)]))
            video = next(s for s in result["streams"] if s["codec_type"] == "video")
            if (video["width"], video["height"]) != size or video["codec_name"] != "h264":
                raise ValueError("Container dimensions or codec differ from delivery")
            if bool(chosen) != any(s["codec_type"] == "audio" for s in result["streams"]):
                raise ValueError("Container audio stream does not match the scene")
            report["codec"] = video["codec_name"]
        if chosen:
            subprocess.run([ffmpeg, "-nostdin", "-v", "error", "-xerror", "-i", str(encoded),
                            "-map", "0:a:0", "-f", "null", "-"], check=True)
        encoded.replace(out)
        receipt = out.with_suffix(".qa.json")
        receipt.write_text(json.dumps(report, indent=2) + "\n")
        print(json.dumps(report))


if __name__ == "__main__":
    main()
