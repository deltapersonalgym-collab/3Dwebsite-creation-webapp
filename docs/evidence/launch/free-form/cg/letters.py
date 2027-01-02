import sys, math, numpy as np; sys.path.insert(0, 'lib')
from bl import *
import bpy
def crust(name='crust', scale=1.0, top=0.0):
    """Dough that bakes: the value node 'bake' goes from 0 (raw) to 1 (golden) to 1.25 (dark)"""
    M = Mat(name); v = M('Value'); v.name = 'bake'; bake = v.outputs[0]; bake.default_value = 1.0
    geo = M('NewGeometry'); tc = M('TexCoord').outputs['Object']
    sep = M('SeparateXYZ'); M.set(sep, 0, geo.outputs['Normal'])
    # an oven browns what looks up and what sticks out; the sides that touch the tin stay pale
    up = M.rng(sep.outputs['Y'], -0.7, 0.9); front = M.rng(sep.outputs['Z'], -0.1, 0.95)
    big = M('TexNoise', Scale=2.6 * scale, Detail=3.0, Roughness=0.55); M.set(big, 'Vector', tc)
    mid = M('TexNoise', Scale=11.0 * scale, Detail=6.0, Roughness=0.62); M.set(mid, 'Vector', tc)
    fine = M('TexNoise', Scale=85.0 * scale, Detail=4.0, Roughness=0.7); M.set(fine, 'Vector', tc)
    heat = M.math('ADD', M.math('MULTIPLY', front, 0.50), M.math('MULTIPLY', up, 0.30))
    heat = M.math('ADD', heat, M.math('MULTIPLY', up, top))
    heat = M.math('ADD', heat, M.math('MULTIPLY', M.math('SUBTRACT', big.outputs[0], 0.5), 0.75))
    heat = M.math('ADD', heat, M.math('MULTIPLY', M.math('SUBTRACT', mid.outputs[0], 0.5), 0.30))
    t = M.math('MULTIPLY', M.math('ADD', heat, 0.18), bake)
    col = M.ramp(t, [(0.0, srgb('#f6ead0')), (0.22, srgb('#f3dcae')), (0.42, srgb('#e9bb72')), (0.62, srgb('#d3903f')), (0.82, srgb('#ad6425')), (1.0, srgb('#7a3d16'))])
    M.p(Base_Color=col)
    # blisters of the crust and the dusting of flour
    vor = M('TexVoronoi', Scale=34.0 * scale); M.set(vor, 'Vector', tc)
    blister = M.rng(vor.outputs['Distance'], 0.0, 0.28, 1.0, 0.0, True)
    flour_n = M('TexNoise', Scale=5.0 * scale, Detail=8.0, Roughness=0.75); M.set(flour_n, 'Vector', tc)
    flour = M.math('MULTIPLY', M.rng(flour_n.outputs[0], 0.54, 0.70, 0, 1, True), M.rng(fine.outputs[0], 0.42, 0.60, 0, 1, True))
    flour = M.math('MULTIPLY', flour, M.rng(sep.outputs['Y'], -0.1, 0.8))
    cut = M('Attribute', attribute_name='cut').outputs['Fac']
    col = M.mix(M.math('MULTIPLY', cut, M.rng(mid.outputs[0], 0.3, 0.6, 0.6, 0.95)), col, srgb('#f4d9a4'))
    M.p(Base_Color=M.mix(M.math('MULTIPLY', flour, 0.62), col, srgb('#fff6e6')))
    h = M.math('ADD', M.math('MULTIPLY', mid.outputs[0], 0.6), M.math('ADD', M.math('MULTIPLY', blister, 0.35), M.math('MULTIPLY', fine.outputs[0], 0.16)))
    b = M('Bump', Strength=0.34, Distance=0.022); M.set(b, 'Height', h); M.p(Normal=b)
    glaze = M.rng(bake, 0.35, 1.0, 0.0, 0.16)
    M.p(Roughness=M.math('ADD', M.rng(mid.outputs[0], 0.3, 0.7, 0.46, 0.66), M.math('MULTIPLY', flour, 0.3)), Coat_Weight=glaze, Coat_Roughness=0.32,
        Subsurface_Weight=M.rng(bake, 0.0, 1.0, 0.42, 0.10), Subsurface_Radius=(0.09, 0.045, 0.02), Subsurface_Scale=0.6, Specular_IOR_Level=0.38)
    return M, v
def letters(mat, pos, puff=1.75):
    d = np.load('pan/letters.npz'); out = []
    for i, (x, y, rz, s) in enumerate(pos):
        v, f = d[f'v{i}'].copy(), d[f'f{i}']
        o = mesh(f'l{i}', v, f, mat); o.location = (x, y, 0); o.rotation_euler = (0, 0, rz); o.scale = (s, s, s * puff); out.append(o)
        sm = o.modifiers.new('s', 'SMOOTH'); sm.factor = 0.5; sm.iterations = 3
        ds = o.modifiers.new('grow', 'DISPLACE'); ds.mid_level = 0; ds.strength = 0.0
    return out
POS = [(-1.62, 0.02, 0.05, 1.06), (-0.54, -0.05, -0.04, 1.0), (0.52, 0.04, 0.06, 1.04), (1.58, -0.03, -0.05, 1.0)]
if __name__ == '__main__':
    out, w, samples, bake = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), float(sys.argv[4])
    s = reset(w, int(w * 0.42), samples, True, 'AgX - Medium High Contrast', 0.15)
    world(srgb('#bcd4ff'), 0.35)
    M, v = crust(); v.outputs[0].default_value = bake
    ls = letters(M.m, POS)
    for o in ls:
        o.modifiers['grow'].strength = -0.05 * (1 - min(bake, 1)); o.scale[2] *= 0.55 + 0.45 * min(bake, 1)
    camera((0, 0.5, 9.0), (0, 0, 0), 72)
    area((-3.0, 4.2, 4.0), (0, 0, 0), 2.2, 420, srgb('#ffe2b8')); area((4.5, -0.5, 3.0), (0, 0, 0), 3.0, 90, srgb('#ffb37a')); area((0, 3.0, -3.5), (0, 0, 0), 4.0, 260, srgb('#fff0d8'))
    render(out)
