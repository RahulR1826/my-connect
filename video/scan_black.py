# Flags frames with a solid pure-black patch (NaN artefact) inside an otherwise lit frame.
import subprocess, sys, numpy as np
FF = "D:/sih_2nd_ps_video/node_modules/ffmpeg-static/ffmpeg.exe"; w, h, fps = 480, 270, 6
p = subprocess.Popen([FF, "-v", "error", "-i", sys.argv[1], "-vf", f"fps={fps},scale={w}:{h}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
i = 0; bad = []
while True:
    b = p.stdout.read(w * h * 3)
    if len(b) < w * h * 3: break
    f = np.frombuffer(b, np.uint8).reshape(h, w, 3); blk = f.max(2) <= 3
    if f.mean() > 12:
        # 8x8-cell grid: a cell that is fully black while its neighbours are not
        c = blk.reshape(h // 6, 6, w // 6, 6).all((1, 3))
        if c.sum() >= 4:
            from scipy.ndimage import label
            lab, n = label(c); sizes = np.bincount(lab.ravel())[1:]
            if n and sizes.max() >= 4 and sizes.max() < c.size * 0.15: bad.append(round(i / fps, 2))
    i += 1
print("frames scanned", i, "suspect times", bad[:60])
