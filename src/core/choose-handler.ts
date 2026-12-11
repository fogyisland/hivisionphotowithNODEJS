/**
 * 为创建器选择抠图与人脸检测模型。
 *
 * 对应上游 `hivision/creator/choose_handler.py`。
 * 与上游「未知模型名回退到默认模型」不同，Node 版对未知模型直接报错，
 * 避免调用方误以为使用了某个模型。
 */
import { UnsupportedModelError } from '../errors.js';
import { DEFAULT_FACE_DETECT_MODEL, detectFace, resolveFaceDetectModel } from '../face/index.js';
import {
  DEFAULT_MATTING_MODEL,
  MATTING_MODELS,
  UNSUPPORTED_MATTING_MODELS,
  extractHuman,
  isMattingModel,
  type MattingModel,
} from '../matting/index.js';
import type { IDCreator } from './id-creator.js';

export function resolveMattingModel(value?: string | null): MattingModel {
  if (value === undefined || value === null || value === '') {
    return DEFAULT_MATTING_MODEL;
  }
  if (isMattingModel(value)) {
    return value;
  }
  if (UNSUPPORTED_MATTING_MODELS.includes(value)) {
    throw new UnsupportedModelError(
      `抠图模型 ${value} 依赖 MNN 推理引擎，Node 版不支持，请改用 hivision_modnet`,
      { supported: MATTING_MODELS },
    );
  }
  throw new UnsupportedModelError(`不支持的抠图模型：${value}`, { supported: MATTING_MODELS });
}

/**
 * 把模型选择应用到创建器上。
 *
 * @param mattingModel 抠图模型名，缺省为 `modnet_photographic_portrait_matting`
 * @param faceDetectModel 人脸检测模型名，缺省为 `retinaface-resnet50`
 */
export function chooseHandler(
  creator: IDCreator,
  mattingModel?: string | null,
  faceDetectModel?: string | null,
): void {
  const matting = resolveMattingModel(mattingModel);
  const detection = resolveFaceDetectModel(faceDetectModel ?? DEFAULT_FACE_DETECT_MODEL);

  creator.mattingHandler = (ctx) => extractHuman(ctx, matting);
  creator.detectionHandler = (ctx) => detectFace(ctx, detection);
}
