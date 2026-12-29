"""Compress net.onnx to int8 for phones and split large files so each stays under Cloudflare's 25 MiB limit.

Usage: python tools/pack_models.py      (after export_transkun.py; needs onnxruntime and onnx)
"""
import hashlib, json, os, tempfile
from onnxruntime.quantization import QuantType, quantize_dynamic
from onnxruntime.quantization.shape_inference import quant_pre_process

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
B, D = os.path.join(ROOT, "build"), os.path.join(ROOT, "public", "models")
LIMIT = 20_000_000

with tempfile.TemporaryDirectory() as t:
    # Optimising first would fold position tables into the file and nearly double its size.
    quant_pre_process(os.path.join(B, "net.onnx"), t + "/pre.onnx", skip_optimization=True, skip_symbolic_shape=True)
    quantize_dynamic(t + "/pre.onnx", os.path.join(B, "net.int8.onnx"), weight_type=QuantType.QInt8,
                     op_types_to_quantize=["MatMul", "Gemm"],
                     # Without per-channel scales, accuracy on an out-of-tune piano falls from 98 to 78.
                     per_channel=True, extra_options={"MatMulConstBOnly": True})

os.makedirs(D, exist_ok=True)
for f in os.listdir(D): os.remove(os.path.join(D, f))
manifest = {}
for name in ["net.int8.onnx", "net.onnx", "score.onnx", "attr.onnx", "frontend.bin"]:
    data = open(os.path.join(B, name), "rb").read()
    parts = [name] if len(data) <= LIMIT else [f"{name}.part{i}" for i in range(-(-len(data) // LIMIT))]
    for i, part in enumerate(parts):
        open(os.path.join(D, part), "wb").write(data[i * LIMIT:(i + 1) * LIMIT])
    manifest[name] = {"bytes": len(data), "parts": parts, "hash": hashlib.sha256(data).hexdigest()[:12]}
json.dump(manifest, open(os.path.join(D, "manifest.json"), "w"), indent=1)
print({k: (round(v["bytes"] / 1e6, 1), len(v["parts"])) for k, v in manifest.items()})
