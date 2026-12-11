/**
 * 请求体解析：multipart 表单 + 查询参数。
 */
import type { FastifyRequest } from 'fastify';
import { ValidationError } from '../errors.js';
import { decodeBase64Image } from '../image/base64.js';
import { decodeImage, type AlphaMode } from '../image/codec.js';
import type { RgbaImage } from '../image/rgba.js';

export interface RequestInput {
  /** `input_image` 文件字段的字节 */
  file: Buffer | null;
  /** 表单字段 */
  fields: Record<string, string>;
  /** 查询参数 */
  query: Record<string, unknown>;
}

/** 读取 multipart 请求中的文件与字段 */
export async function readRequestInput(request: FastifyRequest): Promise<RequestInput> {
  if (!request.isMultipart()) {
    throw new ValidationError('请求必须使用 multipart/form-data 格式提交');
  }

  const fields: Record<string, string> = {};
  let file: Buffer | null = null;

  for await (const part of request.parts()) {
    if (part.type === 'file') {
      // 即使是不需要的文件字段，也必须消费掉数据流，否则请求会挂起
      const buffer = await part.toBuffer();
      if (part.fieldname === 'input_image' && file === null) {
        file = buffer;
      }
    } else if (typeof part.value === 'string') {
      fields[part.fieldname] = part.value;
    }
  }

  const rawQuery: unknown = request.query;
  const query =
    typeof rawQuery === 'object' && rawQuery !== null ? (rawQuery as Record<string, unknown>) : {};

  return { file, fields, query };
}

function readBase64Field(input: RequestInput): string | undefined {
  const fromField = input.fields.input_image_base64;
  if (fromField !== undefined) {
    return fromField;
  }
  const fromQuery = input.query.input_image_base64;
  return typeof fromQuery === 'string' ? fromQuery : undefined;
}

/**
 * 取出输入图像字节。
 *
 * 与上游一致：`input_image_base64` 优先于 `input_image` 文件。
 */
export function resolveImageBuffer(input: RequestInput): Buffer {
  const base64 = readBase64Field(input);
  if (base64 !== undefined && base64.trim() !== '') {
    return decodeBase64Image(base64);
  }
  if (input.file !== null) {
    return input.file;
  }
  throw new ValidationError('缺少输入图像：请通过 input_image 上传文件，或提供 input_image_base64');
}

export interface ImageRequest {
  image: RgbaImage;
  /** 查询参数与表单字段合并后的原始参数（表单优先） */
  params: Record<string, unknown>;
}

/** 读取并解码请求中的输入图像，同时返回待校验的参数 */
export async function readImageRequest(
  request: FastifyRequest,
  alphaMode: AlphaMode,
): Promise<ImageRequest> {
  const input = await readRequestInput(request);
  const buffer = resolveImageBuffer(input);
  const image = await decodeImage(buffer, alphaMode);
  return { image, params: { ...input.query, ...input.fields } };
}
