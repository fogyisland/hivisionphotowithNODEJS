/**
 * 磨皮。
 *
 * 对应上游 `hivision/plugin/beauty/grind_skin.py` 的 `grindSkin`：
 *
 *   Dest = Src * (1 - Opacity) + (Src + 2 * GaussianBlur(BilateralFilter(Src) - Src)) * Opacity
 *
 * 即：双边滤波保边平滑 → 与原图相减得到细节层 → 高斯模糊 → 加倍后加回原图 → 按强度与原图加权混合。
 * 用到的算子（bilateralFilter / subtract / GaussianBlur / add / addWeighted）均为 8 位饱和运算，
 * 与上游逐算子对应。alpha 通道保持不变。
 */
import { ValidationError } from '../errors.js';
import { transformRgb } from '../image/cv-ops.js';
import { getOpenCv } from '../image/opencv.js';
import type { RgbaImage } from '../image/rgba.js';

export interface GrindSkinOptions {
  /** 磨皮程度调节参数（>= 1 的整数），默认 3 */
  grindDegree?: number;
  /** 细节程度调节参数（>= 1 的整数），默认 1 */
  detailDegree?: number;
}

/**
 * 对图像做磨皮。
 *
 * @param strength 磨皮强度 0 ~ 10，<= 0 时原样返回
 */
export function grindSkin(
  image: RgbaImage,
  strength: number,
  options: GrindSkinOptions = {},
): RgbaImage {
  if (strength <= 0) {
    return image;
  }

  const grindDegree = options.grindDegree ?? 3;
  const detailDegree = options.detailDegree ?? 1;
  if (!Number.isInteger(grindDegree) || grindDegree < 1) {
    throw new ValidationError(`磨皮程度参数非法：${grindDegree}`);
  }
  if (!Number.isInteger(detailDegree) || detailDegree < 1) {
    throw new ValidationError(`细节程度参数非法：${detailDegree}`);
  }

  const cv = getOpenCv();
  const opacity = Math.min(10, strength) / 10;
  const diameter = grindDegree * 5;
  const sigma = grindDegree * 12.5;
  const ksize = 2 * detailDegree - 1;

  return transformRgb(image, (src, scope) => {
    // 1. 双边滤波：保边平滑
    const filtered = scope.empty();
    cv.bilateralFilter(src, filtered, diameter, sigma, sigma);

    // 2. 细节层 = 滤波结果 - 原图（8 位饱和减法，不会出现负数）
    const difference = scope.empty();
    cv.subtract(filtered, src, difference);

    // 3. 对细节层做高斯模糊
    const blurred = scope.empty();
    cv.GaussianBlur(difference, blurred, new cv.Size(ksize, ksize), 0);

    // 4. 细节加倍后加回原图
    const doubled = scope.empty();
    cv.add(blurred, blurred, doubled);
    const detailed = scope.empty();
    cv.add(doubled, src, detailed);

    // 5. 按强度与原图加权混合
    const blended = scope.empty();
    cv.addWeighted(detailed, opacity, src, 1 - opacity, 0, blended);
    return blended;
  });
}
