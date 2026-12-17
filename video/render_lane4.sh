#!/bin/bash
# Renders 30 s chunks in order; a finished chunk is kept, so a rerun resumes where it stopped.
cd /d/myconnect/video
for a in "$@"; do b=$((a+30)); f=out/chunks4/c$(printf '%03d' $a).mp4
  [ -s "$f" ] && continue
  node render.mjs video --from $a --to $b --film shots4 --samples 2 --out out/chunks4/tmp_$a.mp4 > out/chunks4/log_$a.txt 2>&1 && mv out/chunks4/tmp_$a.mp4 "$f" && echo "chunk $a done"
done
