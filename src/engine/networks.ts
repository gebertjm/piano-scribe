import type * as Ort from 'onnxruntime-web';
import type { Networks } from './types';

const FRAMES = 691;

/** Wraps the three ONNX sessions. Works with any onnxruntime build (web or node). */
export function wrapSessions(ort: Pick<typeof Ort, 'Tensor'>, s: { net: Ort.InferenceSession; score: Ort.InferenceSession; attr: Ort.InferenceSession }): Networks {
  const f32 = (data: Float32Array, dims: number[]) => new ort.Tensor('float32', data, dims);
  return {
    async net(x) { return (await s.net.run({ features: f32(x, [1, FRAMES, 229, 6]) })).ctx.data as Float32Array; },
    async score(x, p) { return (await s.score.run({ ctx: f32(x, [p, FRAMES, 256]) })).score.data as Float32Array; },
    async attr(x, n) {
      const r = await s.attr.run({ x: f32(x, [n, 768]) });
      return { velocity: r.velocity.data as Float32Array, bounds: r.bounds.data as Float32Array };
    },
  };
}
