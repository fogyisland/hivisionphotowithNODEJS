/**
 * 人像抠图模型注册与调度。
 *
 * 对应上游 `hivision/creator/human_matting.py` 与 `choose_handler.py`。
 */
import { resolveModelPath } from '../config.js';
import { AppError, UnsupportedModelError } from '../errors.js';
import { cloneRgbaImage, type RgbaImage } from '../image/rgba.js';
import { logger } from '../logger.js';
import type { Context } from '../types.js';
import { runBirefnetMatting } from './birefnet.js';
import { hollowOutFix } from './hollow-out-fix.js';
import { runModnetMatting } from './modnet.js';
import { runRmbgMatting } from './rmbg.js';
import { modelRegistry } from './session.js';

export const MATTING_MODELS = [
  'hivision_modnet',
  'modnet_photographic_portrait_matting',
  'rmbg-1.4',
  'birefnet-v1-lite',
] as const;

export type MattingModel = (typeof MATTING_MODELS)[number];

export const DEFAULT_MATTING_MODEL: MattingModel = 'modnet_photographic_portrait_matting';

/** 上游支持但 Node 版无法运行的模型（依赖 MNN 推理引擎） */
export const UNSUPPORTED_MATTING_MODELS: readonly string[] = ['mnn_hivision_modnet'];

export function isMattingModel(value: string): value is MattingModel {
  return (MATTING_MODELS as readonly string[]).includes(value);
}

async function runMatting(image: RgbaImage, model: MattingModel): Promise<RgbaImage> {
  const modelPath = resolveModelPath('matting', model);
  return modelRegistry.withSession(`matting:${model}`, modelPath, async (session) => {
    switch (model) {
      case 'hivision_modnet':
        // hivision_modnet 需要额外做孔洞修补
        return hollowOutFix(await runModnetMatting(image, session));
      case 'modnet_photographic_portrait_matting':
        return runModnetMatting(image, session);
      case 'rmbg-1.4':
        return runRmbgMatting(image, session);
      case 'birefnet-v1-lite':
        return runBirefnetMatting(image, session);
      default:
        throw new UnsupportedModelError(`不支持的抠图模型：${String(model)}`, {
          supported: MATTING_MODELS,
        });
    }
  });
}

/**
 * 对 `ctx.processingImage` 执行人像抠图，并写入 `ctx.processingImage` 与 `ctx.mattingImage`。
 */
export async function extractHuman(ctx: Context, model: MattingModel): Promise<void> {
  const source = ctx.processingImage;
  if (source === null) {
    throw new AppError('INTERNAL_ERROR', '抠图前缺少待处理图像');
  }
  const startedAt = performance.now();
  const matting = await runMatting(source, model);
  ctx.processingImage = matting;
  ctx.mattingImage = cloneRgbaImage(matting);
  logger.debug('人像抠图完成', {
    model,
    width: matting.width,
    height: matting.height,
    costMs: Math.round(performance.now() - startedAt),
  });
}
