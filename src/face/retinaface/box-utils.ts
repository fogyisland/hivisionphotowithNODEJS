/**
 * RetinaFace 输出解码与非极大值抑制。
 *
 * 与上游 `hivision/creator/retinaface/box_utils.py`、`inference.py` 中的 `py_cpu_nms` 一致。
 */

/**
 * 解码边界框回归结果。
 *
 * @param loc 模型输出的位置回归（长度 = 先验框数量 * 4）
 * @param priors 先验框 `[cx, cy, w, h]`
 * @returns `[x1, y1, x2, y2]`（归一化坐标，长度 = 先验框数量 * 4）
 */
export function decodeBoxes(
  loc: Float32Array,
  priors: Float64Array,
  variance: readonly [number, number],
): Float64Array {
  const count = priors.length / 4;
  const boxes = new Float64Array(count * 4);
  for (let i = 0; i < count; i += 1) {
    const p = i * 4;
    const centerX = priors[p] + loc[p] * variance[0] * priors[p + 2];
    const centerY = priors[p + 1] + loc[p + 1] * variance[0] * priors[p + 3];
    const width = priors[p + 2] * Math.exp(loc[p + 2] * variance[1]);
    const height = priors[p + 3] * Math.exp(loc[p + 3] * variance[1]);
    const x1 = centerX - width / 2;
    const y1 = centerY - height / 2;
    boxes[p] = x1;
    boxes[p + 1] = y1;
    boxes[p + 2] = x1 + width;
    boxes[p + 3] = y1 + height;
  }
  return boxes;
}

/**
 * 解码 5 个人脸关键点。
 *
 * @param pre 模型输出的关键点回归（长度 = 先验框数量 * 10）
 * @returns `[x0, y0, x1, y1, ...]`（归一化坐标，长度 = 先验框数量 * 10）
 */
export function decodeLandmarks(
  pre: Float32Array,
  priors: Float64Array,
  variance: readonly [number, number],
): Float64Array {
  const count = priors.length / 4;
  const landmarks = new Float64Array(count * 10);
  for (let i = 0; i < count; i += 1) {
    const p = i * 4;
    const q = i * 10;
    for (let k = 0; k < 5; k += 1) {
      landmarks[q + k * 2] = priors[p] + pre[q + k * 2] * variance[0] * priors[p + 2];
      landmarks[q + k * 2 + 1] = priors[p + 1] + pre[q + k * 2 + 1] * variance[0] * priors[p + 3];
    }
  }
  return landmarks;
}

/**
 * 纯 CPU 的非极大值抑制。
 *
 * @param boxes `[x1, y1, x2, y2]` 连续存储
 * @param scores 与 boxes 对应的置信度
 * @param threshold IoU 阈值
 * @returns 保留下来的下标（按置信度从高到低）
 */
export function nonMaxSuppression(
  boxes: Float64Array,
  scores: Float64Array,
  threshold: number,
): number[] {
  const count = scores.length;
  const areas = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    const p = i * 4;
    areas[i] = (boxes[p + 2] - boxes[p] + 1) * (boxes[p + 3] - boxes[p + 1] + 1);
  }

  let order = Array.from({ length: count }, (_, index) => index);
  order.sort((a, b) => scores[b] - scores[a] || a - b);

  const keep: number[] = [];
  while (order.length > 0) {
    const current = order[0];
    keep.push(current);
    const rest = order.slice(1);
    const cp = current * 4;
    const next: number[] = [];
    for (const other of rest) {
      const op = other * 4;
      const xx1 = Math.max(boxes[cp], boxes[op]);
      const yy1 = Math.max(boxes[cp + 1], boxes[op + 1]);
      const xx2 = Math.min(boxes[cp + 2], boxes[op + 2]);
      const yy2 = Math.min(boxes[cp + 3], boxes[op + 3]);
      const w = Math.max(0, xx2 - xx1 + 1);
      const h = Math.max(0, yy2 - yy1 + 1);
      const inter = w * h;
      const overlap = inter / (areas[current] + areas[other] - inter);
      if (overlap <= threshold) {
        next.push(other);
      }
    }
    order = next;
  }

  return keep;
}
