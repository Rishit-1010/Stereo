#!/usr/bin/env python3
"""
Adds new songs to songs.js automatically.

How it is used
--------------
Upload an mp3 into a section folder of the repo, e.g.
    tracks/phonk/BAILA.LENTO.mp3      -> section "phonk"
    tracks/hindi/KESARIYA.mp3         -> section "hindi"
GitHub then runs this script (see .github/workflows/add-songs.yml). For every mp3 found in a section
folder that is not in songs.js yet, it works out:
    t  title      from the file name        (BAILA.LENTO.mp3 -> "Baila Lento")
    c  section    from the folder name
    g  label      a default for the section (edit it in songs.js if you like)
    d  duration   in seconds, read from the file
    n  loudness   offset in dB that brings the song to -14 LUFS (same as the other songs)
and writes one line for it into songs.js.
"""
import json, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SONGS_JS = os.path.join(ROOT, "songs.js")

# the five sections of the player and the label shown under the title by default
SECTIONS = {
    "phonk": "Phonk",
    "english": "English",
    "hindi": "Hindi",
    "instrumental": "Instrumental",
    "devotional": "Devotional",
}
TARGET_LUFS = -14.0   # every song is levelled to this loudness (never boosted, only turned down)


def run(cmd):
    """Runs a command and returns everything it printed (ffmpeg prints its report on stderr)."""
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return p.stdout


def duration_seconds(path):
    out = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path]).strip()
    return int(round(float(out.splitlines()[-1])))


def loudness_offset(path):
    """Integrated loudness (EBU R128) -> the dB offset that brings it to TARGET_LUFS, never above 0."""
    out = run(["ffmpeg", "-nostats", "-hide_banner", "-i", path, "-af", "ebur128=peak=true", "-f", "null", "-"])
    m = re.findall(r"^\s+I:\s+(-?\d+(?:\.\d+)?) LUFS", out, re.M)
    if not m:
        return 0.0
    return round(min(0.0, TARGET_LUFS - float(m[-1])), 1)


def clean_name(folder, name):
    """Spaces and odd characters would break the song's web address, so the file is renamed to letters, digits and dots."""
    stem, ext = os.path.splitext(name)
    safe = re.sub(r"[^A-Za-z0-9.\-]+", ".", stem).strip(".")
    safe = re.sub(r"\.{2,}", ".", safe) or "SONG"
    new = safe + ext.lower()
    if new != name:
        os.rename(os.path.join(folder, name), os.path.join(folder, new))
        print(f"renamed {name} -> {new}")
    return new


def title_from(name):
    stem = os.path.splitext(name)[0]
    words = [w for w in re.split(r"[._\-\s]+", stem) if w]
    return " ".join(w.capitalize() for w in words)


def main():
    src = open(SONGS_JS, encoding="utf-8").read()
    known = set(re.findall(r'f:\s*"([^"]+)"', src))
    added = []
    for sec in SECTIONS:
        folder = os.path.join(ROOT, "tracks", sec)
        if not os.path.isdir(folder):
            continue
        for name in sorted(os.listdir(folder)):
            if not name.lower().endswith(".mp3"):
                continue
            name = clean_name(folder, name)
            rel = f"tracks/{sec}/{name}"
            if rel in known:
                continue
            path = os.path.join(folder, name)
            try:
                d, n = duration_seconds(path), loudness_offset(path)
            except Exception as e:           # a broken file must not block the others
                print(f"skipped {rel}: {e}")
                continue
            entry = ('  { t: %s, c: "%s", g: "%s",\n    d: %d, f: "%s", n: %s },\n'
                     % (json.dumps(title_from(name), ensure_ascii=False), sec, SECTIONS[sec], d, rel, n))
            added.append((entry, title_from(name)))
            print(f"added {rel}: {d}s, {n} dB")
    if not added:
        print("no new songs")
        return
    # the new lines go just before the closing  ];  of the list
    end = src.rindex("];")
    out = src[:end] + "".join(e for e, _ in added) + src[end:]
    open(SONGS_JS, "w", encoding="utf-8").write(out)
    # the workflow reads this to write the commit message
    with open(os.path.join(ROOT, ".added-songs.txt"), "w", encoding="utf-8") as fh:
        fh.write(", ".join(t for _, t in added))


if __name__ == "__main__":
    sys.exit(main())
