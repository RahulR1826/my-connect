# MY CONNECT film mix: narration (Kokoro) + music bed (Mixkit "House Vibez", free licence, via video-shotcraft) + synthesized SFX synced to film/shots4.js.
import json, re, numpy as np, soundfile as sf
from scipy.signal import resample_poly
from scipy.signal import fftconvolve, butter, sosfilt
SR = 48000; DUR = 180.0; N = int(SR * DUR); rng = np.random.default_rng(7)
src = open(r"D:\sih_2nd_ps_video\music\mix.py", encoding="utf-8").read().split("\n")
exec("\n".join(src[7:75]))   # helper synths: place, env, lp/hp/bp, reverb, sub_boom, impact, braam, whoosh, riser, reverse_swell, tick, tone, chime, thump, glitch
film = open(r"D:\myconnect\video\film\shots4.js", encoding="utf-8").read()
TXL = [(float(a), b) for a, b in re.findall(r"\[([\d.]+), '(\w+)', [\d.]+\]", film.split("const TXL = [")[1].split("].map")[0])]
HITS = [tuple(map(float, h)) for h in re.findall(r"\[([\d.]+), ([\d.]+), ([\d.]+)\]", film.split("export const HITS = [")[1].split("];")[0])]
CH = [float(a) for a, _ in re.findall(r"\[([\d.]+), '([^']+)'\]", film.split("export const CHAPTERS = [")[1].split("];")[0])]
CUES = [(float(a), b) for a, b in re.findall(r"\[([\d.]+), '(\w+)'\]", film.split("export const CUES = [")[1].split("];")[0])]
fx = zeros()
def ring(t, g=0.32):   # telephone double ring
    n = int(0.4 * SR); tt = np.arange(n) / SR; b = (np.sin(2*np.pi*400*tt) + np.sin(2*np.pi*450*tt)) * 0.5 * np.minimum(1, tt/0.01) * np.minimum(1, (0.4-tt)/0.02)
    b = b * (0.6 + 0.4 * np.sign(np.sin(2*np.pi*25*tt)))
    place(fx, reverb(b * g, 0.25), t); place(fx, reverb(b * g, 0.25), t + 0.6)
def pop(t, f=900, g=0.25): place(fx, tone(f, 0.12, g, 0.002, 0.04), t); place(fx, tick(f*2.5, 0.03, g*0.6), t)
def click(t, g=0.3): place(fx, tick(3200, 0.03, g), t); place(fx, tick(1600, 0.03, g*0.5), t + 0.012)
# hook: low drone + rings until the logo drop
tt = np.arange(int(17.0 * SR)) / SR
drone = (np.sin(2*np.pi*55*tt) + 0.5*np.sin(2*np.pi*82.4*tt) + 0.25*np.sin(2*np.pi*110.3*tt)) * np.minimum(1, tt/3) * 0.06
drone += lp(noise(len(tt)), 300) * 0.02 * np.minimum(1, tt/3)
place(fx, drone * np.clip((17.0 - tt) / 2.5, 0, 1), 0)
for t in (1.3, 3.8, 6.0): ring(t, 0.34 if t < 5 else 0.42)
place(fx, reverse_swell(1.9), 12.6, 0.6)
for t, k in TXL:
    if k in ("whip", "whipv"): place(fx, whoosh(0.5, True), t - 0.25, 0.45)
    elif k in ("zoom", "streak"): place(fx, whoosh(0.7, True), t - 0.45, 0.4)
    elif k == "fade": place(fx, reverse_swell(0.7), t - 0.7, 0.12)
for t, k, fl in HITS:
    place(fx, impact(1.6), t, 0.3 * k); place(fx, thump(0.9), t, 0.45 * k)
    if fl > 0.3: place(fx, braam(2.6), t, 0.2)
for t in CH: place(fx, whoosh(0.45, True), t - 0.15, 0.3); place(fx, thump(0.6), t + 0.05, 0.45)
for t, kind in CUES:
    if kind == "click": click(t)
    elif kind == "tick": place(fx, tick(2400, 0.03, 0.18), t)
    elif kind == "pop": pop(t, 700, 0.22)
    elif kind == "ring": ring(t, 0.22)
    elif kind == "rec": place(fx, tone(1000, 0.18, 0.16), t); place(fx, tone(1000, 0.18, 0.16), t + 0.3)
    elif kind == "riser": place(fx, riser(2.2), t, 0.3)
    elif kind == "saved": place(fx, chime(660, 2.0, 0.2), t); place(fx, chime(990, 2.0, 0.14), t + 0.15)
place(fx, chime(523, 3.0, 0.18), 153.6)
place(fx, chime(784, 3.5, 0.22), 173.9); place(fx, chime(1175, 3.5, 0.12), 174.0)
# narration
vo = zeros(); L = json.load(open("vo3/lines.json"))
for l in L:
    a, sr = sf.read(l["file"], dtype="float32"); a = resample_poly(a, SR // 1000, sr // 1000).astype(np.float32); place(vo, a, l["t"], 1.0)
vo = hp(vo, 80)
# music: from the logo drop to the end, looped on the beat grid, ducked under the voice
m, _ = sf.read("music.wav", dtype="float32"); tempo = 123.0   # BPM from video-shotcraft's attribution table
e = np.abs(lp(m.mean(1), 150)); b0 = int(np.argmax(e > e.max() * 0.3))   # first kick
bar = int(round(60 / tempo * 4 * SR))
need = int((179.9 - 14.5) * SR); seg = m.copy(); xf = bar // 4
while len(seg) < need:
    j = b0 + 8 * bar; tail = m[j:]; w = np.linspace(0, 1, xf)[:, None]
    seg = np.concatenate([seg[:-xf], seg[-xf:] * (1 - w) + tail[:xf] * w, tail[xf:]])
seg = seg[:need]; tm = np.arange(need) / SR
seg *= (np.minimum(1, tm / 0.12) * np.minimum(1, (need / SR - tm) / 3.0))[:, None]
mus = zeros(); place(mus, seg, 14.5, 0.42)
lvl = np.abs(vo).mean(1); k = int(0.25 * SR); lvl = np.convolve(lvl, np.ones(k) / k, "same")
duck = 1 - 0.62 * np.clip(lvl / (lvl.max() * 0.08 + 1e-9), 0, 1)
duck = np.convolve(duck, np.ones(k) / k, "same")[:, None]
fx *= 0.3
mix = vo * 1.0 + mus * duck + fx * (0.6 + 0.4 * duck)
mix /= max(1e-6, np.abs(mix).max()) / 0.9
sf.write("mix3_raw.wav", mix, SR, subtype="PCM_24"); print("tempo", tempo, "ok")
act = np.abs(vo).mean(1) > 0.01
db = lambda x: 20 * np.log10(np.sqrt(np.mean(np.square(x.astype(np.float32).mean(1) if x.ndim == 2 else x, dtype=np.float32))) + 1e-9)
mx = vo * 0; print("VO (speaking) %.1f dB | music under VO %.1f dB | music alone %.1f dB | fx %.1f dB" % (db(vo[act]), db((mus * duck)[act]), db((mus * duck)[~act & (np.arange(N) > 16 * SR)]), db(fx)))
