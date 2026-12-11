/**
 * 美颜处理入口。
 *
 * 对应上游 `hivision/plugin/beauty/handler.py`：
 * 美颜作用在原始图像上（磨皮、美白、亮度、对比度、锐化、饱和度），
 * 处理后的 RGB 与抠图结果的 alpha 通道重新合并。
 *
 * 上游的瘦脸（thin_face）依赖 68 点人脸关键点，没有接入主流程；
 * Node 版用 5 点近似实现了瘦脸，但它需要人脸检测结果，因此在 `IDCreator` 中
 * 位于人脸检测之后单独执行（见 `src/beauty/thin-face.ts`）。
 */
import { AppError } from '../errors.js';
import { cloneRgbaImage, extractAlpha, extractRgb, rgbaFromRgbAlpha } from '../image/rgba.js';
import type { Context } from '../types.js';
import { adjustBrightnessContrastSharpenSaturation } from './base-adjust.js';
import { grindSkin } from './grind-skin.js';
import { makeWhitening } from './whitening.js';

export async function beautyFace(ctx: Context): Promise<void> {
  const origin = ctx.originImage;
  const matting = ctx.mattingImage;
  if (origin === null || matting === null) {
    throw new AppError('INTERNAL_ERROR', '美颜处理前缺少图像');
  }

  const { params } = ctx;
  const needsGrind = params.grindStrength > 0;
  const needsWhitening = params.whiteningStrength > 0;
  const needsAdjust =
    params.brightnessStrength !== 0 ||
    params.contrastStrength !== 0 ||
    params.sharpenStrength !== 0 ||
    params.saturationStrength !== 0;

  if (!needsGrind && !needsWhitening && !needsAdjust) {
    return;
  }

  if (origin.width !== matting.width || origin.height !== matting.height) {
    throw new AppError('INTERNAL_ERROR', '原始图像与抠图结果尺寸不一致，无法进行美颜处理');
  }

  // 顺序与上游 BeautyTools 一致：磨皮 → 美白 → 亮度 / 对比度 / 锐化 / 饱和度
  let middle = cloneRgbaImage(origin);
  if (needsGrind) {
    middle = grindSkin(middle, params.grindStrength);
  }
  if (needsWhitening) {
    middle = await makeWhitening(middle, params.whiteningStrength);
  }
  if (needsAdjust) {
    middle = adjustBrightnessContrastSharpenSaturation(
      middle,
      params.brightnessStrength,
      params.contrastStrength,
      params.sharpenStrength,
      params.saturationStrength,
    );
  }

  ctx.mattingImage = rgbaFromRgbAlpha(
    extractRgb(middle),
    extractAlpha(matting),
    matting.width,
    matting.height,
  );
}
