#!/bin/bash
set -e
cd /d/myconnect/video
FF=D:/sih_2nd_ps_video/node_modules/ffmpeg-static/ffmpeg.exe
ls out/chunks4/c*.mp4 | sed 's#^out/#file D:/myconnect/video/out/#' > out/chunks4/list.txt
$FF -hide_banner -loglevel error -y -f concat -safe 0 -i out/chunks4/list.txt -i audio/mix3_final.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 256k -shortest -movflags +faststart out/MY_CONNECT_film_v3.mp4
$FF -hide_banner -loglevel error -y -i out/MY_CONNECT_film_v3.mp4 -c:v h264_nvenc -preset p6 -rc vbr -b:v 12M -maxrate 16M -bufsize 24M -c:a copy -movflags +faststart out/MY_CONNECT_film_v3_web.mp4
ls -la out/MY_CONNECT_film_v3*.mp4
