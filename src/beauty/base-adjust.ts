/**
 * 亮度 / 对比度 / 锐化 / 饱和度调整。
 *
 * 对应上游 `hivision/plugin/beauty/base_adjust.py`，处理顺序完全一致：
 * 饱和度（HSV 空间）→ 亮度与对比度（convertScaleAbs）→ 锐化（卷积 + 加权混合）。
 */
import { transformRgb } from '../image/cv-ops.js';
import { getOpenCv } from '../image/opencv.js';
import { cloneRgbaImage, type RgbaImage } from '../image/rgba.js';

function adjustSaturation(image: RgbaImage, saturationFactor: number): RgbaImage {
  const cv = getOpenCv();
  // 与上游一致：饱和度按 float32 运算后再截断为整数
  const ratio = Math.fround(saturationFactor / 100);
  return transformRgb(image, (src, scope) => {
    const hsv = scope.empty();
    cv.cvtColor(src, hsv, cv.COLOR_RGB2HSV);

    const channels = scope.track(new cv.MatVector());
    cv.split(hsv, channels);

    // 原地调整 S 通道：s = clip(s + s * ratio, 0, 255)
    const saturation = channels.get(1);
    const data = saturation.data;
    for (let i = 0; i < data.length; i += 1) {
      const current = Math.fround(data[i]);
      const value = Math.trunc(Math.fround(current + Math.fround(current * ratio)));
      data[i] = value < 0 ? 0 : value > 255 ? 255 : value;
    }

    const merged = scope.empty();
    cv.merge(channels, merged);

    const rgb = scope.empty();
    cv.cvtColor(merged, rgb, cv.COLOR_HSV2RGB);
    return rgb;
  });
}

function sharpenImage(image: RgbaImage, strength: number): RgbaImage {
  if (strength === 0) {
    return cloneRgbaImage(image);
  }
  const cv = getOpenCv();
  const scaled = strength * 20;
  const kernelStrength = 1 + scaled / 500;
  const kernelData = new Float64Array([
    -0.5 * kernelStrength,
    -0.5 * kernelStrength,
    -0.5 * kernelStrength,
    -0.5 * kernelStrength,
    5 * kernelStrength,
    -0.5 * kernelStrength,
    -0.5 * kernelStrength,
    -0.5 * kernelStrength,
    -0.5 * kernelStrength,
  ]);
  const blendRatio = scaled / 200;

  return transformRgb(image, (src, scope) => {
    const kernel = scope.track(cv.matFromArray(3, 3, cv.CV_64F, kernelData));
    const sharpened = scope.empty();
    cv.filter2D(src, sharpened, -1, kernel);
    const blended = scope.empty();
    cv.addWeighted(src, 1 - blendRatio, sharpened, blendRatio, 0, blended);
    return blended;
  });
}

export function adjustBrightnessContrastSharpenSaturation(
  image: RgbaImage,
  brightnessFactor = 0,
  contrastFactor = 0,
  sharpenStrength = 0,
  saturationFactor = 0,
): RgbaImage {
  if (
    brightnessFactor === 0 &&
    contrastFactor === 0 &&
    sharpenStrength === 0 &&
    saturationFactor === 0
  ) {
    return cloneRgbaImage(image);
  }

  const cv = getOpenCv();
  let result = image;

  if (saturationFactor !== 0) {
    result = adjustSaturation(result, saturationFactor);
  }

  const alpha = 1 + contrastFactor / 100;
  const beta = brightnessFactor;
  result = transformRgb(result, (src, scope) => {
    const adjusted = scope.empty();
    cv.convertScaleAbs(src, adjusted, alpha, beta);
    return adjusted;
  });

  return sharpenImage(result, sharpenStrength);
}
