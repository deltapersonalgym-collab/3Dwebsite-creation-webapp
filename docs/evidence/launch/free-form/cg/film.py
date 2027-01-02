import sys, os, math; sys.path.insert(0, 'lib'); sys.path.insert(0, 'onum')
from bl import *; import bpy; from model import *
from PIL import Image; import numpy as np
what = sys.argv[1]; only = [int(x) for x in sys.argv[2].split(',')] if len(sys.argv) > 2 else None; q = float(sys.argv[3]) if len(sys.argv) > 3 else 1.0
O = os.path.abspath('onum/out') + '/'; sz = {'a': (1440, 810, 22), 'r': (1280, 720, 20), 'm': (1920, 1080, 48)}[what]; w, h = int(sz[0] * q), int(sz[1] * q)
reset(w, h, max(6, int(sz[2] * q)), False, 'AgX - Medium High Contrast', 0.35); world((0, 0, 0), 0.0); g, E = speaker(); floor()
s5 = lambda t: (lambda x: x * x * x * (x * (6 * x - 15) + 10))(max(0, min(1, t))); mix = lambda a, b, t: a + (b - a) * t
yy, xx = np.mgrid[0:h, 0:w]; ex = np.minimum(xx, w - 1 - xx) / (w * 0.10); ey = np.minimum(yy / (h * 0.03), (h - 1 - yy) / (h * 0.13)); sm = lambda x: (lambda c: c * c * (3 - 2 * c))(np.clip(x, 0, 1)); mask = (sm(ex) * sm(ey))[..., None]
def shoot(name):
    render(O + 'raw-' + what + '.png'); a = np.asarray(Image.open(O + 'raw-' + what + '.png').convert('RGB'), float)
    if what != 'm': a = a * mask
    a = np.clip((a - 3.0) * 255 / 252, 0, 255); Image.fromarray(a.astype('u1')).save(O + name + '.webp', quality=80, method=4); print('saved', name, flush=True)
k, r, b, t = light(); lc = bpy.data.collections.new('lit'); [lc.objects.link(o) for o in bpy.data.objects if o.type == 'MESH' and o.name != 'fl']; r.light_linking.receiver_collection = lc; b.light_linking.receiver_collection = lc; base = [x.data.energy for x in (k, r, b, t)]
if what == 'a':
    N = 84; cam = camera((0, 0.35, 10.4), (0, -0.03, 0), 62)
    for i in only or range(N):
        u = i / (N - 1); sw = u / 0.34; on = s5((u - 0.20) / 0.20); turnv = s5((u - 0.30) / 0.34); ex_ = s5((u - 0.62) / 0.36)
        # one strip of light passes over the carved front, then the room lights up
        ang = mix(-1.45, 1.20, min(1, sw)); r.location = (5.4 * math.sin(ang) * 1.0, 1.4 + 0.6 * math.cos(ang), 1.15 + 1.5 * math.cos(ang)); look_at(r, (-0.2, 0, 0.55)); r.data.energy = base[1] * mix(min(1, 0.12 + sw * 2.2), 1, on)
        if u > 0.34: r.location = (5.2, 1.4, 1.9); look_at(r, (-0.3, -0.1, 0.5))
        k.data.energy = base[0] * on; t.data.energy = base[3] * (0.22 + 0.78 * on); b.data.energy = base[2] * (0.35 + 0.65 * on)
        g.rotation_euler = (0, 0.60 * turnv + 0.36 * ex_, 0); E['front'].location.z = D / 2 + 1.55 * ex_; E['driver'].location.z = D / 2 + 0.78 * ex_; E['case'].location.z = D / 2 - 0.62 * ex_
        cam.location = (0, mix(mix(0.35, 1.6, turnv), 2.0, ex_), mix(mix(10.4, 10.0, turnv), 11.4, ex_)); look_at(cam, (mix(0, 0.12, ex_), -0.03, 0)); shoot(f'a-{i:02d}')
if what == 'r':
    N = 48; camera((0, 1.5, 10.6), (0, -0.05, 0), 62)
    for i in only or range(N): g.rotation_euler = (0, 2 * math.pi * i / N, 0); shoot(f'r-{i:02d}')
if what == 'm':
    for i in only or range(2):
        if i == 0: g.rotation_euler = (0, 0.5, 0); c = camera((1.9, 0.9, 3.3), (0.1, -0.12, 0.35), 62, 3.0, 1.1)
        if i == 1: g.rotation_euler = (0, -0.30, 0); c = camera((1.9, 2.25, 2.7), (0.75, 1.13, -0.2), 70, 3.35, 1.4)
        shoot(f'm-{i}')
