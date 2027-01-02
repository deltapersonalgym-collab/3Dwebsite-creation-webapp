"""A speaker whose front is one piece of wood, carved with the waves that leave the woofer."""
import sys, math, numpy as np; sys.path.insert(0, 'lib')
from bl import *; import bpy
W, H, D, CR = 1.95, 1.12, 1.25, 0.42            # half width, half height, depth, corner radius
CX, CY, R0 = -0.78, 0.0, 0.66                    # the woofer sits left of the middle
LAM, AMP = 0.205, 0.040
def sm(x): x = np.clip(x, 0, 1); return x * x * (3 - 2 * x)
def outline(n, ins=0.0):
    """n points of the rounded rectangle, evenly spaced, counter-clockwise, with normals"""
    w, h, r = W - ins, H - ins, max(CR - ins, 0.02); a, b = w - r, h - r; q = math.pi * r / 2; seg = [2 * b, q, 2 * a, q, 2 * b, q, 2 * a, q]; T = sum(seg); out = []
    for i in range(n):
        s = T * i / n; k = 0
        while s > seg[k]: s -= seg[k]; k += 1
        t = s / seg[k]; c = [(a, b), (-a, b), (-a, -b), (a, -b)]
        if k == 0: p, m = (w, -b + s), (1, 0)
        elif k == 2: p, m = (a - s, h), (0, 1)
        elif k == 4: p, m = (-w, b - s), (-1, 0)
        elif k == 6: p, m = (-a + s, -h), (0, -1)
        else: j = k // 2; an = math.pi / 2 * (j + t); m = (math.cos(an), math.sin(an)); p = (c[j][0] + r * m[0], c[j][1] + r * m[1])
        out.append((*p, *m))
    return np.array(out)
def loft(rings, mat, name, cap0=False, cap1=False, closed=True, smooth=True):
    R = np.array(rings); n, m = R.shape[:2]; F = []
    for i in range(n - 1):
        for j in range(m if closed else m - 1): k = (j + 1) % m; F.append((i * m + j, i * m + k, (i + 1) * m + k, (i + 1) * m + j))
    o = mesh(name, R.reshape(-1, 3), F, mat, smooth)
    for cap, i in ((cap0, 0), (cap1, n - 1)):
        if cap: import bmesh; bm = bmesh.new(); bm.from_mesh(o.data); bm.verts.ensure_lookup_table(); v = [bm.verts[i * m + j] for j in range(m)]; bm.faces.new(v if i else v[::-1]); bm.to_mesh(o.data); bm.free()
    return o
def turn(profile, mat, name, seg=160, loc=(0, 0, 0)):
    """lathe around Z: profile of (radius, z)"""
    a = np.linspace(0, 2 * np.pi, seg, endpoint=False); o = loft([[(r * math.cos(t), r * math.sin(t), z) for t in a] for r, z in profile], mat, name); o.location = loc; return o
def wood(name='wood', dark=1.0, seed=0.0):
    M = Mat(name); tc = M('TexCoord').outputs['Object']; mp = M('Mapping'); M.set(mp, 'Vector', tc); mp.inputs['Location'].default_value = (seed, 1.9, 1.45); mp.inputs['Scale'].default_value = (0.16, 1, 1); mp.inputs['Rotation'].default_value = (0, 0.03, 0.045)
    wob = M('TexNoise', Scale=1.15, Detail=3.0, Roughness=0.5); M.set(wob, 'Vector', mp); wv = M('VectorMath', operation='SUBTRACT'); M.set(wv, 0, wob.outputs[1]); wv.inputs[1].default_value = (0.5,) * 3
    sc = M('VectorMath', operation='SCALE'); M.set(sc, 0, wv.outputs[0]); sc.inputs['Scale'].default_value = 0.46; ad = M('VectorMath', operation='ADD'); M.set(ad, 0, mp.outputs[0]); M.set(ad, 1, sc.outputs[0])
    sp = M('SeparateXYZ'); M.set(sp, 0, ad.outputs[0]); r = M.math('SQRT', M.math('ADD', M.math('POWER', sp.outputs[1], 2.0), M.math('POWER', sp.outputs[2], 2.0)))
    ring = M.math('FRACT', M.math('MULTIPLY', r, 17.0)); late = M.ramp(ring, [(0.0, (0, 0, 0)), (0.55, (.25, .25, .25)), (0.90, (1, 1, 1)), (1.0, (0, 0, 0))], 'EASE')
    f = M('Mapping'); M.set(f, 'Vector', tc); f.inputs['Scale'].default_value = (2.2, 70, 70); pore = M('TexNoise', Scale=1.0, Detail=4.0, Roughness=0.7); M.set(pore, 'Vector', f); pr = M.rng(pore.outputs[0], 0.56, 0.70)
    big = M('TexNoise', Scale=0.9, Detail=2.0); M.set(big, 'Vector', mp)
    big2 = M('TexNoise', Scale=3.1, Detail=2.0); M.set(big2, 'Vector', mp); nr = M('SeparateXYZ'); M.set(nr, 0, M('TexCoord').outputs['Normal']); pr = M.math('MULTIPLY', pr, M.math('SUBTRACT', 1.0, M.math('ABSOLUTE', nr.outputs[0])))
    k = lambda h: tuple(x * dark for x in srgb(h))
    c = M.ramp(M.rng(big.outputs[0], 0.3, 0.7), [(0.0, k('#5c3d2b')), (0.5, k('#714b34')), (1.0, k('#8a6449'))]); c = M.mix(M.math('MULTIPLY', late, M.rng(big2.outputs[0], 0.35, 0.65, 0.16, 0.56)), c, k('#3a2114')); c = M.mix(M.math('MULTIPLY', pr, 0.62), c, k('#2a1308'))
    b = M('Bump', Strength=0.28, Distance=0.006); M.set(b, 'Height', M.math('SUBTRACT', 0.0, pr))
    M.p(Base_Color=c, Roughness=M.rng(pore.outputs[0], 0.35, 0.7, 0.34, 0.50), Specular_IOR_Level=0.5, Coat_Weight=0.22, Coat_Roughness=0.22, Normal=b); return M
def front(mat):
    """polar grid from the hole to the outline; the waves run off the edge"""
    NT, NR = 1100, 420; o = outline(8000); th = np.arctan2(o[:, 1] - CY, o[:, 0] - CX); i = np.argsort(th); ds = np.hypot(o[:, 0] - CX, o[:, 1] - CY)[i]; t = np.linspace(-np.pi, np.pi, NT, endpoint=False)
    Rb = np.interp(t, th[i], ds, period=2 * np.pi) - 0.012; U = np.linspace(0, 1, NR)[:, None]; d = R0 + (Rb[None] - R0) * U; rel = d - R0
    amp = AMP * (0.35 + 0.65 * sm(rel / 0.5)) * (1 - 0.40 * sm((rel - 1.2) / 1.4)); edge = (Rb[None] - d); z = amp * (np.cos(2 * np.pi * rel / LAM) - 1) ; z = z - 0.05 * (1 - sm(edge / 0.07)) ** 2 - 0.03 * (1 - sm(rel / 0.05)) ** 2
    x, y = CX + d * np.cos(t), CY + d * np.sin(t); g = np.stack([x, y, z], -1); inner = [np.stack([CX + (R0 - q) * np.cos(t), CY + (R0 - q) * np.sin(t), np.full(NT, zz)], -1) for q, zz in ((-0.0, -0.22), (0.004, -0.08), (0.0, -0.035))]
    back = [np.stack([x[-1], y[-1], zz], -1) for zz in (np.minimum(z[-1] - 0.012, -0.148), np.full(NT, -0.168))]
    return loft(inner + list(g) + back, mat, 'front')
def case(mat, inner):
    n = 480; rings = []; o = outline(n); B = 0.20
    def at(ins, z): q = outline(n, ins); return [(p[0], p[1], z) for p in q]
    rings += [at(0.10, -0.55), at(0.10, -0.185), at(0.094, -0.178), at(0.006, -0.178), at(0.0, -0.186)]
    for a in np.linspace(0, math.pi / 2, 12): rings.append(at(B * (1 - math.cos(a)), -D + B - B * math.sin(a)))
    c = loft(rings, mat, 'case', cap1=True); i = loft([at(0.10, -0.19), at(0.10, -D + 0.08)], inner, 'inside', cap1=True); return [c, i]
def driver(black, rubber, metal, cloth, mag):
    L = [(CX, CY, 0)]; l = (CX, CY, 0); o = []
    o.append(turn([(R0 - 0.01, -0.13), (R0 - 0.02, -0.10), (R0 - 0.05, -0.092), (R0 - 0.075, -0.10), (R0 - 0.08, -0.14)], metal, 'ring', loc=l))
    a = np.linspace(0, math.pi, 12); o.append(turn([(R0 - 0.08 - 0.13 * k / 11, -0.135 + 0.055 * math.sin(a[k])) for k in range(12)], rubber, 'surround', loc=l))
    R1 = R0 - 0.21; cone = [(R1 + (0.17 - R1) * u, -0.135 - 0.20 * (u ** 1.25) + 0.0035 * math.cos(u * 46)) for u in np.linspace(0, 1, 60)]; o.append(turn(cone, black, 'cone', loc=l))
    o.append(turn([(0.19, -0.345), (0.185, -0.30)] + [(0.185 * math.cos(t), -0.30 + 0.085 * math.sin(t)) for t in np.linspace(0.05, math.pi / 2 - 0.02, 14)], cloth, 'cap', loc=l))
    o.append(turn([(R0 - 0.02, -0.13), (R0 - 0.02, -0.17), (R0 - 0.10, -0.18), (0.30, -0.44), (0.30, -0.47)], metal, 'basket', loc=l))
    o.append(turn([(0.02, -0.465), (0.42, -0.465), (0.435, -0.48), (0.435, -0.68), (0.42, -0.695), (0.02, -0.695)], mag, 'magnet', loc=l)); o.append(turn([(0.02, -0.695), (0.33, -0.695), (0.34, -0.705), (0.34, -0.74), (0.33, -0.75), (0.02, -0.75)], metal, 'yoke', loc=l)); return o
def dial(metal, top):
    """a knurled dial that lies in the top of the case"""
    s = 480; a = np.linspace(0, 2 * np.pi, s, endpoint=False); kn = lambda r: r + 0.004 * np.sign(np.sin(a * 120 + 0.4)); z = lambda y: np.full(s, y); R = []
    for r, y, k in ((0.235, 0.0, 0), (0.235, 0.02, 0), (0.225, 0.022, 1), (0.225, 0.10, 1), (0.218, 0.108, 0), (0.19, 0.110, 0), (0.18, 0.100, 0), (0.012, 0.098, 0)): q = kn(r) if k else np.full(s, r); R.append(np.stack([q * np.cos(a), z(y), -q * np.sin(a)], -1))
    o = loft(R, metal, 'dial', cap1=True); o.location = (1.02, H - 0.004, -0.66); p = mesh('mark', [(-0.005, 0.1105, 0.10), (0.005, 0.1105, 0.10), (0.005, 0.1105, 0.165), (-0.005, 0.1105, 0.165)], [(0, 1, 2, 3)], top, False); p.parent = o; return [o]
def speaker():
    WD = wood('front'); WC = wood('case', 0.92, 3.0); blk = Mat('cone'); n = blk('TexNoise', Scale=60.0, Detail=5.0); b = blk('Bump', Strength=0.25, Distance=0.01); blk.set(b, 'Height', n.outputs[0]); blk.p(Base_Color=srgb('#15120f'), Roughness=0.72, Normal=b)
    rub = Mat('rubber').p(Base_Color=srgb('#0a0908'), Roughness=0.38); met = Mat('metal').p(Base_Color=srgb('#3a342e'), Metallic=1.0, Roughness=0.30); mag = Mat('mag').p(Base_Color=srgb('#1b1a19'), Roughness=0.5, Metallic=0.6)
    dm = Mat('dialm').p(Base_Color=srgb('#8f7a61'), Metallic=1.0, Roughness=0.24, Anisotropic=0.6); ins = Mat('ins').p(Base_Color=srgb('#2a1a10'), Roughness=0.9); wh = Mat('wh').p(Base_Color=srgb('#fff1dd'), Emission_Color=srgb('#ffd9a8'), Emission_Strength=1.2)
    WCap = wood('cap', 0.8, 7.0); g = bpy.data.objects.new('sp', None); bpy.context.collection.objects.link(g); P = {'front': [front(WD.m)], 'driver': driver(blk.m, rub.m, met.m, WCap.m, mag.m), 'case': case(WC.m, ins.m) + dial(dm.m, wh.m)}; E = {}
    for k, v in P.items():
        e = bpy.data.objects.new(k, None); bpy.context.collection.objects.link(e); e.parent = g; E[k] = e
        for o in v: o.parent = e
    # the middle of the case is the middle of the turn
    for e in E.values(): e.location = (0, 0, D / 2)
    return g, E
def floor(rough=0.22):
    M = Mat('floor'); n = M('TexNoise', Scale=1.2, Detail=6.0); M.p(Base_Color=(0.002, 0.002, 0.002), Roughness=M.rng(n.outputs[0], 0.3, 0.7, rough * 0.8, rough * 1.25), Specular_IOR_Level=0.35); return mesh('fl', [(-30, -H - 0.02, 30), (30, -H - 0.02, 30), (30, -H - 0.02, -30), (-30, -H - 0.02, -30)], [(0, 1, 2, 3)], M.m)
def light():
    k = area((-3.4, 3.6, 3.4), (-0.2, 0, 0.3), 0.9, 210, srgb('#fff0de'), 3.2); r = area((5.2, 1.4, 1.9), (-0.3, -0.1, 0.5), 0.5, 300, srgb('#ffe9cf'), 2.6); b = area((3.6, 2.6, -3.4), (0, 0.2, 0), 0.9, 330, srgb('#ffe0bb'), 3.5); t = area((-1.5, 4.6, -1.6), (0, 0, 0), 2.6, 120, srgb('#f3f0ff')); return k, r, b, t
if __name__ == '__main__':
    w, n = int(sys.argv[2]), int(sys.argv[3]); reset(w, int(w * 9 / 16), n, False, 'AgX - Medium High Contrast', 0.35); world((0, 0, 0), 0.0); g, E = speaker(); floor()
    v = sys.argv[1]
    light()
    if v == 'a': camera((0, 0.35, 9.2), (0, -0.05, 0), 62)
    if v == 'b': g.rotation_euler = (0, 0.62, 0); camera((0, 1.5, 9.0), (0, -0.05, 0), 62)
    if v == 'c': g.rotation_euler = (0, 0.95, 0); E['front'].location.z += 1.5; E['driver'].location.z += 0.75; E['case'].location.z -= 0.7; camera((0, 1.9, 10.5), (0.1, 0.0, 0), 56)
    render(f'{sys.argv[4]}')
