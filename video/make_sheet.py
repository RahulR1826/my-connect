# Builds the contact sheet: one rendered frame per beat, with timecode, section, picture and narration.
import sys, glob, textwrap
V = sys.argv[1] if len(sys.argv) > 1 else '1'
SUF = '' if V == '1' else V
from PIL import Image, ImageDraw, ImageFont
rows = [l.rstrip('\n').split('|') for l in open(f'sheet_times{SUF}.txt', encoding='utf-8') if l.strip()]
files = sorted(glob.glob(f'out/sheet{SUF}/*.png'))
assert len(files) == len(rows), (len(files), len(rows))
F = 'C:/Windows/Fonts/'
def font(n, s):
    for name in n:
        try: return ImageFont.truetype(F + name, s)
        except OSError: pass
    return ImageFont.load_default()
cols, tw, th, pad, cap = 4, 720, 405, 28, 150
title_h = 200
W = cols * tw + (cols + 1) * pad
Hh = title_h + ((len(rows) + cols - 1) // cols) * (th + cap + pad) + pad
sheet = Image.new('RGB', (W, Hh), (7, 11, 24)); d = ImageDraw.Draw(sheet)
fT, fS, fB, fN, fM = font(['segoeuib.ttf'], 64), font(['segoeui.ttf'], 30), font(['segoeuib.ttf'], 26), font(['segoeui.ttf'], 23), font(['consolab.ttf', 'consola.ttf'], 26)
d.text((pad, 40), f'MY CONNECT · 3:00 submission film · contact sheet v{V}', font=fT, fill=(255, 255, 255))
d.text((pad, 125), ('Full 3D: PBR materials, soft shadows, 3D characters, the Flutter app mark extruded, real app screens on 3D devices. ' if V != '1' else 'Frames rendered by the film engine on the GPU (RTX 4060), with real app screens from the preview database. ') + 'Rendered on the RTX 4060.', font=fS, fill=(139, 149, 181))
SEC = {'Hook': (255, 107, 120), 'Problem': (255, 107, 120), 'Reveal': (122, 137, 255), 'Setup': (122, 137, 255), 'The call': (240, 163, 10), 'Control': (61, 220, 151), 'Reports': (61, 220, 151), 'ARIA': (170, 180, 255), 'Built': (122, 137, 255), 'Close': (255, 255, 255)}
for i, (f, (t, sec, pic, vo)) in enumerate(zip(files, rows)):
    x = pad + (i % cols) * (tw + pad); y = title_h + (i // cols) * (th + cap + pad)
    sheet.paste(Image.open(f).convert('RGB').resize((tw, th), Image.LANCZOS), (x, y))
    tt = float(t); tc = f'{int(tt // 60)}:{tt % 60:04.1f}'
    d.text((x, y + th + 10), tc, font=fM, fill=(255, 255, 255))
    d.text((x + 110, y + th + 10), sec.upper() if False else sec, font=fB, fill=SEC.get(sec, (200, 200, 200)))
    d.text((x, y + th + 46), textwrap.shorten(pic, 66, placeholder='…'), font=fN, fill=(230, 233, 244))
    for k, ln in enumerate(textwrap.wrap(vo, 64)[:2]): d.text((x, y + th + 80 + k * 28), ln, font=fN, fill=(139, 149, 181))
sheet.save(f'out/contact_sheet_v{V}.png', optimize=True)
sheet.resize((W // 2, Hh // 2), Image.LANCZOS).save(f'out/contact_sheet_v{V}_small.jpg', quality=88)
print(W, Hh)
