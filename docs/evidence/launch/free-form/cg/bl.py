# Small helpers for Blender scenes that are written as code
import bpy, math, numpy as np
from mathutils import Vector
def reset(w=960, h=540, samples=32, alpha=True, look='AgX - Medium High Contrast', exposure=0.0):
    bpy.ops.wm.read_factory_settings(use_empty=True); s = bpy.context.scene
    s.render.engine = 'CYCLES'; c = s.cycles; c.device = 'CPU'; c.samples = samples; c.use_adaptive_sampling = True; c.adaptive_threshold = 0.03
    c.use_denoising = True; c.denoiser = 'OPENIMAGEDENOISE'; c.max_bounces = 8; c.transparent_max_bounces = 12; c.caustics_reflective = False; c.caustics_refractive = False
    s.render.resolution_x, s.render.resolution_y = w, h; s.render.film_transparent = alpha; s.render.use_persistent_data = True
    s.render.image_settings.file_format = 'PNG'; s.render.image_settings.color_mode = 'RGBA' if alpha else 'RGB'
    s.view_settings.view_transform = 'AgX'
    try: s.view_settings.look = look
    except Exception: pass
    s.view_settings.exposure = exposure
    return s
def world(color=(1, 1, 1), strength=0.4):
    w = bpy.data.worlds.new('w'); bpy.context.scene.world = w; w.use_nodes = True
    b = w.node_tree.nodes['Background']; b.inputs[0].default_value = (*color, 1); b.inputs[1].default_value = strength; return b
UP = [0, 1, 0]
def look_at(o, target):
    from mathutils import Matrix
    f = (Vector(target) - o.location).normalized(); u = Vector(UP)
    if abs(f.dot(u)) > 0.999: u = Vector((0, 0, 1)) if abs(f.z) < 0.9 else Vector((0, 1, 0))
    r = f.cross(u).normalized(); u = r.cross(f)
    o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = Matrix((r, u, -f)).transposed().to_quaternion()
def camera(loc, target, lens=50, dof=None, fstop=2.8):
    c = bpy.data.cameras.new('c'); o = bpy.data.objects.new('c', c); bpy.context.collection.objects.link(o); o.location = loc; c.lens = lens; look_at(o, target)
    if dof is not None: c.dof.use_dof = True; c.dof.focus_distance = dof; c.dof.aperture_fstop = fstop
    bpy.context.scene.camera = o; return o
def area(loc, target, size, power, color=(1, 1, 1), sy=None, spread=None):
    l = bpy.data.lights.new('a', 'AREA'); l.energy = power; l.color = color; l.size = size
    if sy: l.shape = 'RECTANGLE'; l.size_y = sy
    if spread: l.spread = spread
    o = bpy.data.objects.new('a', l); bpy.context.collection.objects.link(o); o.location = loc; look_at(o, target); return o
def sun(direction, power, color=(1, 1, 1), angle=0.05):
    l = bpy.data.lights.new('s', 'SUN'); l.energy = power; l.color = color; l.angle = angle
    o = bpy.data.objects.new('s', l); bpy.context.collection.objects.link(o); o.location = Vector(direction) * -5; look_at(o, (0, 0, 0)); return o
def mesh(name, v, f, mat=None, smooth=True, loc=(0, 0, 0)):
    m = bpy.data.meshes.new(name); m.from_pydata(np.asarray(v).tolist(), [], np.asarray(f).tolist()); m.update()
    if smooth: m.polygons.foreach_set('use_smooth', [True] * len(m.polygons))
    o = bpy.data.objects.new(name, m); bpy.context.collection.objects.link(o); o.location = loc
    if mat: m.materials.append(mat)
    return o
class Mat:
    """A node material built with short calls: m('ShaderNodeTexNoise', Scale=4) -> node"""
    def __init__(self, name):
        self.m = bpy.data.materials.new(name); self.m.use_nodes = True; self.t = self.m.node_tree
        self.bsdf = next(n for n in self.t.nodes if n.type == 'BSDF_PRINCIPLED'); self.out = next(n for n in self.t.nodes if n.type == 'OUTPUT_MATERIAL')
    def __call__(self, kind, **kw):
        n = self.t.nodes.new('ShaderNode' + kind)
        for k, v in kw.items():
            if hasattr(n, k) and k not in n.inputs: setattr(n, k, v)
            else: self.set(n, k, v)
        return n
    def set(self, n, k, v):
        i = n.inputs[k] if not isinstance(k, int) else n.inputs[k]
        if isinstance(v, bpy.types.NodeSocket): self.t.links.new(v, i)
        elif isinstance(v, bpy.types.Node): self.t.links.new(v.outputs[0], i)
        elif i.type == 'RGBA' and len(v) == 3: i.default_value = (*v, 1)
        else: i.default_value = v
    def p(self, **kw):
        for k, v in kw.items(): self.set(self.bsdf, k.replace('_', ' '), v)
        return self
    def math(self, op, a, b=0.0, clamp=False):
        n = self.t.nodes.new('ShaderNodeMath'); n.operation = op; n.use_clamp = clamp; self.set(n, 0, a); self.set(n, 1, b); return n.outputs[0]
    def ramp(self, fac, stops, interp='LINEAR'):
        n = self.t.nodes.new('ShaderNodeValToRGB'); e = n.color_ramp; e.interpolation = interp; self.set(n, 0, fac)
        while len(e.elements) < len(stops): e.elements.new(0.5)
        for el, (p, c) in zip(e.elements, stops): el.position = p; el.color = (*c, 1) if len(c) == 3 else c
        return n.outputs[0]
    def mix(self, f, a, b, mode='MIX'):
        n = self.t.nodes.new('ShaderNodeMix'); n.data_type = 'RGBA'; n.blend_type = mode
        self.set(n, 0, f); self.set(n, 6, a); self.set(n, 7, b); return n.outputs[2]
    def rng(self, v, a, b, c=0.0, d=1.0, smooth=False):
        n = self.t.nodes.new('ShaderNodeMapRange'); n.clamp = True
        if smooth: n.interpolation_type = 'SMOOTHSTEP'
        for i, x in enumerate((v, a, b, c, d)): self.set(n, i, x)
        return n.outputs[0]
def srgb(h):
    h = h.lstrip('#'); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c)
def render(path, frame=None):
    s = bpy.context.scene
    if frame is not None: s.frame_set(frame)
    s.render.filepath = path; bpy.ops.render.render(write_still=True)
