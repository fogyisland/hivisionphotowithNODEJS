/**
 * 健康检查接口：用于探活与部署自检（模型是否就绪）。
 */
import { existsSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { getConfig, resolveModelPath } from '../../config.js';
import { DEFAULT_FACE_DETECT_MODEL, FACE_DETECT_MODELS } from '../../face/index.js';
import { isOpenCvReady } from '../../image/opencv.js';
import { MATTING_MODELS } from '../../matting/index.js';
import { modelRegistry } from '../../matting/session.js';

export function registerHealthRoutes(app: FastifyInstance): void {
  app.get('/health', async () => {
    const config = getConfig();
    const matting = Object.fromEntries(
      MATTING_MODELS.map((model) => [model, existsSync(resolveModelPath('matting', model))]),
    );
    const face = Object.fromEntries(
      FACE_DETECT_MODELS.filter((model) => model !== 'face_plusplus').map((model) => [
        model,
        existsSync(resolveModelPath('face', model)),
      ]),
    );

    return {
      status: 'ok',
      opencv: isOpenCvReady(),
      runMode: config.runMode,
      defaultFaceDetectModel: DEFAULT_FACE_DETECT_MODEL,
      loadedModels: modelRegistry.keys(),
      models: { matting, face },
    };
  });
}
