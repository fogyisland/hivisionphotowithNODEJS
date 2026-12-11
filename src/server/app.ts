/**
 * Fastify 应用装配。
 */
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { getConfig } from '../config.js';
import { logger, setLogLevel } from '../logger.js';
import { registerErrorHandler } from './error-handler.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerIdPhotoRoutes } from './routes/idphoto.js';
import { registerImageRoutes } from './routes/image.js';
import { registerUi } from './routes/ui.js';

export interface BuildAppOptions {
  /** 是否记录访问日志，默认 true */
  accessLog?: boolean;
}

/** 构建 Fastify 应用实例（不负责监听端口） */
export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config = getConfig();
  setLogLevel(config.logLevel);

  const app = Fastify({
    bodyLimit: config.server.maxFieldBytes,
    trustProxy: true,
  });

  await app.register(cors, {
    origin: config.server.corsOrigin,
    methods: ['GET', 'POST', 'OPTIONS'],
    // 允许任意来源时不能同时开启 credentials（浏览器会拒绝通配符 + 凭据的组合）
    credentials: !config.server.corsOrigin.includes('*'),
  });

  await app.register(multipart, {
    limits: {
      fileSize: config.server.maxUploadBytes,
      fieldSize: config.server.maxFieldBytes,
      files: 1,
      fields: 64,
    },
  });

  if (options.accessLog ?? true) {
    const startedAt = new WeakMap<FastifyRequest, number>();
    app.addHook('onRequest', async (request) => {
      startedAt.set(request, performance.now());
    });
    app.addHook('onResponse', async (request, reply) => {
      const start = startedAt.get(request);
      logger.info(`${request.method} ${request.url} ${reply.statusCode}`, {
        costMs: start === undefined ? undefined : Math.round(performance.now() - start),
      });
    });
  }

  registerErrorHandler(app);
  registerHealthRoutes(app);
  registerIdPhotoRoutes(app);
  registerImageRoutes(app);
  await registerUi(app);

  return app;
}
