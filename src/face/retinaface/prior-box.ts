/**
 * RetinaFace 先验框（anchor）生成。
 *
 * 与上游 `hivision/creator/retinaface/prior_box.py` 完全一致：
 * 三个特征层（步长 8 / 16 / 32），每层每个网格点放置 2 个先验框，
 * 坐标与尺寸均为相对输入图像的归一化值。
 */

export interface RetinaFaceConfig {
  minSizes: readonly (readonly number[])[];
  steps: readonly number[];
  variance: readonly [number, number];
  clip: boolean;
}

export const RETINAFACE_CONFIG: RetinaFaceConfig = {
  minSizes: [
    [16, 32],
    [64, 128],
    [256, 512],
  ],
  steps: [8, 16, 32],
  variance: [0.1, 0.2],
  clip: false,
};

/** 生成先验框，返回 `[cx, cy, w, h]` 连续存储的数组（长度 = 先验框数量 * 4） */
export function generatePriors(
  config: RetinaFaceConfig,
  imageHeight: number,
  imageWidth: number,
): Float64Array {
  const featureMaps = config.steps.map((step) => [
    Math.ceil(imageHeight / step),
    Math.ceil(imageWidth / step),
  ]);

  let total = 0;
  for (let k = 0; k < featureMaps.length; k += 1) {
    total += featureMaps[k][0] * featureMaps[k][1] * config.minSizes[k].length;
  }

  const priors = new Float64Array(total * 4);
  let offset = 0;
  for (let k = 0; k < featureMaps.length; k += 1) {
    const rows = featureMaps[k][0];
    const cols = featureMaps[k][1];
    const step = config.steps[k];
    const minSizes = config.minSizes[k];
    for (let i = 0; i < rows; i += 1) {
      const cy = ((i + 0.5) * step) / imageHeight;
      for (let j = 0; j < cols; j += 1) {
        const cx = ((j + 0.5) * step) / imageWidth;
        for (const minSize of minSizes) {
          priors[offset] = cx;
          priors[offset + 1] = cy;
          priors[offset + 2] = minSize / imageWidth;
          priors[offset + 3] = minSize / imageHeight;
          offset += 4;
        }
      }
    }
  }

  if (config.clip) {
    for (let i = 0; i < priors.length; i += 1) {
      priors[i] = Math.min(1, Math.max(0, priors[i]));
    }
  }

  return priors;
}
