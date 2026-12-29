"""Export the pretrained Transkun piano model (MIT, Yujia Yan) for the browser.

Usage: python tools/export_transkun.py [clip.wav]
Needs: torch (CPU is fine), transkun, moduleconf, onnx, numpy, scipy, soxr.

Writes to build/ (run pack_models.py next to produce what the app serves):
  net.onnx       log-mel features [1,T,229,6]  -> ctx [90,T,256]
  score.onnx     ctx block [P,T,256]           -> score [P,T(begin),T(end)]
  attr.onnx      interval features [N,768]     -> velocity logits [N,128], onset/offset logits [N,4]
  frontend.bin   analysis windows and mel filterbank
With a clip, also writes tests/fixtures/golden.json: the original model's notes, for the parity test.
"""
import json, os, struct, sys, types, warnings
warnings.filterwarnings("ignore")
import numpy as np, torch, moduleconf

# torchaudio is only used to build a filterbank that the checkpoint already contains.
if "torchaudio" not in sys.modules:
    sys.modules["torchaudio"] = types.SimpleNamespace(functional=types.SimpleNamespace(
        melscale_fbanks=lambda n_freqs, f_min, f_max, n_mels, sample_rate: torch.zeros(n_freqs, n_mels)))
import torch.utils.checkpoint
torch.utils.checkpoint.checkpoint = lambda fn, *a, **k: fn(*a)  # training-only wrapper; breaks tracing
import transkun

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "build")
os.makedirs(OUT, exist_ok=True)
PRE = os.path.join(os.path.dirname(transkun.__file__), "pretrained")
FRAMES = 691  # 16 s at 44.1 kHz, hop 1024

conf = moduleconf.parseFromFile(PRE + "/2.0.conf")
model = conf["Model"].module.TransKun(conf=conf["Model"].config)
ck = torch.load(PRE + "/2.0.pt", map_location="cpu", weights_only=False)
missing = model.load_state_dict(ck.get("best_state_dict", ck.get("state_dict")), strict=False).missing_keys
assert not missing, missing
model.eval()


class Net(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.backbone = model.backbone
        self.register_buffer("idx", torch.tensor(model.targetMIDIPitch))

    def forward(self, features):
        return self.backbone(features, outputIndices=self.idx)[0]


class Score(torch.nn.Module):
    """Same maths as ScaledInnerProductIntervalScorer, transposed so each begin frame is contiguous."""
    def __init__(self):
        super().__init__()
        self.map = model.scorer.map
        self.n = model.scorer.size * model.scorer.expansionFactor
        assert model.scorer.lengthScaling == "linear"
        t = torch.arange(FRAMES).float()
        self.register_buffer("length", (t[None] - t[:, None]).abs())
        self.register_buffer("eye", torch.eye(FRAMES))

    def forward(self, ctx):
        q, k, diag = self.map(ctx).split([self.n, self.n, 1], dim=-1)
        s = torch.matmul(k, (q / self.n ** 0.5).transpose(-1, -2)) * self.length
        return s + diag * self.eye


class Attr(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.v, self.o = model.velocityPredictor, model.refinedOFPredictor

    def forward(self, x):
        return self.v(x), self.o(x)


def export(mod, args, name, inputs, outputs, dynamic=None):
    path = os.path.join(OUT, name)
    torch.onnx.export(mod.eval(), args, path, input_names=inputs, output_names=outputs,
                      opset_version=17, dynamo=False, dynamic_axes=dynamic or {})
    print(name, round(os.path.getsize(path) / 1e6, 2), "MB", flush=True)


with torch.no_grad():
    x = torch.randn(1, FRAMES, 229, 6) * .1 + .3
    export(Net(), (x,), "net.onnx", ["features"], ["ctx"])
    ctx = Net()(x)
    export(Score(), (ctx[:4],), "score.onnx", ["ctx"], ["score"], {"ctx": {0: "p"}, "score": {0: "p"}})
    export(Attr(), (torch.randn(5, 768),), "attr.onnx", ["x"], ["velocity", "bounds"],
           {"x": {0: "n"}, "velocity": {0: "n"}, "bounds": {0: "n"}})
    ref, _ = model.scorer(ctx[None, :4])           # [end, begin, 1, P]
    mine = Score()(ctx[:4])                        # [P, begin, end]
    print("scorer max diff", float((ref[:, :, 0].permute(2, 1, 0) - mine).abs().max()))

    fe = model.framewiseFeatureExtractor
    sp = fe.spectrogramExtractor
    wins = torch.cat([sp.win[None], sp.winGen.get().t()]).numpy().astype("<f4")
    mel = fe.freq2mels.numpy().astype("<f4")       # [2049, 229]
    bands, weights = [], []
    for m in range(mel.shape[1]):
        nz = np.nonzero(mel[:, m])[0]
        a, b = (int(nz[0]), int(nz[-1]) + 1) if len(nz) else (0, 0)
        bands.append([a, b]); weights.append(mel[a:b, m])
    head = json.dumps({"window": 4096, "hop": 1024, "fs": model.fs, "nWin": len(wins), "nMel": mel.shape[1],
                       "eps": fe.eps, "bands": bands}).encode()
    head += b" " * (-len(head) % 4)
    with open(os.path.join(OUT, "frontend.bin"), "wb") as f:
        f.write(struct.pack("<I", len(head)) + head + wins.tobytes() + np.concatenate(weights).tobytes())

    if len(sys.argv) > 1:
        import scipy.io.wavfile as w, soxr
        sr, a = w.read(sys.argv[1])
        a = soxr.resample(a.astype(np.float32) / 32768, sr, model.fs).astype(np.float32)
        a16 = np.clip(np.round(a * 32767), -32768, 32767).astype("<i2")
        w.write(os.path.join(ROOT, "tests", "fixtures", "golden.wav"), model.fs, a16)
        ev = model.transcribe(torch.from_numpy(a16.astype(np.float32) / 32768)[:, None])
        json.dump([[round(e.start, 4), round(e.end, 4), e.pitch, e.velocity] for e in ev],
                  open(os.path.join(ROOT, "tests", "fixtures", "golden.json"), "w"))
        print("golden notes", len(ev))
