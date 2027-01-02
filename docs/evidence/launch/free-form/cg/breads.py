import sys, math, numpy as np; sys.path.insert(0, 'lib'); sys.path.insert(0, 'pan')
from bl import *; import bpy
from letters import crust
def smooth(x): x = np.clip(x, 0, 1); return x * x * (3 - 2 * x)
def croissant(mat, nu=900, nv=220, turns=7):
    """A rolled crescent: the sheet of dough ends in steps that run round it at a slant"""
    u = np.linspace(-1, 1, nu); v = np.linspace(0, 2 * np.pi, nv, endpoint=False); U, V = np.meshgrid(u, v, indexing='ij')
    env = 0.50 * (1 - np.abs(U) ** 1.9) ** 0.74 + 0.004
    # steps are symmetrical about the middle; each roll overlaps the next one towards the tip
    a = np.abs(U) * turns / 2 * 1.02 + 0.5 + 0.16 * np.sign(U) * np.sin(V + 0.6) * smooth(np.abs(U) * 6)
    k = np.floor(a); fr = a - k
    lip = (1 - smooth(fr / 0.90)) * 0.62 + 0.38 * (1 - fr) ; bulge = np.sin(np.pi * np.clip(fr, 0, 1)) ** 0.7
    rng = np.random.default_rng(3); kk = k.astype(int) + (U > 0) * 10; am = rng.uniform(0.82, 1.18, 40)[kk]
    mid = k == 0; c0 = np.cos(np.clip(a - 0.5, 0, 0.5) * np.pi) ** 0.5
    step = np.where(mid, 0.15 + 0.12 * c0, (lip * 0.20 + bulge * 0.11) * am)
    # leaves of the layers on the edge of every roll
    edge = np.exp(-((fr - 0.03) / 0.09) ** 2)
    lam = np.where(mid, 0, 0.011 * np.sin(fr * (60 + 22 * np.sin(kk * 5.1)) + 2.5 * np.sin(V * 2 + kk) + 1.3 * np.sin(V * 5 - kk)) * np.exp(-(fr / 0.24) ** 2) * (0.5 + 0.5 * np.sin(V * 1.5 + kk * 2)))
    wob = 0.020 * np.sin(V * 3 + kk * 1.7) + 0.014 * np.sin(V * 7 + kk * 2.9 + U * 9)
    r = env * (0.80 + step + lam + wob) * (1 + 0.0 * edge)
    bend = 1.72; th = U * bend; R = 0.98
    cx, cy = R * np.sin(th), R * np.cos(th) - R
    nx, ny = np.sin(th), np.cos(th)
    flat = np.where(np.sin(V) < 0, 0.72, 1.0)
    x = cx + nx * r * np.cos(V); y = cy + ny * r * np.cos(V); z = r * np.sin(V) * flat * 0.92
    P = np.stack([x, y, z], -1).reshape(-1, 3)
    i = np.arange(nu - 1)[:, None] * nv; j = np.arange(nv)[None]; jn = (j + 1) % nv
    F = np.stack([i + j, i + jn, i + nv + jn, i + nv + j], -1).reshape(-1, 4)
    return mesh('croissant', P, F[:, ::-1], mat)
def croissant_mat():
    M, v = crust('cro', 1.3); M.p(Coat_Weight=0.30, Coat_Roughness=0.25)
    # darker on the ridges, pale and buttery in the folds
    geo = M('NewGeometry'); pt = M.rng(geo.outputs['Pointiness'], 0.43, 0.53, 0.0, 1.0, True)
    old = next(l for l in M.t.links if l.to_socket == M.bsdf.inputs['Base Color']).from_socket
    fold = M.mix(pt, srgb('#edbf74'), M.mix(0.30, old, srgb('#c0701f')))
    wn = M('TexNoise', Scale=3.0, Detail=4.0); M.set(wn, 'Vector', M('TexCoord').outputs['Object'])
    M.p(Base_Color=M.mix(M.math('MULTIPLY', pt, M.rng(wn.outputs[0], 0.30, 0.66, 0.25, 0.95)), fold, srgb('#80390c')))
    return M
def crumb():
    M = Mat('crumb'); tc = M('TexCoord').outputs['Object']
    a = M('TexVoronoi', Scale=17.0, feature='SMOOTH_F1', Randomness=1.0); M.set(a, 'Vector', tc); b = M('TexVoronoi', Scale=46.0, Randomness=1.0); M.set(b, 'Vector', tc)
    n = M('TexNoise', Scale=7.0, Detail=5.0); M.set(n, 'Vector', tc)
    big = M.math('MULTIPLY', M.rng(a.outputs['Distance'], 0.10, 0.34, 1, 0, True), M.rng(n.outputs[0], 0.42, 0.62, 0.05, 1, True)); small = M.rng(b.outputs['Distance'], 0.08, 0.42, 1, 0, True)
    hole = M.math('ADD', M.math('MULTIPLY', big, 0.75), M.math('MULTIPLY', small, 0.35), True)
    M.p(Base_Color=M.mix(hole, srgb('#fff0d2'), srgb('#e3bf85')), Roughness=0.9, Subsurface_Weight=0.35, Subsurface_Radius=(0.06, 0.04, 0.025), Subsurface_Scale=0.5, Specular_IOR_Level=0.15)
    bp = M('Bump', Strength=0.9, Distance=0.035, invert=True); M.set(bp, 'Height', hole); M.p(Normal=bp); return M
def loaf_profile(n=260, humps=2, w=1.0, h=0.98):
    """Outline of a mountain loaf, seen from the cut side"""
    t = np.linspace(0, 1, n, endpoint=False); pts = []
    for a in t * 2 * np.pi:
        c, s_ = math.cos(a), math.sin(a); p = 5.5
        r = (abs(c) ** p + abs(s_) ** p) ** (-1 / p); x, y = r * c * 0.5 * w, r * s_ * 0.5 * h
        pts.append((x, y))
    P = np.array(pts); up = smooth((P[:, 1] + 0.05) / 0.45)
    hump = 0.17 * np.abs(np.cos(np.pi * (P[:, 0] / w) * 1.0 * humps / 2 + (math.pi / 2 if humps == 2 else 0))) ** 0.75
    P[:, 1] += up * hump; P[:, 0] *= 1 + 0.07 * up * (1 - np.abs(P[:, 1] - 0.45))
    return P
def slab(name, P, d, crust_m, crumb_m, ring=0.034, z0=0.0, closed_back=True, bevel=0.018, pillow=0.0):
    """A cut of the loaf: crust round it, crumb on the faces"""
    n = len(P); c = P.mean(0); dirs = P - c; L = np.linalg.norm(dirs, axis=1, keepdims=True)
    def loop(inset, z): Q = c + dirs * (1 - inset / L); return np.c_[Q, np.full(n, z)]
    loops = [loop(ring + 0.0, 0.0), loop(ring * 0.55, 0.0), loop(0.006, 0.006), loop(0, bevel)]
    m = 14
    for i in range(1, m): loops.append(loop(-pillow * math.sin(math.pi * i / m), bevel + (d - 2 * bevel) * i / m))
    loops += [loop(0, d - bevel), loop(0.006, d - 0.006), loop(ring * 0.55, d), loop(ring, d)]
    V = np.concatenate(loops); F = []; mi = []
    for a in range(len(loops) - 1):
        for j in range(n): F.append((a * n + j, a * n + (j + 1) % n, (a + 1) * n + (j + 1) % n, (a + 1) * n + j)); mi.append(0)
    # crumb: rings to the middle so that the face takes the bump well
    for side, base in ((0, 0), (1, (len(loops) - 1) * n)):
        prev = base; z = 0.0 if side == 0 else d
        for r in (0.3, 0.6, 0.85):
            Q = c + (V[base:base + n, :2] - c) * (1 - r); off = len(V); V = np.concatenate([V, np.c_[Q, np.full(n, z + (0.004 if side == 0 else -0.004))]])
            for j in range(n):
                q = (prev + j, off + j, off + (j + 1) % n, prev + (j + 1) % n); F.append(q if side == 0 else q[::-1]); mi.append(1)
            prev = off
        V = np.concatenate([V, [[c[0], c[1], z]]]); m0 = len(V) - 1
        for j in range(n):
            q = (prev + j, m0, prev + (j + 1) % n); F.append(q if side == 0 else q[::-1]); mi.append(1)
    me = bpy.data.meshes.new(name); me.from_pydata(V.tolist(), [], F); me.update()
    me.polygons.foreach_set('use_smooth', [True] * len(F)); me.materials.append(crust_m); me.materials.append(crumb_m); me.polygons.foreach_set('material_index', mi)
    o = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(o); o.location = (0, 0, z0); return o
if __name__ == '__main__':
    what, out, w, samples = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
    s = reset(w, int(w * 0.7), samples, True, 'AgX - Medium High Contrast', 0.1); world(srgb('#cfe0ff'), 0.35)
    if what == 'cro':
        M = croissant_mat(); o = croissant(M.m); o.rotation_euler = (-0.25, 0.12, 0.35); camera((0, 0.6, 7.2), (0, -0.55, 0), 72)
    else:
        C, _ = crust('side', 0.8); K = crumb(); P = loaf_profile()
        g = bpy.data.objects.new('g', None); bpy.context.collection.objects.link(g)
        for i, z in enumerate((1.05, 0.80, 0.55)):
            o = slab(f's{i}', P, 0.17, C.m, K.m, z0=z + 0.1 * (2 - i)); o.parent = g; o.rotation_euler = (0.0, 0.10 * (2 - i), 0.0)
        o = slab('loaf', P, 1.5, C.m, K.m, z0=-1.05, pillow=0.03); o.parent = g
        g.rotation_euler = (0.18, -0.62, 0); camera((0, 0.9, 7.2), (0, 0.1, 0), 75)
    area((-3.0, 4.2, 4.0), (0, 0, 0), 2.0, 420, srgb('#fff0d8')); area((4.5, 0.5, 3.0), (0, 0, 0), 3.0, 110, srgb('#ffd0a0')); area((0, 3.0, -3.5), (0, 0, 0), 4.0, 300, srgb('#fff0d8'))
    render(out)
