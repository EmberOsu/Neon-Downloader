"""Generate NEON multi-resolution ICO + PNG (16..256 px) with Pillow."""
from PIL import Image, ImageDraw
import os

ROOT = os.path.join(os.path.dirname(__file__), "..")
ASSETS = os.path.join(ROOT, "assets")
os.makedirs(ASSETS, exist_ok=True)

def make(size):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for y in range(size):
        for x in range(size):
            t = (x + y) / (2 * size)
            r = int(8 + t * (167 - 8)); g = int(145 + t * (139 - 145)); b = int(178 + t * (250 - 178))
            d.point((x, y), fill=(r, g, b, 255))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=max(2, int(size * 0.26)), fill=255)
    img.putalpha(mask)
    s = size
    ImageDraw.Draw(img).polygon([(0.36*s, 0.30*s), (0.36*s, 0.70*s), (0.72*s, 0.50*s)], fill=(11, 14, 20, 255))
    return img

sizes = [256, 128, 64, 48, 32, 24, 16]
imgs = {s: make(s) for s in sizes}
imgs[256].save(os.path.join(ASSETS, "icon.png"))
imgs[256].save(os.path.join(ASSETS, "icon.ico"), format="ICO", sizes=[(s, s) for s in sizes])
print("Icon erzeugt:", os.path.join(ASSETS, "icon.ico"))
