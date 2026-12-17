#!/bin/bash
# Renders 30 s chunks in order; a finished chunk is kept, so a rerun resumes where it stopped.
cd /d/myconnect/video
for a in "$@"; do b=$((a+30)); f=out/chunks/c$(printf '%03d' $a).mp4
  [ -s "$f" ] && continue
  node render.mjs video --from $a --to $b --film shots2 --samples 2 --out out/chunks/tmp_$a.mp4 > out/chunks/log_$a.txt 2>&1 && mv out/chunks/tmp_$a.mp4 "$f" && echo "chunk $a done"
done
