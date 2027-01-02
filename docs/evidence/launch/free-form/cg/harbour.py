import sys, math, numpy as np; sys.path.insert(0, 'lib'); sys.path.insert(0, 'pan')
from bl import *; import bpy
from letters import crust
from breads import croissant, croissant_mat, crumb, loaf_profile, slab, smooth
def grid(fn, nu, nv, mat, name, closed_v=True):
    u = np.linspace(0, 1, nu); v = np.linspace(0, 2 * np.pi, nv, endpoint=False); U, V = np.meshgrid(u, v, indexing='ij'); P = np.stack(fn(U, V), -1).reshape(-1, 3)
    i = np.arange(nu - 1)[:, None] * nv; j = np.arange(nv)[None]; jn = (j + 1) % nv
    return mesh(name, P, np.stack([i + j, i + jn, i + nv + jn, i + nv + j], -1).reshape(-1, 4), mat)
def baguette(mat, L=4.0, R=0.42, cuts=6, name='baguette'):
    """Stands up (Y): slashes run across it at a slant and open"""
    def f(U, V):
        e = np.clip(1 - np.abs(2 * U - 1) ** 7, 0, 1) ** 0.5; y = (U - 0.5) * L
        front = smooth((np.sin(V) + 0.25) / 1.0); ph = (U * (cuts + 0.6) - 0.3 - 0.42 * np.cos(V)); fr = ph - np.floor(ph)
        ear = front * e * (0.16 * np.exp(-((fr - 0.30) / 0.05) ** 2) - 0.20 * np.exp(-((fr - 0.44) / 0.09) ** 2) + 0.05 * np.sin(np.pi * fr))
        r = R * e * (1 + ear + 0.02 * np.sin(U * 31 + V * 2)) * (1 - 0.16 * U)
        return r * np.cos(V), y, r * np.sin(V) * 0.92
    o = grid(f, 620, 120, mat, name); me = o.data
    u = np.linspace(0, 1, 620); v = np.linspace(0, 2 * np.pi, 120, endpoint=False); U, V = np.meshgrid(u, v, indexing='ij')
    ph = (U * (cuts + 0.6) - 0.3 - 0.42 * np.cos(V)); fr = ph - np.floor(ph); cut = np.exp(-((fr - 0.45) / 0.10) ** 4) * smooth((np.sin(V) + 0.1) / 0.8)
    a = me.attributes.new('cut', 'FLOAT', 'POINT'); a.data.foreach_set('value', cut.reshape(-1).astype('f4')); return o
def bun(mat, r=0.5, flat=0.72, name='bun', seed=0):
    rng = np.random.default_rng(seed); a, b = rng.uniform(0, 6, 2)
    def f(U, V):
        p = (U - 0.5) * np.pi; q = r * (1 + 0.03 * np.sin(3 * V + a) * np.cos(p) + 0.02 * np.sin(5 * p + b)); y = q * np.sin(p); y = np.where(y < 0, y * 0.55, y * flat)
        return q * np.cos(p) * np.cos(V), y, q * np.cos(p) * np.sin(V)
    return grid(f, 40, 60, mat, name)
def torus(mat, R, r, name='ring', seg=220, wob=0.05):
    def f(U, V):
        a = U * 2 * np.pi; q = r * (1 + wob * np.sin(a * 5) + wob * 0.6 * np.sin(a * 11 + V)); return (R + q * np.cos(V)) * np.cos(a), (R + q * np.cos(V)) * np.sin(a), q * np.sin(V)
    return grid(f, seg, 40, mat, name)
def stick(mat, a, b, r=0.05, name='stick'):
    a, b = np.array(a, float), np.array(b, float); d = b - a; L = np.linalg.norm(d); d /= L; h = np.array([0, 0, 1.0]) if abs(d[2]) < 0.9 else np.array([1.0, 0, 0]); x = np.cross(d, h); x /= np.linalg.norm(x); y = np.cross(d, x)
    def f(U, V):
        e = np.clip(1 - np.abs(2 * U - 1) ** 14, 0, 1) ** 0.5; q = r * e * (1 + 0.10 * np.sin(U * L * 9) + 0.06 * np.sin(U * L * 23 + V)); P = a + np.multiply.outer(U * L, d) + np.multiply.outer(q * np.cos(V), x) + np.multiply.outer(q * np.sin(V), y)
        return P[..., 0], P[..., 1], P[..., 2]
    return grid(f, 60, 20, mat, name)
def parent(objs, loc=(0, 0, 0), rot=(0, 0, 0), scale=1.0):
    g = bpy.data.objects.new('g', None); bpy.context.collection.objects.link(g)
    for o in objs: o.parent = g
    g.location, g.rotation_euler, g.scale = loc, rot, (scale,) * 3; return g
def windows(pts, w, h, mat):
    V, F = [], []
    for x, y, z in pts:
        b = len(V); V += [(x - w, y - h, z), (x + w, y - h, z), (x + w, y + h, z), (x - w, y + h, z)]; F.append((b, b + 1, b + 2, b + 3))
    return mesh('win', V, F, mat, smooth=False)
def build(state):
    C, _ = crust('c', 0.9, 0.18); C2, _ = crust('c2', 2.2, 0.1); K = crumb(); CR = croissant_mat()
    glow = Mat('glow'); lit = {'night': 7.0, 'dawn': 2.0, 'day': 0.0}[state]
    glow.p(Base_Color=srgb('#5a2c12' if state == 'day' else '#ffcf70'), Emission_Color=srgb('#ffb648'), Emission_Strength=lit, Roughness=0.5)
    # the tall tower: a baguette; beside it a shorter one
    t = baguette(C.m, 6.6, 0.74, 8); t.location = (-3.5, 3.0, -3.2); t2 = baguette(C2.m, 3.9, 0.52, 5); t2.location = (-5.0, 1.7, -2.4); t2.rotation_euler = (0, 0.5, 0.0)
    b3 = baguette(C.m, 3.0, 0.5, 4); b3.location = (-2.2, 1.2, -2.6); b3.rotation_euler = (0, -0.4, 0)
    # the hotel in the shape of a sail: a croissant on its end
    cr = croissant(CR.m); cr.rotation_euler = (0.0, 0.15, -1.15); cr.scale = (1.25, 1.25, 0.9); cr.location = (1.1, 1.35, -2.8)
    # the wheel: a bagel, spokes of bread sticks, buns for cabins
    w = [torus(C2.m, 1.62, 0.15), torus(C2.m, 0.25, 0.10)]
    for i in range(12):
        a = i * math.pi / 6 + 0.13; w.append(stick(C2.m, (0.25 * math.cos(a), 0.25 * math.sin(a), 0), (1.55 * math.cos(a), 1.55 * math.sin(a), 0), 0.035)); b = bun(C.m, 0.19, 0.9, seed=i); b.location = (1.86 * math.cos(a), 1.86 * math.sin(a), 0.03); w.append(b)
    parent(w, (-0.75, 2.45, -1.7), (0, 0.16, 0)); stick(C2.m, (-0.75, 2.4, -1.5), (-1.45, -0.1, -1.4), 0.07); stick(C2.m, (-0.75, 2.4, -1.5), (-0.05, -0.1, -1.4), 0.07)
    # the two brick warehouses: loaves
    P = loaf_profile(); L = []
    for k, (x, z, n, ry) in enumerate(((3.35, -1.5, 2.6, 1.30), (4.9, -3.2, 3.2, 1.34))):
        o = slab(f'w{k}', P, n, C.m, K.m, pillow=0.03); o.location = (x - n * 0.45, 0.50, z + 0.3); o.rotation_euler = (0, ry - 0.75, 0); o.scale = (1.35, 1.25, 1); L.append(o)
    pts = [(-0.55 + i * 0.44, yy, 0) for i in range(5) for yy in (0.0, 0.38)]
    # small houses of rolls along the quay, with lit windows on the towers
    rng = np.random.default_rng(5)
    for i in range(26):
        x = rng.uniform(-7.4, 7.6); z = rng.uniform(-4.2, -2.2); r = rng.uniform(0.24, 0.52); o = bun(C.m if i % 2 else C2.m, r, rng.uniform(0.7, 1.15), seed=i); o.location = (x, 0.06, z)
    windows([(-3.5 + dx, 0.9 + i * 0.62, -3.2 + 0.72 - 0.02 * i) for i in range(8) for dx in (-0.2, 0.2)], 0.055, 0.10, glow.m)
    windows([(-2.2 + dx, 0.5 + i * 0.5, -2.02) for i in range(4) for dx in (-0.14, 0.14)], 0.05, 0.08, glow.m)
    windows([(2.72 + i * 0.36, 0.52, -0.98 + i * 0.0) for i in range(5)], 0.07, 0.11, glow.m)
    # the quay and the bridge of bread sticks
    q = slab('quay', np.array([(x * 9.6, y * 0.17) for x, y in [(math.copysign(abs(math.cos(a)) ** 0.2, math.cos(a)), math.copysign(abs(math.sin(a)) ** 0.5, math.sin(a))) for a in np.linspace(0, 2 * np.pi, 200, endpoint=False)]]), 4.4, C2.m, C2.m, ring=0.02, z0=-5.2)
    bx = 8.6
    for x in (bx - 1.25, bx + 1.6):
        for dz in (-0.28, 0.28): stick(C2.m, (x, -0.2, -4.4 + dz), (x, 2.7, -4.4 + dz), 0.085)
        stick(C2.m, (x, 2.3, -4.8), (x, 2.3, -4.0), 0.07)
    stick(C2.m, (bx - 4.6, 0.95, -4.4), (bx + 7, 0.95, -4.4), 0.10)
    for x in (bx - 1.25, bx + 1.6):
        for k in range(1, 5):
            for sg in (-1, 1): stick(C2.m, (x, 2.62 - 0.12 * k, -4.15), (x + sg * 0.34 * k, 0.98, -4.15), 0.018)
    # a ship: a long roll with two chimneys
    hull = baguette(C.m, 1.9, 0.27, 3); hull.rotation_euler = (0.9, 0, math.pi / 2 + 0.02); hull.location = (-5.9, 0.06, 1.1); hull.scale = (0.8, 1, 1)
    for dx in (-0.25, 0.15): b = baguette(C2.m, 0.5, 0.09, 1); b.location = (-5.9 + dx, 0.42, 1.05)
    c = bun(C2.m, 0.2, 0.8); c.location = (-5.35, 0.28, 1.1); c.scale = (1.5, 1, 0.9)
    # the sea
    M = Mat('sea'); tc = M('TexCoord').outputs['Object']; mp = M('Mapping'); M.set(mp, 'Vector', tc); mp.inputs['Scale'].default_value = (0.55, 1.5, 1.0)
    n1 = M('TexNoise', Scale=2.4, Detail=6.0, Roughness=0.55); M.set(n1, 'Vector', mp); b = M('Bump', Strength=0.22, Distance=0.10); M.set(b, 'Height', n1.outputs[0])
    M.p(Base_Color=srgb({'night': '#0c1d4a', 'dawn': '#7a4a78', 'day': '#1c86b4'}[state]), Roughness=0.10, Normal=b, Specular_IOR_Level=0.6)
    mesh('sea', [(-60, 0, 14), (60, 0, 14), (60, 0, -30), (-60, 0, -30)], [(0, 1, 2, 3)], M.m)
def light(state):
    w = bpy.data.worlds.new('w'); bpy.context.scene.world = w; w.use_nodes = True; t = w.node_tree
    top, hor, k = {'night': ('#0b1740', '#2b3f86', 0.55), 'dawn': ('#5b5fa8', '#ff9a5a', 0.85), 'day': ('#57b7ec', '#fff2d2', 0.85)}[state]
    g = t.nodes.new('ShaderNodeNewGeometry'); s = t.nodes.new('ShaderNodeSeparateXYZ'); t.links.new(g.outputs['Incoming'], s.inputs[0]); r = t.nodes.new('ShaderNodeValToRGB'); m = t.nodes.new('ShaderNodeMath'); m.operation = 'ABSOLUTE'; t.links.new(s.outputs['Y'], m.inputs[0]); t.links.new(m.outputs[0], r.inputs[0])
    r.color_ramp.elements[0].color = (*srgb(hor), 1); r.color_ramp.elements[1].color = (*srgb(top), 1); r.color_ramp.elements[1].position = 0.45; t.links.new(r.outputs[0], t.nodes['Background'].inputs[0]); t.nodes['Background'].inputs[1].default_value = k
    if state == 'night': sun((0.5, -0.6, -0.65), 2.4, srgb('#b9ccff'), 0.1)
    if state == 'dawn': sun((-0.72, -0.34, -0.45), 5.2, srgb('#ffd0a0'), 0.05); sun((0.5, -0.35, -0.75), 2.0, srgb('#ffd9c8'), 0.3)
    if state == 'day': sun((0.45, -0.62, -0.70), 5.0, srgb('#fff3df'), 0.03)
if __name__ == '__main__':
    state, out, w, samples = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
    s = reset(w, int(w * 0.34), samples, True, 'AgX - Medium High Contrast', 0.35); build(state); light(state)
    camera((1.2, 1.7, 21.0), (1.2, 2.75, -2), 27); render(out)
