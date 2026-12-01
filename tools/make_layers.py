"""Split the control-room render into parallax layers.

Usage:  python tools/make_layers.py [path/to/render.png]

Coordinates below are traced on the 1438x810 render (assets/PageBackground.png).
If you swap in a render with the same framing but a higher resolution, they
are scaled automatically.
Outputs go to assets/parallax/: 01-back, 02-room, 03-console, 04-front, 05-atmosphere (.webp)
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "assets" / "PageBackground.png"
OUT = ROOT / "assets" / "parallax"
OUT.mkdir(parents=True, exist_ok=True)

BASE_W, BASE_H = 1438, 810
PAD = 90  # overscan on every side, so moving layers never expose an edge

img = Image.open(SRC).convert("RGB")
W, H = img.size
S = W / BASE_W


def poly(points):
    return [(x * S, y * S) for x, y in points]


def mask_from(draw_fn, feather=1.5):
    m = Image.new("L", (W, H), 0)
    draw_fn(ImageDraw.Draw(m))
    return m.filter(ImageFilter.GaussianBlur(feather * S)) if feather else m


# --- Shapes traced on the render ---------------------------------------
WINDOW = poly([(597, 200), (603, 168), (622, 148), (650, 138), (1000, 98),
               (1438, 52), (1438, 440), (597, 440)])
CONSOLE = poly([(0, 426), (630, 430), (634, 351), (983, 342), (987, 431),
                (1438, 436), (1438, 810), (0, 810)])


def draw_mug(d):
    d.ellipse(poly([(775, 664), (850, 702)]), fill=255)       # rim
    d.rectangle(poly([(778, 683), (846, 745)]), fill=255)     # body
    d.ellipse(poly([(779, 736), (845, 754)]), fill=255)       # base
    d.ellipse(poly([(822, 694), (852, 744)]), fill=255)       # handle


window_m = mask_from(lambda d: d.polygon(WINDOW, fill=255))
console_m = mask_from(lambda d: d.polygon(CONSOLE, fill=255))
mug_m = mask_from(draw_mug, feather=1.2)

# --- Helpers ---------------------------------------------------------------
arr = np.asarray(img).astype(np.float32) / 255.0


def fill_unknown(rgb, known):
    """Push-pull fill: unknown pixels get a blurred blend of known neighbours."""
    known = known[..., None]
    out = rgb * known
    acc_c, acc_w = np.zeros_like(rgb), np.zeros_like(known)
    for radius in (2, 6, 16, 40, 100, 240):
        r = radius * S
        c = np.stack([np.asarray(Image.fromarray((out[..., i] * 255).astype(np.uint8))
                                 .filter(ImageFilter.GaussianBlur(r))) for i in range(3)], -1) / 255.0
        w = np.asarray(Image.fromarray((known[..., 0] * 255).astype(np.uint8))
                       .filter(ImageFilter.GaussianBlur(r)))[..., None] / 255.0
        take = (acc_w < 0.05) & (w > 0.002)
        acc_c = np.where(take, c / np.maximum(w, 1e-4), acc_c)
        acc_w = np.where(take, 1.0, acc_w)
    filled = np.where(acc_w > 0, acc_c, rgb.mean((0, 1)))
    return rgb * known + filled * (1 - known)


def pad(im, alpha_edges=False):
    """Add PAD px on each side by repeating edge pixels (or transparency)."""
    a = np.asarray(im)
    p = int(PAD * S)
    mode = "edge"
    if alpha_edges:
        out = np.pad(a, ((p, p), (p, p), (0, 0)), mode=mode)
        out[..., 3][:p, :] = 0          # nothing above
        out[..., 3][:, :p] = np.pad(a[..., 3], ((p, p), (p, p)), mode="edge")[:, :p]
        return Image.fromarray(out)
    return Image.fromarray(np.pad(a, ((p, p), (p, p), (0, 0)), mode=mode))


def to_img(rgb, alpha=None):
    rgb8 = (np.clip(rgb, 0, 1) * 255).astype(np.uint8)
    if alpha is None:
        return Image.fromarray(rgb8, "RGB")
    return Image.fromarray(np.dstack([rgb8, (alpha * 255).astype(np.uint8)]), "RGBA")


win = np.asarray(window_m) / 255.0
con = np.asarray(console_m) / 255.0
mug = np.asarray(mug_m) / 255.0

# 01 back: what's seen through the window, extended everywhere else
back_known = np.clip(win - con, 0, 1)
back_known = (back_known > 0.98).astype(np.float32)
back = fill_unknown(arr, back_known)
pad(to_img(back)).save(OUT / "01-back.webp", quality=95)

# 02 room: walls with the window cut out; area behind the console filled in
room_known = ((1 - win) * (1 - con) > 0.98).astype(np.float32)
room = fill_unknown(arr, room_known)
room_alpha = 1 - win * (1 - con)          # window is transparent
pad(to_img(room, room_alpha), alpha_edges=False).save(OUT / "02-room.webp", quality=95)

# 03 console: everything in front of the wall line, with the mug removed
mug_hole = np.zeros((H, W))  # mug stays on the console (cutting it out left seams)
con_known = ((con > 0.5) & (mug_hole < 0.01)).astype(np.float32)
console_rgb = fill_unknown(arr, con_known)
hole = (mug_hole > 0)[..., None]
console_rgb = np.where(hole, console_rgb, arr)
console = to_img(console_rgb, con)
p = int(PAD * S)
c_arr = np.asarray(console)
c_pad = np.pad(c_arr, ((p, p), (p, p), (0, 0)), mode="edge")
c_pad[:p, :, 3] = 0  # transparent above
Image.fromarray(c_pad).save(OUT / "03-console.webp", quality=95)

# 04 front: the Crosscheck Manual lying on the desk (generated from the manual cover)
front = Image.new("RGBA", (W + 2 * p, H + 2 * p), (0, 0, 0, 0))

cover_path = ROOT / "manual" / "en" / "1.webp"
if cover_path.exists():
    cover = Image.open(cover_path).convert("RGBA")
    cw = int(330 * S)
    cover = cover.resize((cw, int(cw * cover.height / cover.width)), Image.LANCZOS)
    # dim it to the room's lighting
    rgb = np.asarray(cover).astype(np.float32)
    rgb[..., :3] *= np.array([0.46, 0.42, 0.40])
    # light falls off away from the ceiling lamp (top-left)
    gy = np.linspace(1.0, 0.7, rgb.shape[0])[:, None, None]
    rgb[..., :3] *= gy
    cover = Image.fromarray(rgb.astype(np.uint8), "RGBA")
    # lay it flat on the desk: perspective squash, then rotate
    ch = cover.height
    w0, h0 = cover.size
    flat_h = int(h0 * 0.52)
    coeffs = _ = None
    src = [(0, 0), (w0, 0), (w0, h0), (0, h0)]
    inset = int(w0 * 0.16)
    dst = [(inset, 0), (w0 - inset, 0), (w0, flat_h), (0, flat_h)]

    def find_coeffs(pa, pb):
        m = []
        for (x, y), (X, Y) in zip(pa, pb):
            m.append([x, y, 1, 0, 0, 0, -X * x, -X * y])
            m.append([0, 0, 0, x, y, 1, -Y * x, -Y * y])
        A = np.array(m, dtype=float)
        B = np.array(pb, dtype=float).reshape(8)
        return np.linalg.solve(A, B)

    coeffs = find_coeffs(dst, src)
    flat = cover.transform((w0, flat_h), Image.PERSPECTIVE, coeffs, Image.BICUBIC)
    flat = flat.rotate(9, expand=True, resample=Image.BICUBIC)
    # soft shadow under the manual
    shadow = Image.new("RGBA", flat.size, (0, 0, 0, 0))
    sh_alpha = flat.split()[3].filter(ImageFilter.GaussianBlur(14 * S))
    shadow.putalpha(sh_alpha.point(lambda v: int(v * 0.7)))
    x0, y0 = p + int(40 * S), p + int(H - flat.height * 0.62)
    front.alpha_composite(shadow, (x0 + int(10 * S), y0 + int(14 * S)))
    front.alpha_composite(flat, (x0, y0))
front.save(OUT / "04-front.webp", quality=95)

# 05 atmosphere: haze in the reactor hall, ceiling lamp beam, exit-sign glow
atm = np.zeros((H + 2 * p, W + 2 * p, 4), np.float32)
yy, xx = np.mgrid[0:H + 2 * p, 0:W + 2 * p].astype(np.float32)
xx = (xx - p) / S
yy = (yy - p) / S


def glow(cx, cy, rx, ry, color, strength):
    d = ((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2
    a = np.exp(-d * 2.2) * strength
    for i in range(3):
        atm[..., i] = atm[..., i] * (1 - a) + color[i] * a
    atm[..., 3] = 1 - (1 - atm[..., 3]) * (1 - a)


glow(1080, 330, 380, 150, (0.45, 0.85, 0.85), 0.22)   # reactor rods
glow(280, 110, 120, 80, (0.35, 0.95, 0.45), 0.22)     # exit sign
# lamp beam: a trapezoid of soft light under the ceiling light
beam = Image.new("L", (W + 2 * p, H + 2 * p), 0)
ImageDraw.Draw(beam).polygon(
    [((120 + PAD) * S, (40 + PAD) * S), ((420 + PAD) * S, (40 + PAD) * S),
     ((620 + PAD) * S, (520 + PAD) * S), ((-60 + PAD) * S, (520 + PAD) * S)], fill=255)
beam = np.asarray(beam.filter(ImageFilter.GaussianBlur(50 * S))) / 255.0
fade = np.clip(1 - (yy - 40) / 520, 0, 1)
b = beam * fade * 0.10
for i, c in enumerate((1.0, 0.92, 0.78)):
    atm[..., i] = atm[..., i] * (1 - b) + c * b
atm[..., 3] = 1 - (1 - atm[..., 3]) * (1 - b)
rgb = np.where(atm[..., 3:4] > 0, atm[..., :3] / np.maximum(atm[..., 3:4], 1e-4) * atm[..., 3:4], 0)
Image.fromarray((np.dstack([np.clip(atm[..., :3] / np.maximum(atm[..., 3:4], 1e-3), 0, 1),
                            atm[..., 3]]) * 255).astype(np.uint8), "RGBA").save(OUT / "05-atmosphere.webp", quality=90)

print("layers written to", OUT, "size", W + 2 * p, "x", H + 2 * p)
