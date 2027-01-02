import sys, os, math, numpy as np; sys.path.insert(0, 'lib'); sys.path.insert(0, 'pan')
from bl import *; import bpy
from letters import crust, letters, POS
from breads import *
what = sys.argv[1]; O = os.path.abspath('pan/out') + '/'; only = int(sys.argv[2]) if len(sys.argv) > 2 else None
lerp = lambda a, b, t: tuple(x + (y - x) * t for x, y in zip(a, b))
def sm(t): t = max(0, min(1, t)); return t * t * (3 - 2 * t)
if what == 'letters':
    s = reset(540, 580, 30, True, 'AgX - Medium High Contrast', 0.15); wd = world(srgb('#8fa9ff'), 0.4); M, v = crust(top=0.10)
    ls = letters(M.m, [(0, 0, p[2], 1.0) for p in POS]); camera((0, 0.35, 9.0), (0, 0.02, 0), 205)
    key = area((-3.0, 4.2, 4.0), (0, 0, 0), 2.2, 420); fill = area((4.5, -0.5, 3.0), (0, 0, 0), 3.0, 90); back = area((0, 3.0, -3.5), (0, 0, 0), 4.0, 260)
    N = 32
    for k in ([only] if only is not None else range(N)):
        t = k / (N - 1); b = sm(t * 1.02); v.outputs[0].default_value = 0.04 + 1.0 * b
        wd.inputs[0].default_value = (*lerp(srgb('#5f7cff'), srgb('#ffe0cf'), b), 1); wd.inputs[1].default_value = 0.34 + 0.1 * b
        key.data.color = lerp(srgb('#b4c6ff'), srgb('#ffe6c4'), b); key.data.energy = 250 + 210 * b
        fill.data.color = lerp(srgb('#7f90ff'), srgb('#ff9f78'), b); fill.data.energy = 60 + 110 * b; back.data.color = lerp(srgb('#a9bcff'), srgb('#fff0d8'), b); back.data.energy = 200 + 120 * b
        for i, o in enumerate(ls):
            o.modifiers['grow'].strength = -0.052 * (1 - b); o.scale = (1, 1, 1.75 * (0.5 + 0.5 * b))
        for i in range(4):
            if only is not None and i not in (0, 2): continue
            for j, o in enumerate(ls): o.hide_render = i != j
            render(f'{O}l{i}-{k:02d}.png')
if what == 'cro':
    s = reset(860, 700, 40, True, 'AgX - Medium High Contrast', 0.1); world(srgb('#cfd8ff'), 0.35); M = croissant_mat(); o = croissant(M.m)
    for vtx in o.data.vertices: vtx.co.y += 0.42
    g = bpy.data.objects.new('g', None); bpy.context.collection.objects.link(g); o.parent = g; o.rotation_euler = (0, 0, 0.30); camera((0, 1.0, 7.2), (0, 0, 0), 76)
    area((-3.2, 4.0, 4.0), (0, 0, 0), 1.8, 470, srgb('#fff0d4')); area((4.5, 0.2, 2.0), (0, 0, 0), 3.0, 130, srgb('#9db4ff')); area((1.0, 3.0, -3.5), (0, 0, 0), 3.0, 420, srgb('#ffe3b8'))
    N = 48
    for k in ([only] if only is not None else range(N)): g.rotation_euler = (-0.12, 2 * math.pi * k / N, 0); render(f'{O}c-{k:02d}.png')
if what == 'loaf':
    s = reset(1080, 800, 14, True, 'AgX - Medium High Contrast', 0.15); world(srgb('#fff2dc'), 0.45); C, _ = crust('side', 0.8, 0.34); K = crumb(); P = loaf_profile()
    camera((-3.3, 2.3, 6.4), (0.08, -0.02, 0), 70); area((-3.5, 4.5, 3.5), (0, 0, 0), 1.8, 430, srgb('#fff1da')); area((4.5, 0.5, 3.0), (0, 0, 0), 3.0, 130, srgb('#ffd9ae')); area((0, 3.5, -3.5), (0, 0, 0), 4.0, 300, srgb('#fff4e0'))
    pl = mesh('p', [(-9, -0.50, 9), (9, -0.50, 9), (9, -0.50, -9), (-9, -0.50, -9)], [(0, 1, 2, 3)], Mat('p').m); pl.is_shadow_catcher = True
    L, F = 1.50, 10
    for n in ((6,) if only is not None else (4, 5, 6, 8)):
        th = L / n; sl = [slab(f's{n}{i}', P, th - 0.004, C.m, K.m, pillow=0.012, bevel=0.008) for i in range(n)]
        for k in ([F - 1] if only is not None else range(F)):
            e = sm(k / (F - 1)); gap = 1.0 / (n - 1)
            for i, o in enumerate(sl):
                o.location = (0.0, 0, (i - (n - 1) / 2) * (th + gap * e) - th / 2); o.rotation_euler = (0, 0, 0)
            render(f'{O}b{n}-{k:02d}.png')
        for o in sl: bpy.data.objects.remove(o, do_unlink=True)
