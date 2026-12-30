"""
Trains the checker on what bench/practice.ts wrote. Needs numpy only.
  python3 bench/train-checker.py src/engine/checker.bin out/a out/b ...
  python3 bench/train-checker.py --test src/engine/checker.bin out/a ...     scores a finished one
About 100,000 notes were used, which takes six runs of practice.ts of seven minutes each.
"""
import json
import struct
import sys

import numpy as np

HIDDEN, INPUTS = 64, 961


def load(names):
    x, right, clip = [], [], []
    for i, name in enumerate(names):
        about = json.load(open(name + '.json'))
        x.append(np.fromfile(name + '.bin', '<f4').reshape(len(about), INPUTS))
        right += [n['right'] for n in about]
        clip += [n['clip'] for n in about]
    return np.vstack(x), np.array(right, np.float32), np.array(clip)


def train(x, y, l2=3e-3, drop=0.35, epochs=12, batch=256, rate=1.5e-3):
    r = np.random.default_rng(0)
    d = x.shape[1]
    # Weights into the hidden units, their offsets, out of them, straight through, and the last offset.
    p = [r.normal(size=(d, HIDDEN)) * np.sqrt(1 / d), np.zeros(HIDDEN), r.normal(size=HIDDEN) * 0.05, np.zeros(d), np.zeros(1)]
    m, v, t = [np.zeros_like(a) for a in p], [np.zeros_like(a) for a in p], 0
    for e in range(epochs):
        order, step = r.permutation(len(x)), rate * 0.5 * (1 + np.cos(np.pi * e / epochs))
        for i in range(0, len(order) - batch + 1, batch):
            j = order[i:i + batch]
            xb = x[j] * (r.random((batch, d)) > drop / 2) / (1 - drop / 2)
            h = np.maximum(0, xb @ p[0] + p[1])
            keep = (r.random(h.shape) > drop) / (1 - drop)
            g = (1 / (1 + np.exp(-((h * keep) @ p[2] + xb @ p[3] + p[4][0]))) - y[j]) / batch
            back = np.outer(g, p[2]) * keep * (h > 0)
            grads = [xb.T @ back + l2 * p[0], back.sum(0), (h * keep).T @ g + l2 * p[2], xb.T @ g + l2 * p[3], np.array([g.sum()])]
            t += 1
            for a, b, c, q in zip(p, m, v, grads):
                b += 0.1 * (q - b)
                c += 0.001 * (q * q - c)
                a -= step * (b / (1 - 0.9 ** t)) / (np.sqrt(c / (1 - 0.999 ** t)) + 1e-8)
    return p


def score(p, x):
    return np.maximum(0, x @ p[0] + p[1]) @ p[2] + x @ p[3] + p[4][0]


def report(p, x, y):
    s = score(p, x)
    print(f'right notes kept {np.mean(s[y == 1] > 0):.1%}, wrong ones taken out {np.mean(s[y == 0] <= 0):.1%}, of {len(y)}')


def read(file):
    data = open(file, 'rb').read()
    h, w, at, out = struct.unpack('<I', data[:4])[0], np.frombuffer(data, '<f4', offset=4), 0, []
    for shape in (INPUTS,), (INPUTS,), (INPUTS,), (INPUTS, h), (h,), (h,), (1,):
        n = int(np.prod(shape))
        out.append(w[at:at + n].reshape(shape))
        at += n
    middle, scale, straight, into, offset, outof, last = out
    return middle, scale, [into, offset, outof, straight, last]


if __name__ == '__main__':
    if sys.argv[1] == '--test':
        middle, scale, p = read(sys.argv[2])
        x, y, _ = load(sys.argv[3:])
        report(p, np.clip((x - middle) / scale, -6, 6), y)
        sys.exit()
    x, y, clip = load(sys.argv[2:])
    held = clip % 8 == 0
    middle, scale = x[~held].mean(0).astype('<f4'), (x[~held].std(0) + 1e-3).astype('<f4')
    x = np.clip((x - middle) / scale, -6, 6).astype(np.float32)
    p = train(x[~held], y[~held])
    report(p, x[held], y[held])
    with open(sys.argv[1], 'wb') as f:
        f.write(struct.pack('<I', HIDDEN) + b''.join(np.asarray(a, '<f4').tobytes() for a in (middle, scale, p[3], p[0], p[1], p[2], p[4])))
