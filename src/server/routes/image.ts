/**
 * 图像后处理接口：/add_background、/generate_layout_photos、/watermark、/set_kb。
 *
 * 请求参数与返回结构与上游 `deploy_api.py` 保持一致。
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { toDataUrl } from '../../image/base64.js';
import {
  composeBackground,
  composeLayout,
  composeSetKb,
  composeWatermark,
} from '../../services/image-ops.js';
import type { EncodedImage } from '../../services/image-ops.js';
import { readImageRequest } from '../multipart.js';
import {
  addBackgroundSchema,
  layoutSchema,
  parseParams,
  setKbSchema,
  watermarkSchema,
} from '../params.js';

function sendEncoded(reply: FastifyReply, encoded: EncodedImage): FastifyReply {
  return reply.send({
    status: true,
    image_base64: toDataUrl(encoded.buffer, encoded.mimeType),
  });
}

export function registerImageRoutes(app: FastifyInstance): void {
  /** 为透明图添加背景色 */
  app.post('/add_background', async (request, reply) => {
    const { image, params } = await readImageRequest(request, 'require');
    const options = parseParams(addBackgroundSchema, params);

    const encoded = await composeBackground(image, {
      color: options.color,
      render: options.render,
      kb: options.kb,
      dpi: options.dpi,
    });
    return sendEncoded(reply, encoded);
  });

  /** 生成六寸排版照 */
  app.post('/generate_layout_photos', async (request, reply) => {
    const { image, params } = await readImageRequest(request, 'drop');
    const options = parseParams(layoutSchema, params);

    const encoded = await composeLayout(image, {
      height: options.height,
      width: options.width,
      kb: options.kb,
      dpi: options.dpi,
    });
    return sendEncoded(reply, encoded);
  });

  /** 为图像添加水印 */
  app.post('/watermark', async (request, reply) => {
    const { image, params } = await readImageRequest(request, 'drop');
    const options = parseParams(watermarkSchema, params);

    const encoded = await composeWatermark(image, {
      text: options.text,
      size: options.size,
      opacity: options.opacity,
      angle: options.angle,
      color: options.color,
      space: options.space,
      kb: options.kb,
      dpi: options.dpi,
    });
    return sendEncoded(reply, encoded);
  });

  /** 设置图像的 KB 大小（输出 JPEG） */
  app.post('/set_kb', async (request, reply) => {
    const { image, params } = await readImageRequest(request, 'drop');
    const options = parseParams(setKbSchema, params);

    const encoded = await composeSetKb(image, { kb: options.kb, dpi: options.dpi });
    return sendEncoded(reply, encoded);
  });
}
