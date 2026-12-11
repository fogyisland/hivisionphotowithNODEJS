/**
 * 证件照相关的业务编排：供 API 服务与 CLI 共同调用。
 */
import { chooseHandler } from '../core/choose-handler.js';
import { IDCreator } from '../core/id-creator.js';
import { DEFAULT_FACE_DETECT_MODEL } from '../face/index.js';
import type { RgbaImage } from '../image/rgba.js';
import { DEFAULT_MATTING_MODEL } from '../matting/index.js';
import type { IdPhotoParams, IdPhotoResult } from '../types.js';

export interface IdPhotoOptions extends Partial<IdPhotoParams> {
  /** 抠图模型，默认 `modnet_photographic_portrait_matting` */
  mattingModel?: string;
  /** 人脸检测模型，默认 `retinaface-resnet50` */
  faceDetectModel?: string;
}

function createConfiguredCreator(options: IdPhotoOptions): IDCreator {
  const creator = new IDCreator();
  chooseHandler(
    creator,
    options.mattingModel ?? DEFAULT_MATTING_MODEL,
    options.faceDetectModel ?? DEFAULT_FACE_DETECT_MODEL,
  );
  return creator;
}

function extractParams(options: IdPhotoOptions): Partial<IdPhotoParams> {
  const { mattingModel: _matting, faceDetectModel: _face, ...params } = options;
  return params;
}

/**
 * 生成证件照（透明底）。
 *
 * 返回标准照与高清照；需要带底色的成品时再调用 `composeBackground`。
 */
export async function createIdPhoto(
  image: RgbaImage,
  options: IdPhotoOptions = {},
): Promise<IdPhotoResult> {
  return createConfiguredCreator(options).create(image, extractParams(options));
}

/** 仅做证件照裁剪（输入需为已抠图的透明图） */
export async function cropIdPhoto(
  image: RgbaImage,
  options: IdPhotoOptions = {},
): Promise<IdPhotoResult> {
  return createConfiguredCreator(options).create(image, {
    ...extractParams(options),
    cropOnly: true,
  });
}

export interface HumanMattingOptions {
  /** 抠图模型，默认 `hivision_modnet`（与上游 `/human_matting` 接口一致） */
  mattingModel?: string;
}

/** 人像抠图：返回与输入同尺寸的透明底图像 */
export async function humanMatting(
  image: RgbaImage,
  options: HumanMattingOptions = {},
): Promise<RgbaImage> {
  const creator = new IDCreator();
  chooseHandler(creator, options.mattingModel ?? 'hivision_modnet', null);
  const result = await creator.create(image, { changeBgOnly: true });
  return result.hd;
}
