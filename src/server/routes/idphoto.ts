/**
 * 证件照相关接口：/idphoto、/human_matting、/idphoto_crop。
 *
 * 请求参数与返回结构与上游 `deploy_api.py` 保持一致。
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { toDataUrl } from '../../image/base64.js';
import { encodePng } from '../../image/codec.js';
import type { RgbaImage } from '../../image/rgba.js';
import type { IdPhotoOptions } from '../../services/idphoto.js';
import { createIdPhoto, cropIdPhoto, humanMatting } from '../../services/idphoto.js';
import type { IdPhotoResult } from '../../types.js';
import { readImageRequest } from '../multipart.js';
import {
  humanMattingSchema,
  idphotoCropSchema,
  idphotoSchema,
  parseParams,
  type IdPhotoCropParamsInput,
  type IdPhotoParamsInput,
} from '../params.js';

interface LayoutRatioParams {
  head_measure_ratio: number;
  head_height_ratio: number;
  top_distance_max: number;
  top_distance_min: number;
}

function toLayoutOptions(options: IdPhotoParamsInput | IdPhotoCropParamsInput): IdPhotoOptions {
  const ratios: LayoutRatioParams = options;
  return {
    size: [options.height, options.width],
    headMeasureRatio: ratios.head_measure_ratio,
    headHeightRatio: ratios.head_height_ratio,
    headTopRange: [ratios.top_distance_max, ratios.top_distance_min],
    faceDetectModel: options.face_detect_model,
  };
}

async function encodePhoto(image: RgbaImage, dpi: number): Promise<string> {
  const buffer = await encodePng(image, dpi, { keepAlpha: true });
  return toDataUrl(buffer, 'image/png');
}

async function sendIdPhotoResult(
  reply: FastifyReply,
  result: IdPhotoResult,
  dpi: number,
  hd: boolean,
): Promise<FastifyReply> {
  const body: Record<string, unknown> = {
    status: true,
    image_base64_standard: await encodePhoto(result.standard, dpi),
  };
  if (hd) {
    body.image_base64_hd = await encodePhoto(result.hd, dpi);
  }
  return reply.send(body);
}

export function registerIdPhotoRoutes(app: FastifyInstance): void {
  /** 生成证件照（透明底）：返回标准照与高清照 */
  app.post('/idphoto', async (request, reply) => {
    const { image, params } = await readImageRequest(request, 'drop');
    const options = parseParams(idphotoSchema, params);

    const result = await createIdPhoto(image, {
      ...toLayoutOptions(options),
      mattingModel: options.human_matting_model,
      faceAlignment: options.face_alignment,
      whiteningStrength: options.whitening_strength,
      grindStrength: options.grind_strength,
      thinFaceStrength: options.thin_strength,
      brightnessStrength: options.brightness_strength,
      contrastStrength: options.contrast_strength,
      sharpenStrength: options.sharpen_strength,
      saturationStrength: options.saturation_strength,
    });

    return sendIdPhotoResult(reply, result, options.dpi, options.hd);
  });

  /** 人像抠图：返回与输入同尺寸的透明底图像 */
  app.post('/human_matting', async (request, reply) => {
    const { image, params } = await readImageRequest(request, 'drop');
    const options = parseParams(humanMattingSchema, params);

    const matting = await humanMatting(image, { mattingModel: options.human_matting_model });
    return reply.send({
      status: true,
      image_base64: await encodePhoto(matting, options.dpi),
    });
  });

  /** 证件照裁剪：输入已抠图的透明图，返回标准照与高清照 */
  app.post('/idphoto_crop', async (request, reply) => {
    const { image, params } = await readImageRequest(request, 'keep');
    const options = parseParams(idphotoCropSchema, params);

    const result = await cropIdPhoto(image, toLayoutOptions(options));
    return sendIdPhotoResult(reply, result, options.dpi, options.hd);
  });
}
