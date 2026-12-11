/**
 * 人脸检测模型注册与调度。
 *
 * 对应上游 `hivision/creator/face_detector.py` 与 `choose_handler.py`。
 *
 * 与上游的差异：MTCNN 依赖 Python 的 `mtcnn-runtime`，Node 生态没有等价实现，
 * 因此 Node 版以 RetinaFace 为默认模型；为兼容既有客户端，传入 `mtcnn` 时会
 * 自动回退到 RetinaFace 并打印告警。
 */
import { resolveModelPath } from '../config.js';
import { AppError, FaceError, UnsupportedModelError } from '../errors.js';
import { logger } from '../logger.js';
import { modelRegistry } from '../matting/session.js';
import type { Context } from '../types.js';
import { detectFaceFacePlusPlus } from './face-plusplus.js';
import { detectFaces } from './retinaface/detector.js';

export const FACE_DETECT_MODELS = ['retinaface-resnet50', 'face_plusplus'] as const;

export type FaceDetectModel = (typeof FACE_DETECT_MODELS)[number];

export const DEFAULT_FACE_DETECT_MODEL: FaceDetectModel = 'retinaface-resnet50';

/** 兼容别名：上游可用的模型名 → Node 版实际使用的模型 */
export const FACE_DETECT_MODEL_ALIASES: Readonly<Record<string, FaceDetectModel>> = {
  mtcnn: 'retinaface-resnet50',
  'face++': 'face_plusplus',
  'face++ (联网Online API)': 'face_plusplus',
};

/** API 层可接受的全部模型名（真实模型 + 兼容别名） */
export const FACE_DETECT_MODEL_INPUTS: readonly string[] = [
  ...FACE_DETECT_MODELS,
  ...Object.keys(FACE_DETECT_MODEL_ALIASES),
];

export function isFaceDetectModel(value: string): value is FaceDetectModel {
  return (FACE_DETECT_MODELS as readonly string[]).includes(value);
}

export function resolveFaceDetectModel(value: string): FaceDetectModel {
  if (isFaceDetectModel(value)) {
    return value;
  }
  const alias = FACE_DETECT_MODEL_ALIASES[value];
  if (alias !== undefined) {
    logger.warn(`人脸检测模型 ${value} 在 Node 版中不可用，已自动回退到 ${alias}`, {
      requested: value,
      resolved: alias,
    });
    return alias;
  }
  throw new UnsupportedModelError(`不支持的人脸检测模型：${value}`, {
    supported: FACE_DETECT_MODELS,
    aliases: Object.keys(FACE_DETECT_MODEL_ALIASES),
  });
}

/**
 * 检测 `ctx.originImage` 中的人脸，并写入 `ctx.face`。
 *
 * @throws FaceError 人脸数量不等于 1
 */
export async function detectFace(ctx: Context, model: FaceDetectModel): Promise<void> {
  const origin = ctx.originImage;
  if (origin === null) {
    throw new AppError('INTERNAL_ERROR', '人脸检测前缺少原始图像');
  }

  const startedAt = performance.now();

  if (model === 'face_plusplus') {
    const result = await detectFaceFacePlusPlus(origin);
    ctx.face.rectangle = result.rectangle;
    ctx.face.rollAngle = result.rollAngle;
    logger.debug('人脸检测完成', { model, costMs: Math.round(performance.now() - startedAt) });
    return;
  }

  const detections = await modelRegistry.withSession(
    `face:${model}`,
    resolveModelPath('face', model),
    (session) => detectFaces(origin, session),
  );

  if (detections.length !== 1) {
    throw new FaceError(`Expected 1 face, but got ${detections.length}`, detections.length);
  }

  const detection = detections[0];
  ctx.face.rectangle = {
    x: detection.box[0],
    y: detection.box[1],
    width: detection.box[2] - detection.box[0] + 1,
    height: detection.box[3] - detection.box[1] + 1,
  };

  // 以双眼连线计算人脸偏转角
  const leftEyeX = detection.landmarks[0];
  const leftEyeY = detection.landmarks[1];
  const rightEyeX = detection.landmarks[2];
  const rightEyeY = detection.landmarks[3];
  ctx.face.rollAngle = (Math.atan2(rightEyeY - leftEyeY, rightEyeX - leftEyeX) * 180) / Math.PI;
  ctx.face.landmarks = detection.landmarks;

  logger.debug('人脸检测完成', {
    model,
    score: detection.score,
    rollAngle: ctx.face.rollAngle,
    costMs: Math.round(performance.now() - startedAt),
  });
}
