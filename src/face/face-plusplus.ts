/**
 * Face++ 在线人脸检测。
 *
 * 对应上游 `detect_face_face_plusplus`：把原图压缩到 2MB 以内后调用
 * `facepp/v3/detect` 接口，使用返回的人脸框与 headpose.roll_angle。
 */
import { getConfig } from '../config.js';
import { ExternalApiError, FaceError } from '../errors.js';
import { resizeImageToKbDataUrl } from '../image/kb.js';
import type { RgbaImage } from '../image/rgba.js';
import { logger } from '../logger.js';

const MAX_UPLOAD_KB = 2000;
const REQUEST_TIMEOUT_MS = 30_000;

interface FacePlusPlusFace {
  face_rectangle: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  attributes: {
    headpose: {
      pitch_angle: number;
      roll_angle: number;
      yaw_angle: number;
    };
  };
}

interface FacePlusPlusResponse {
  face_num?: number;
  faces?: FacePlusPlusFace[];
  error_message?: string;
}

export interface FacePlusPlusResult {
  rectangle: { x: number; y: number; width: number; height: number };
  rollAngle: number;
}

export async function detectFaceFacePlusPlus(image: RgbaImage): Promise<FacePlusPlusResult> {
  const { apiKey, apiSecret, endpoint } = getConfig().facePlusPlus;
  if (apiKey === '' || apiSecret === '') {
    throw new ExternalApiError(
      '使用 face_plusplus 人脸检测模型前，需要配置 FACE_PLUS_API_KEY 与 FACE_PLUS_API_SECRET',
    );
  }

  // Face++ 限制图片不超过 2MB
  const imageBase64 = await resizeImageToKbDataUrl(image, MAX_UPLOAD_KB);

  const form = new FormData();
  form.append('api_key', apiKey);
  form.append('api_secret', apiSecret);
  form.append('image_base64', imageBase64);
  form.append('return_landmark', '1');
  form.append('return_attributes', 'headpose');

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new ExternalApiError('请求 Face++ 接口失败', undefined, { cause: error });
  }

  let payload: FacePlusPlusResponse;
  try {
    payload = (await response.json()) as FacePlusPlusResponse;
  } catch (error) {
    throw new ExternalApiError(
      `Face++ 返回了非 JSON 响应（HTTP ${response.status}）`,
      response.status,
      {
        cause: error,
      },
    );
  }

  if (response.status !== 200) {
    const reason = payload.error_message ?? '未知错误';
    logger.warn('Face++ 接口返回错误', { status: response.status, reason });
    throw new ExternalApiError(
      `Face++ 接口错误（HTTP ${response.status}）：${reason}`,
      response.status,
    );
  }

  const faceNum = payload.face_num ?? 0;
  if (faceNum !== 1 || payload.faces === undefined || payload.faces.length === 0) {
    throw new FaceError(`Expected 1 face, but got ${faceNum}`, faceNum);
  }

  const face = payload.faces[0];
  return {
    rectangle: {
      x: face.face_rectangle.left,
      y: face.face_rectangle.top,
      width: face.face_rectangle.width,
      height: face.face_rectangle.height,
    },
    // 与上游保持一致：Face++ 的 roll_angle 减半使用
    rollAngle: face.attributes.headpose.roll_angle / 2,
  };
}
