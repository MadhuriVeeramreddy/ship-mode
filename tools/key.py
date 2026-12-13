"""Turn a character clip into keyed RGBA frames, ready for tools/encode.sh.

The source is a flat near-white (#fdfdfd) background. A plain colorkey is not good
enough: it also punches out eye whites and teeth, because those are the same colour
as the background. So the background is identified by
connected-component labelling instead — only near-white regions that touch the frame
border are treated as background, which leaves every interior white opaque.

Two details that matter for the encode that follows:

  soft alpha   edge pixels get partial alpha from their distance to the background
               colour, and their colour is un-mixed against that known background so
               dark outlines don't keep a white fringe.

  edge extend  fully-clear pixels are filled with the nearest opaque colour. VP9 stores
               alpha as a separate lossy plane over 4:2:0 chroma, so clear pixels come
               back as alpha 1-4 rather than 0. Whatever colour sits underneath does
               faintly show; making it the nearest real colour turns that leakage into
               an invisible glow instead of a dark noisy rectangle. Without this step
               the alpha plane also compresses far worse — it was the single change
               that took clear pixels from 5% to 87% of the frame.

Needs: ffmpeg, numpy, scipy, pillow.   Usage: python3 tools/key.py path/to/clip.mp4
Expects 1280x720. The tray icon crop near the bottom matches the original clip: adjust
the frame and the box to wherever your character has settled.
"""
import os
import subprocess
import sys

import numpy as np
from scipy import ndimage
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '..', 'entry.mp4')
WORK = os.path.join(ROOT, 'tools', 'frames')
ASSETS = os.path.join(ROOT, 'app', 'assets')

W, H = 1280, 720
BG = np.array([253.0, 253.0, 253.0])
LO, HI = 4.0, 26.0          # distance from bg: below LO clear, above HI opaque

os.makedirs(WORK, exist_ok=True)
os.makedirs(ASSETS, exist_ok=True)

proc = subprocess.Popen(
    ['ffmpeg', '-v', 'error', '-i', SRC, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    stdout=subprocess.PIPE,
)

n = 0
while True:
    raw = proc.stdout.read(W * H * 3)
    if len(raw) < W * H * 3:
        break
    rgb = np.frombuffer(raw, np.uint8).reshape(H, W, 3).astype(np.float32)

    dist = np.abs(rgb - BG).max(axis=2)
    soft = np.clip((dist - LO) / (HI - LO), 0.0, 1.0)

    # only border-connected near-white counts as background
    lab, _ = ndimage.label(soft < 1.0)
    border = set(lab[0, :]) | set(lab[-1, :]) | set(lab[:, 0]) | set(lab[:, -1])
    border.discard(0)
    outside = np.isin(lab, list(border))
    alpha = np.where(outside, soft, 1.0).astype(np.float32)

    # un-mix the background out of anti-aliased edge pixels
    a = alpha[..., None]
    clean = np.clip((rgb - (1.0 - a) * BG) / np.maximum(a, 1e-3), 0, 255)
    out = np.where(a > 0.995, rgb, clean)

    # edge-extend colour into the clear region
    holes = alpha == 0
    if holes.any() and (~holes).any():
        _, idx = ndimage.distance_transform_edt(holes, return_indices=True)
        out = out[idx[0], idx[1]]

    Image.fromarray(np.dstack([out, alpha * 255.0]).astype(np.uint8)).save(
        os.path.join(WORK, f'f{n:04d}.png'))
    n += 1

proc.stdout.close()
proc.wait()
print(f'keyed {n} frames -> tools/frames/')

# Menu bar icon: the character's silhouette as a macOS template image (black + alpha, *Template.png
# so the system inverts it for light and dark menu bars automatically).
settled = Image.open(os.path.join(WORK, 'f0144.png')).convert('RGBA').crop((159, 68, 786, 619))
for size, name in ((16, 'trayTemplate.png'), (32, 'trayTemplate@2x.png')):
    h = int(round(settled.height / settled.width * size))
    a = np.array(settled.resize((size, h), Image.LANCZOS))[..., 3]
    canvas = np.zeros((size, size, 4), np.uint8)
    top = (size - h) // 2
    canvas[top:top + h, :, 3] = a
    Image.fromarray(canvas).save(os.path.join(ASSETS, name))
print('wrote tray icons')
