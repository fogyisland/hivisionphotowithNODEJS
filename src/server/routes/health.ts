/**
 * 健康检查接口。
 *
 * - `GET /health`：详情，包含各模型是否存在、已加载的模型，供人工排查；
 * - `GET /health/live`：存活探针，进程活着就返回 200；
 * - `GET /health/ready`：就绪探针，OpenCV 已初始化且默认抠图 / 人脸检测模型存在时返回 200，
 *   否则返回 503 并列出缺失项，部署系统据此决定是否接入流量。
 */
import { existsSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { getConfig, resolveModelPath } from '../../config.js';
import { DEFAULT_FACE_DETECT_MODEL, FACE_DETECT_MODELS } from '../../face/index.js';
import { isOpenCvReady } from '../../image/opencv.js';
import { DEFAULT_MATTING_MODEL, MATTING_MODELS } from '../../matting/index.js';
import { modelRegistry } from '../../matting/session.js';

const OFFLINE_FACE_MODELS = FACE_DETECT_MODELS.filter((model) => model !== 'face_plusplus');

interface ModelStatus {
  matting: Record<string, boolean>;
  face: Record<string, boolean>;
}

function collectModelStatus(): ModelStatus {
  return {
    matting: Object.fromEntries(
      MATTING_MODELS.map((model) => [model, existsSync(resolveModelPath('matting', model))]),
    ),
    face: Object.fromEntries(
      OFFLINE_FACE_MODELS.map((model) => [model, existsSync(resolveModelPath('face', model))]),
    ),
  };
}

/** 主流程（证件照制作）所必需的模型 */
function collectMissingModels(models: ModelStatus): string[] {
  const missing: string[] = [];
  if (!models.matting[DEFAULT_MATTING_MODEL]) {
    missing.push(DEFAULT_MATTING_MODEL);
  }
  if (!models.face[DEFAULT_FACE_DETECT_MODEL]) {
    missing.push(DEFAULT_FACE_DETECT_MODEL);
  }
  return missing;
}

export function registerHealthRoutes(app: FastifyInstance): void {
  app.get('/health', async () => {
    const config = getConfig();
    const models = collectModelStatus();
    const missingModels = collectMissingModels(models);

    return {
      status: 'ok',
      ready: isOpenCvReady() && missingModels.length === 0,
      opencv: isOpenCvReady(),
      runMode: config.runMode,
      defaultFaceDetectModel: DEFAULT_FACE_DETECT_MODEL,
      loadedModels: modelRegistry.keys(),
      missingModels,
      models,
    };
  });

  app.get('/health/live', async () => ({
    status: 'ok',
    uptimeSeconds: Math.round(process.uptime()),
  }));

  app.get('/health/ready', async (_request, reply) => {
    const models = collectModelStatus();
    const missingModels = collectMissingModels(models);
    const opencv = isOpenCvReady();
    const ready = opencv && missingModels.length === 0;

    return reply.status(ready ? 200 : 503).send({
      status: ready ? 'ready' : 'not_ready',
      checks: { opencv, missingModels, models },
    });
  });
}
