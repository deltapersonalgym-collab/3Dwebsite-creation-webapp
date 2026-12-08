"""性能の計測（e2e/perf.spec.ts）で使う、写真に近い合成画像を作る。著作物・人物を含まない。

  python3 -I e2e/fixtures/perf/make-photos.py e2e/fixtures/perf

幅1200×高さ900の JPEG（品質80・プログレッシブ）。容量は1枚約190KBで、事業者のサイトの最適化済みの写真と同程度にする。
"""
import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter


def make(path: Path, w: int, h: int, seed: int, hue: tuple[int, int, int]) -> None:
    random.seed(seed)
    im = Image.new('RGB', (w, h))
    px = im.load()
    for y in range(h):
        for x in range(w):
            u, v = x / w, y / h
            px[x, y] = (
                int(hue[0] * (0.5 + 0.5 * u)),
                int(hue[1] * (0.4 + 0.6 * v)),
                int(hue[2] * (1 - 0.5 * u * v)),
            )
    d = ImageDraw.Draw(im)
    for _ in range(14):
        cx, cy, r = random.randint(0, w), random.randint(0, h), random.randint(40, 260)
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=tuple(random.randint(30, 230) for _ in range(3)))
    im = im.filter(ImageFilter.GaussianBlur(2))
    noise = Image.effect_noise((w, h), 60).convert('RGB')
    im = Image.blend(im, noise, 0.14)
    im.save(path, 'JPEG', quality=80, optimize=True, progressive=True)


out = Path(sys.argv[1])
make(out / 'photo-a.jpg', 1200, 900, 11, (235, 190, 150))
make(out / 'photo-b.jpg', 1200, 900, 23, (150, 200, 235))
