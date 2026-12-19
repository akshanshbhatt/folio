#!/usr/bin/env python3
"""Resolve editorial word/phrase cues on an aligned voice clock. No models required."""
import argparse
import json
import math
from pathlib import Path
import re
import unicodedata


def token(value):
    text = unicodedata.normalize("NFKC", value).casefold().replace("’", "'")
    return re.sub(r"[^\w]+", "", text)


def resolve(words, cues, fps, speech_start):
    if isinstance(words, dict):
        if "words" in words:
            words = words["words"]
        else:
            words = [word for segment in words["segments"] for word in segment["words"]]
    if not isinstance(words, list) or not words or fps <= 0 or not math.isfinite(speech_start):
        raise ValueError("Supply timed words, a positive FPS and a finite voice start")
    tokens = []
    previous_start = -1.0
    for item in words:
        start, end = item["start"], item["end"]
        name = token(item.get("text", item.get("word", "")))
        if not name or not (math.isfinite(start) and math.isfinite(end) and 0 <= start <= end and start >= previous_start):
            raise ValueError(f"Invalid word record: {item}")
        tokens.append(name)
        previous_start = start
    output = {}
    for cue in cues:
        key = cue["id"]
        if not key or key in output:
            raise ValueError(f"Empty or repeated cue id: {key}")
        target = [token(word) for word in cue["phrase"].split()]
        if not target or not all(target):
            raise ValueError(f"Empty cue phrase in {key}")
        matches = [i for i in range(len(words)-len(target)+1) if tokens[i:i+len(target)] == target]
        if not matches:
            raise ValueError(f"Unmatched phrase for {key}: {cue['phrase']}")
        if len(matches) > 1 and "occurrence" not in cue:
            raise ValueError(f"{key}: give a one-based occurrence for this repeated phrase")
        occurrence = cue.get("occurrence", 1)
        if type(occurrence) is not int or not 1 <= occurrence <= len(matches):
            raise ValueError(f"{key}: invalid occurrence")
        first = matches[occurrence - 1]
        edge = cue.get("edge", "start")
        if edge not in ("start", "end"):
            raise ValueError(f"{key}: edge must be start or end")
        i = first if edge == "start" else first+len(target)-1
        sec = words[i][edge] + speech_start + cue.get("offsetSeconds", 0)
        if not math.isfinite(sec) or sec < 0:
            raise ValueError(f"{key}: cue falls before frame zero or has nonfinite timing")
        output[key] = {"seconds": sec, "frame": math.floor(sec*fps+.5), "phrase": cue["phrase"],
                       "occurrence": occurrence, "matchedWords": [first+1, first+len(target)]}
    return {"fps": fps, "speechStartSeconds": speech_start, "events": output}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("words", type=Path)
    cli.add_argument("cues", type=Path)
    cli.add_argument("--fps", type=int, default=60)
    cli.add_argument("--speech-start", type=float, default=0)
    cli.add_argument("--out", type=Path, required=True)
    a = cli.parse_args()
    try:
        result = resolve(json.loads(a.words.read_text()), json.loads(a.cues.read_text()), a.fps, a.speech_start)
    except (ValueError, KeyError, TypeError) as exc:
        cli.error(str(exc))
    a.out.write_text(json.dumps(result, indent=2, ensure_ascii=False)+"\n")


if __name__ == "__main__":
    main()
