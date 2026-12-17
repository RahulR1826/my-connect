#!/bin/bash
# Joins the six 30 s chunks and muxes the final mix: H.264 video copied, AAC 48 kHz 256k, faststart.
cd /d/myconnect/video; FF=D:/sih_2nd_ps_video/node_modules/ffmpeg-static/ffmpeg.exe
ls out/chunks/c*.mp4 | sed "s/^/file '/; s/$/'/; s#out/chunks/#D:/myconnect/video/out/chunks/#" > out/chunks/list.txt
$FF -hide_banner -loglevel error -y -f concat -safe 0 -i out/chunks/list.txt -i audio/mix_final.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 256k -ar 48000 -shortest -movflags +faststart out/MY_CONNECT_film_v2.mp4
$FF -hide_banner -i out/MY_CONNECT_film_v2.mp4 2>&1 | grep -E "Duration|Stream"
