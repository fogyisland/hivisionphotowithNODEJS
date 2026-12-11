/**
 * API 服务入口。
 */
import { getConfig } from '../config.js';
import { initOpenCv } from '../image/opencv.js';
import { logger } from '../logger.js';
import { modelRegistry } from '../matting/session.js';
import { buildApp } from './app.js';

async function shutdown(app: Awaited<ReturnType<typeof buildApp>>, signal: string): Promise<void> {
  logger.info('收到退出信号，正在关闭服务', { signal });
  try {
    await app.close();
    await modelRegistry.releaseAll();
    process.exit(0);
  } catch (error) {
    logger.error('关闭服务失败', { error });
    process.exit(1);
  }
}

async function main(): Promise<void> {
  const config = getConfig();
  const app = await buildApp();

  // 预热 OpenCV，避免首个请求承担初始化耗时
  await initOpenCv();

  const address = await app.listen({ host: config.server.host, port: config.server.port });
  logger.info('HivisionIDPhotos API 服务已启动', {
    address,
    runMode: config.runMode,
    modelsDir: config.modelsDir,
    executionProviders: config.onnx.executionProviders,
  });

  process.on('SIGINT', () => {
    void shutdown(app, 'SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown(app, 'SIGTERM');
  });
}

main().catch((error: unknown) => {
  logger.error('服务启动失败', { error });
  process.exit(1);
});
