"""支給ロゴ（ラスター）の黒い部分を、画素の境界に沿って輪郭追跡し、間引いて SVG のパスにする。"""
import sys, numpy as np
from PIL import Image
src = sys.argv[1]
im = Image.open(src).convert('RGBA')
a = np.asarray(im).astype(np.float32)
lum = (a[...,0]*0.299 + a[...,1]*0.587 + a[...,2]*0.114) / 255.0
alpha = a[...,3] / 255.0
ink = (1 - lum) * alpha  # 黒さ
B = ink > 0.5
H, W = B.shape
# 画素の境界の辺：黒画素の上下左右で白に接する辺。向きは黒を左手に見る（外周は反時計回り）
from collections import defaultdict
nxt = {}
P = np.pad(B, 1)
ys, xs = np.nonzero(B)
for y, x in zip(ys, xs):
    py, px = y + 1, x + 1
    # 上の辺（右→左）: 上が白
    if not P[py-1, px]: nxt.setdefault((x+1, y), []).append((x, y))
    # 下の辺（左→右）
    if not P[py+1, px]: nxt.setdefault((x, y+1), []).append((x+1, y+1))
    # 左の辺（上→下）
    if not P[py, px-1]: nxt.setdefault((x, y), []).append((x, y+1))
    # 右の辺（下→上）
    if not P[py, px+1]: nxt.setdefault((x+1, y+1), []).append((x+1, y))
loops = []
while nxt:
    start = next(iter(nxt))
    loop = [start]; cur = start
    while True:
        outs = nxt.get(cur)
        if not outs: break
        n = outs.pop()
        if not outs: del nxt[cur]
        if n == start: break
        loop.append(n); cur = n
    if len(loop) > 8: loops.append(loop)
def dp(pts, eps):
    pts = np.asarray(pts, float)
    if len(pts) < 3: return pts
    stack = [(0, len(pts)-1)]; keep = np.zeros(len(pts), bool); keep[0] = keep[-1] = True
    while stack:
        i, j = stack.pop()
        if j <= i + 1: continue
        p, q = pts[i], pts[j]; seg = q - p; L = np.hypot(*seg)
        r = pts[i+1:j] - p; d = np.abs(seg[0]*r[:,1] - seg[1]*r[:,0]) / L if L > 0 else np.hypot(*(pts[i+1:j]-p).T)
        k = int(np.argmax(d)); 
        if d[k] > eps: keep[i+1+k] = True; stack += [(i, i+1+k), (i+1+k, j)]
    return pts[keep]
eps = float(sys.argv[2]) if len(sys.argv) > 2 else 0.9
out = []
for lp in loops:
    # 閉路を2つに分けて間引く（始点が角でなくても形が崩れないように）
    h = len(lp)//2
    s = np.vstack([dp(lp[:h+1], eps)[:-1], dp(lp[h:] + [lp[0]], eps)[:-1]])
    xs_, ys_ = s[:,0], s[:,1]
    out.append({'pts': s, 'bbox': (xs_.min(), ys_.min(), xs_.max(), ys_.max()), 'n': len(lp)})
import json
json.dump([{'pts': o['pts'].tolist(), 'bbox': list(map(float, o['bbox']))} for o in out], open(sys.argv[3], 'w'))
print(len(out), 'loops', sum(len(o['pts']) for o in out), 'points')
for o in out: print([round(v) for v in o['bbox']], len(o['pts']))
