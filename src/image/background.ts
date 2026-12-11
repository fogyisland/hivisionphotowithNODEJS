/**
 * 为透明图像添加背景。
 *
 * 对应上游 `hivision/utils.py` 的 `add_background` 与 `generate_gradient`：
 * - `pure_color`：纯色填充
 * - `updown_gradient`：自上而下由背景色渐变到白色
 * - `center_gradient`：以中心为圆心的同心椭圆渐变到白色
 *
 * 合成公式与上游一致：`out = (前景 - 背景) * (alpha / 255) + 背景`，结果截断为整数。
 */
import { ValidationError } from '../errors.js';
import { copyMatData, withCvScope } from './cv-ops.js';
import { getOpenCv } from './opencv.js';
import type { RgbaImage } from './rgba.js';

export type BackgroundMode = 'pure_color' | 'updown_gradient' | 'center_gradient';

export const BACKGROUND_MODES: readonly BackgroundMode[] = [
  'pure_color',
  'updown_gradient',
  'center_gradient',
];

export type RgbColor = readonly [red: number, green: number, blue: number];

/**
 * 解析十六进制颜色（可带 `#` 前缀）。
 *
 * 与上游 `hex_to_rgb` 保持一致：6 位颜色每 2 位一个通道；
 * 3 位颜色按「每个字符一个通道」解析（`fff` → 15,15,15），不做 CSS 式展开。
 */
export function hexToRgb(value: string): RgbColor {
  if (typeof value !== 'string') {
    throw new ValidationError('颜色值必须为字符串');
  }
  const hex = value.trim().replace(/^#/, '');
  if ((hex.length !== 3 && hex.length !== 6) || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new ValidationError(`颜色值非法：${value}，应为 3 位或 6 位十六进制，如 638cce`);
  }
  const step = hex.length / 3;
  return [
    Number.parseInt(hex.slice(0, step), 16),
    Number.parseInt(hex.slice(step, step * 2), 16),
    Number.parseInt(hex.slice(step * 2, step * 3), 16),
  ];
}

interface BackgroundPlanes {
  red: Uint8Array;
  green: Uint8Array;
  blue: Uint8Array;
}

function gradientValue(position: number, total: number, start: number): number {
  // 与上游一致：从背景色线性过渡到白色，并截断为整数
  return Math.trunc((position / total) * 255 + ((total - position) / total) * start);
}

function buildPlanes(
  width: number,
  height: number,
  color: RgbColor,
  mode: BackgroundMode,
): BackgroundPlanes {
  const size = width * height;

  if (mode === 'pure_color') {
    return {
      red: new Uint8Array(size).fill(color[0]),
      green: new Uint8Array(size).fill(color[1]),
      blue: new Uint8Array(size).fill(color[2]),
    };
  }

  if (mode === 'updown_gradient') {
    const planes: BackgroundPlanes = {
      red: new Uint8Array(size),
      green: new Uint8Array(size),
      blue: new Uint8Array(size),
    };
    for (let y = 0; y < height; y += 1) {
      const rowStart = y * width;
      planes.red.fill(gradientValue(y, height, color[0]), rowStart, rowStart + width);
      planes.green.fill(gradientValue(y, height, color[1]), rowStart, rowStart + width);
      planes.blue.fill(gradientValue(y, height, color[2]), rowStart, rowStart + width);
    }
    return planes;
  }

  // center_gradient：按同心椭圆由外到内依次绘制，内层覆盖外层
  const cv = getOpenCv();
  const endAxies = Math.max(height, width);
  const interleaved = withCvScope((scope) => {
    const canvas = scope.zeros(height, width, 3);
    const center = new cv.Point(Math.floor(width / 2), Math.floor(height / 2));
    for (let y = 0; y < endAxies; y += 1) {
      const axes = endAxies - y;
      const fill = new cv.Scalar(
        gradientValue(y, endAxies, color[0]),
        gradientValue(y, endAxies, color[1]),
        gradientValue(y, endAxies, color[2]),
        0,
      );
      cv.ellipse(canvas, center, new cv.Size(axes, axes), 0, 0, 360, fill, -1);
    }
    return copyMatData(canvas);
  });

  const planes: BackgroundPlanes = {
    red: new Uint8Array(size),
    green: new Uint8Array(size),
    blue: new Uint8Array(size),
  };
  for (let i = 0, p = 0; i < size; i += 1, p += 3) {
    planes.red[i] = interleaved[p];
    planes.green[i] = interleaved[p + 1];
    planes.blue[i] = interleaved[p + 2];
  }
  return planes;
}

function blend(foreground: number, background: number, alphaRatio: number): number {
  const value = Math.trunc((foreground - background) * alphaRatio + background);
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

/** 为透明图像合成背景，返回不透明图像 */
export function addBackground(
  image: RgbaImage,
  color: RgbColor,
  mode: BackgroundMode = 'pure_color',
): RgbaImage {
  const { width, height, data } = image;
  const planes = buildPlanes(width, height, color, mode);
  const output = new Uint8Array(data.length);
  const pixelCount = width * height;

  for (let i = 0, p = 0; i < pixelCount; i += 1, p += 4) {
    const alphaRatio = data[p + 3] / 255;
    output[p] = blend(data[p], planes.red[i], alphaRatio);
    output[p + 1] = blend(data[p + 1], planes.green[i], alphaRatio);
    output[p + 2] = blend(data[p + 2], planes.blue[i], alphaRatio);
    output[p + 3] = 255;
  }

  return { width, height, data: output };
}
