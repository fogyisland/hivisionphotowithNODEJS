/**
 * 与 Pillow `Image.resize` 等价的重采样实现。
 *
 * 上游 Python 版在 RMBG / BiRefNet 的预处理与后处理中使用的是 PIL 的 BILINEAR / BICUBIC，
 * 它们的降采样带有抗锯齿（卷积核按缩放比例展宽），与 OpenCV 的 INTER_LINEAR / INTER_AREA
 * 并不等价。为了让抠图结果与上游保持一致，这里按 PIL `libImaging/Resample.c` 的算法复刻：
 * 先水平后垂直，卷积核中心对齐输出像素中心，权重归一化，每一级结果四舍五入并裁剪到 0~255。
 */

export type PilResample = 'bilinear' | 'bicubic';

interface ResampleFilter {
  /** 基础支撑半径（像素） */
  support: number;
  weight(x: number): number;
}

const BILINEAR: ResampleFilter = {
  support: 1,
  weight(x: number): number {
    const abs = Math.abs(x);
    return abs < 1 ? 1 - abs : 0;
  },
};

const BICUBIC: ResampleFilter = {
  support: 2,
  weight(x: number): number {
    const a = -0.5;
    let abs = Math.abs(x);
    if (abs < 1) {
      return (a + 2) * abs * abs * abs - (a + 3) * abs * abs + 1;
    }
    if (abs < 2) {
      abs = (abs - 5) * abs * abs + 8 * abs - 4;
      return a * abs;
    }
    return 0;
  },
};

interface Coefficients {
  /** 每个输出像素的采样起点 */
  starts: Int32Array;
  /** 每个输出像素的有效采样个数 */
  counts: Int32Array;
  /** 权重表，长度 outSize * ksize */
  weights: Float64Array;
  ksize: number;
}

function computeCoefficients(
  inSize: number,
  outSize: number,
  filter: ResampleFilter,
): Coefficients {
  const scale = inSize / outSize;
  const filterScale = scale < 1 ? 1 : scale;
  const support = filter.support * filterScale;
  const ksize = Math.ceil(support) * 2 + 1;

  const starts = new Int32Array(outSize);
  const counts = new Int32Array(outSize);
  const weights = new Float64Array(outSize * ksize);

  for (let out = 0; out < outSize; out += 1) {
    const center = (out + 0.5) * scale;
    let xmin = Math.trunc(center - support + 0.5);
    if (xmin < 0) {
      xmin = 0;
    }
    let xmax = Math.trunc(center + support + 0.5);
    if (xmax > inSize) {
      xmax = inSize;
    }
    const count = xmax - xmin;
    const base = out * ksize;
    let sum = 0;
    for (let k = 0; k < count; k += 1) {
      const w = filter.weight((k + xmin - center + 0.5) / filterScale);
      weights[base + k] = w;
      sum += w;
    }
    if (sum !== 0) {
      for (let k = 0; k < count; k += 1) {
        weights[base + k] /= sum;
      }
    }
    starts[out] = xmin;
    counts[out] = count;
  }

  return { starts, counts, weights, ksize };
}

function clampToByte(value: number): number {
  if (value <= 0) {
    return 0;
  }
  if (value >= 255) {
    return 255;
  }
  return Math.round(value);
}

/**
 * 按 PIL 的算法缩放 8 位交错存储的图像数据。
 *
 * @param source 源数据（长度 sourceWidth * sourceHeight * channels）
 * @param channels 通道数（1 / 3 / 4）
 */
export function pilResize(
  source: Uint8Array,
  sourceWidth: number,
  sourceHeight: number,
  channels: number,
  targetWidth: number,
  targetHeight: number,
  resample: PilResample,
): Uint8Array {
  const expected = sourceWidth * sourceHeight * channels;
  if (source.length !== expected) {
    throw new Error(`源数据长度不匹配：期望 ${expected}，实际 ${source.length}`);
  }
  if (targetWidth <= 0 || targetHeight <= 0) {
    throw new Error(`缩放目标尺寸非法：${targetWidth}x${targetHeight}`);
  }
  if (sourceWidth === targetWidth && sourceHeight === targetHeight) {
    return new Uint8Array(source);
  }

  const filter = resample === 'bilinear' ? BILINEAR : BICUBIC;

  // 1. 水平方向：sourceHeight × targetWidth
  const horizontal = computeCoefficients(sourceWidth, targetWidth, filter);
  const intermediate = new Uint8Array(targetWidth * sourceHeight * channels);
  for (let y = 0; y < sourceHeight; y += 1) {
    const rowOffset = y * sourceWidth * channels;
    const outRowOffset = y * targetWidth * channels;
    for (let x = 0; x < targetWidth; x += 1) {
      const start = horizontal.starts[x];
      const count = horizontal.counts[x];
      const weightBase = x * horizontal.ksize;
      const outOffset = outRowOffset + x * channels;
      for (let c = 0; c < channels; c += 1) {
        let acc = 0;
        for (let k = 0; k < count; k += 1) {
          acc +=
            source[rowOffset + (start + k) * channels + c] * horizontal.weights[weightBase + k];
        }
        intermediate[outOffset + c] = clampToByte(acc);
      }
    }
  }

  // 2. 垂直方向：targetHeight × targetWidth
  const vertical = computeCoefficients(sourceHeight, targetHeight, filter);
  const output = new Uint8Array(targetWidth * targetHeight * channels);
  const rowStride = targetWidth * channels;
  for (let y = 0; y < targetHeight; y += 1) {
    const start = vertical.starts[y];
    const count = vertical.counts[y];
    const weightBase = y * vertical.ksize;
    const outRowOffset = y * rowStride;
    for (let x = 0; x < rowStride; x += 1) {
      let acc = 0;
      for (let k = 0; k < count; k += 1) {
        acc += intermediate[(start + k) * rowStride + x] * vertical.weights[weightBase + k];
      }
      output[outRowOffset + x] = clampToByte(acc);
    }
  }

  return output;
}
