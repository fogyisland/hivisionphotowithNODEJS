/**
 * Web 界面：把项目根目录下的 `public/` 作为静态资源提供。
 *
 * 静态资源只注册 GET 路由，API 的 POST 接口与 /health 不受影响；
 * 找不到文件时交由全局 notFound 处理器返回 JSON 404。
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { ROOT_DIR } from '../../config.js';
import { logger } from '../../logger.js';

export async function registerUi(app: FastifyInstance): Promise<void> {
  const root = path.join(ROOT_DIR, 'public');
  if (!existsSync(root)) {
    logger.warn('未找到 public 目录，Web 界面不可用', { root });
    return;
  }

  await app.register(fastifyStatic, {
    root,
    prefix: '/',
    index: ['index.html'],
    maxAge: '5m',
    setHeaders(reply, filePath) {
      // HTML 不做本地缓存（每次向服务端校验），避免界面更新后浏览器仍显示旧页面；
      // 脚本与样式继续按 maxAge 缓存，校验时返回 304。
      if (filePath.endsWith('.html')) {
        reply.header('Cache-Control', 'no-cache');
      }
    },
  });

  logger.debug('Web 界面已启用', { root });
}
