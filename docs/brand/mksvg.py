import json, numpy as np
L = json.load(open('loops.json'))
import math
def path(loops, dx, dy, s=1.0, corner_deg=38):
    """角（曲がりが大きい点）は直線で、それ以外は中点を通る2次ベジェで滑らかにつなぐ"""
    parts = []
    f = lambda v: f'{v:.1f}'.rstrip('0').rstrip('.')
    for lp in loops:
        P = [((x-dx)*s, (y-dy)*s) for x, y in lp['pts']]
        n = len(P)
        def turn(i):
            ax, ay = P[i][0]-P[i-1][0], P[i][1]-P[i-1][1]
            bx, by = P[(i+1)%n][0]-P[i][0], P[(i+1)%n][1]-P[i][1]
            a = math.atan2(ax*by-ay*bx, ax*bx+ay*by)
            return abs(math.degrees(a))
        corner = [turn(i) > corner_deg for i in range(n)]
        mid = lambda i: ((P[i][0]+P[(i+1)%n][0])/2, (P[i][1]+P[(i+1)%n][1])/2)
        # 始点は角があれば角、なければ最初の辺の中点
        start = next((i for i in range(n) if corner[i]), None)
        cmds = []
        if start is None:
            m = mid(0); cmds.append(f'M{f(m[0])} {f(m[1])}')
            for k in range(1, n+1):
                i = k % n; m = mid(i)
                cmds.append(f'Q{f(P[i][0])} {f(P[i][1])} {f(m[0])} {f(m[1])}')
        else:
            cmds.append(f'M{f(P[start][0])} {f(P[start][1])}')
            for k in range(1, n+1):
                i = (start + k) % n
                if corner[i]:
                    cmds.append(f'L{f(P[i][0])} {f(P[i][1])}')
                else:
                    nx = (i+1) % n
                    end = P[nx] if corner[nx] else mid(i)
                    if corner[(i-1)%n] and False: pass
                    cmds.append(f'Q{f(P[i][0])} {f(P[i][1])} {f(end[0])} {f(end[1])}')
                    if corner[nx]:
                        pass
        parts.append(''.join(cmds) + 'Z')
    return ''.join(parts)
sym = [l for l in L if l['bbox'][0] < 560]
word = [l for l in L if l['bbox'][0] >= 560]
def bbox(ls):
    xs = [b for l in ls for b in (l['bbox'][0], l['bbox'][2])]; ys = [b for l in ls for b in (l['bbox'][1], l['bbox'][3])]
    return min(xs), min(ys), max(xs), max(ys)
sb, wb, ab = bbox(sym), bbox(word), bbox(L)
print('sym', sb, 'word', wb, 'all', ab)
# 図形の記号：外接の正方形（円の直径）に余白なしで合わせる
cx0, cy0, cx1, cy1 = sb
side = max(cx1-cx0, cy1-cy0)
ox = cx0 - (side-(cx1-cx0))/2; oy = cy0 - (side-(cy1-cy0))/2
sp = path(sym, ox, oy)
open('voxigon-symbol.svg','w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {side:.0f} {side:.0f}" role="img" aria-label="voxigon"><path fill="currentColor" fill-rule="evenodd" d="{sp}"/></svg>\n')
# ロゴ全体（記号＋小文字のワードマーク）
x0, y0, x1, y1 = ab
pad = 0
ap = path(L, x0-pad, y0-pad)
open('voxigon-logo.svg','w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {x1-x0+2*pad:.0f} {y1-y0+2*pad:.0f}" role="img" aria-label="voxigon"><path fill="currentColor" fill-rule="evenodd" d="{ap}"/></svg>\n')
# ファビコン：白い角丸の地に記号（暗いタブでも見える）
s = 64/side*0.86
fp = path(sym, ox - (side/0.86-side)/2, oy - (side/0.86-side)/2, 64/(side/0.86))
open('icon.svg','w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#fff"/><path fill="#0b0b0c" fill-rule="evenodd" d="{fp}"/></svg>\n')
