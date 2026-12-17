# tile stills: python tile.py <dir> <out.jpg> [cols] [zoom-index]
import sys, glob
from PIL import Image
fs = sorted(glob.glob(sys.argv[1] + '/*.png')); cols = int(sys.argv[3]) if len(sys.argv) > 3 else 4
w, h = 1920 // cols, 1080 // cols; rows = (len(fs) + cols - 1) // cols
S = Image.new('RGB', (w * cols, h * rows))
for i, f in enumerate(fs): S.paste(Image.open(f).convert('RGB').resize((w, h)), ((i % cols) * w, (i // cols) * h))
S.save(sys.argv[2], quality=88)
