/**
 * base64 与 data URL 工具。
 */
import { ValidationError } from '../errors.js';

const DATA_URL_PATTERN = /^data:image\/[a-zA-Z0-9.+-]+;base64,/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

/** 将图像字节编码为 data URL */
export function toDataUrl(buffer: Buffer | Uint8Array, mimeType: string): string {
  const base64 = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength).toString(
    'base64',
  );
  return `data:${mimeType};base64,${base64}`;
}

/**
 * 解析 base64 图像字符串，支持带或不带 `data:image/xxx;base64,` 前缀。
 * 对应上游的 `base64_2_numpy`。
 */
export function decodeBase64Image(value: string): Buffer {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError('base64 图像内容为空');
  }
  let payload = value.trim();
  if (payload.startsWith('data:')) {
    const match = DATA_URL_PATTERN.exec(payload);
    if (match === null) {
      throw new ValidationError('data URL 格式不正确，应形如 data:image/png;base64,...');
    }
    payload = payload.slice(match[0].length);
  }
  payload = payload.replace(/\s+/g, '');
  if (payload.length === 0 || payload.length % 4 !== 0 || !BASE64_PATTERN.test(payload)) {
    throw new ValidationError('base64 图像内容不是合法的 base64 编码');
  }
  const buffer = Buffer.from(payload, 'base64');
  if (buffer.byteLength === 0) {
    throw new ValidationError('base64 图像内容为空');
  }
  return buffer;
}
