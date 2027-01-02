# Letters made of dough: glyph -> inflated volume (Poisson) -> mesh, as .npz
import sys, numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage as ni
from scipy.sparse import diags, csr_matrix
from scipy.sparse.linalg import cg
from skimage import measure

def glyph_mask(ch, font, px=520, pad=70, fat=0):
    f = ImageFont.truetype(font, px)
    l, t, r, b = f.getbbox(ch)
    im = Image.new('L', ((r - l) + 2 * pad, (b - t) + 2 * pad), 0)
    ImageDraw.Draw(im).text((pad - l, pad - t), ch, font=f, fill=255, stroke_width=fat, stroke_fill=255)
    return np.asarray(im) / 255.0

def inflate(mask, blur=11.0, step=4):
    # round the corners of the glyph, as dough does, then solve lap(u) = -1 inside
    m = ni.gaussian_filter(mask, blur) > 0.5
    sd = ni.distance_transform_edt(m) - ni.distance_transform_edt(~m)
    sd = ni.zoom(sd, 1 / step, order=1) / step
    ins = sd > 0
    idx = -np.ones(ins.shape, int); idx[ins] = np.arange(ins.sum()); n = ins.sum()
    rows, cols = np.nonzero(ins); data, ri, ci = [], [], []
    me = idx[rows, cols]
    for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
        nb = idx[np.clip(rows + dy, 0, ins.shape[0] - 1), np.clip(cols + dx, 0, ins.shape[1] - 1)]
        ok = nb >= 0; ri.append(me[ok]); ci.append(nb[ok]); data.append(-np.ones(ok.sum()))
    A = csr_matrix((np.concatenate(data), (np.concatenate(ri), np.concatenate(ci))), (n, n)) + diags([4.0 * np.ones(n)], [0])
    x, _ = cg(A, np.ones(n), rtol=1e-4, maxiter=4000)
    u = np.zeros(ins.shape); u[ins] = x
    u = np.where(ins, u, np.maximum(sd, -4) * 3.0)
    return ni.gaussian_filter(u, 1.6), sd

def mesh(ch, font, puff=1.0, px=520, step=4, fat=0, scale=None):
    u, sd = inflate(glyph_mask(ch, font, px, fat=fat), step=step)
    hmax = np.sqrt(max(u.max(), 1e-6) * 2) * puff
    nz = int(hmax * 2 + 9); z = np.linspace(-hmax * 1.15, hmax * 1.15, nz)
    vol = 2 * u[:, :, None] - (z[None, None, :] / puff) ** 2
    vol = np.pad(vol, 1, constant_values=-9.0)
    vol = np.clip(vol, -12, None)
    v, f, _, _ = measure.marching_cubes(vol, 0.0)
    dz = z[1] - z[0]; H, W = u.shape
    # the height is known exactly: put the vertices on it, so that no steps of the grid remain
    zz = (v[:, 2] - 1) * dz + z[0]; uu = ni.map_coordinates(u, [v[:, 0] - 1, v[:, 1] - 1], order=3, mode='nearest')
    ex = puff * np.sqrt(np.clip(2 * uu, 0, None)); w = np.clip((ex / hmax - 0.18) / 0.2, 0, 1)
    v[:, 2] = (zz * (1 - w) + np.sign(zz) * ex * w - z[0]) / dz + 1
    s = scale or (1.0 / (px / step))
    out = np.stack([(v[:, 1] - 1 - W / 2) * s, -(v[:, 0] - 1 - H / 2) * s, ((v[:, 2] - 1) * dz + z[0]) * s], 1)
    return out.astype('f4'), f[:, ::-1].astype('i4')

if __name__ == '__main__':
    font, text, out = sys.argv[1:4]; fat = int(sys.argv[4]) if len(sys.argv) > 4 else 0
    d = {}
    for i, ch in enumerate(text):
        v, f = mesh(ch, font, fat=fat, step=3); d[f'v{i}'], d[f'f{i}'] = v, f; print(ch, v.shape, f.shape, v.min(0).round(2), v.max(0).round(2))
    np.savez(out, **d)
