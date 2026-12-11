/**
 * API 服务入口。
 *
 * 端口完全由部署系统通过 `PORT` 环境变量注入：
 * - 未注入或非法时，输出一行说明并以退出码 1 结束；
 * - 监听成功后向 stdout 打印固定格式的 `LISTENING <地址>` 行，供部署系统解析。
 */
import { ConfigError, getConfig, getServerConfig } from '../config.js';
import { initOpenCv } from '../image/opencv.js';
import { logger } from '../logger.js';
import { modelRegistry } from '../matting/session.js';
import { buildApp } from './app.js';

let shuttingDown = false;

async function shutdown(app: Awaited<ReturnType<typeof buildApp>>, signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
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
  const server = getServerConfig();

  const app = await buildApp();

  // 预热 OpenCV，避免首个请求承担初始化耗时
  await initOpenCv();

  const address = await app.listen({ host: server.host, port: server.port });
  logger.info('HivisionIDPhotos API 服务已启动', {
    address,
    host: server.host,
    port: server.port,
    runMode: config.runMode,
    modelsDir: config.modelsDir,
    executionProviders: config.onnx.executionProviders,
  });
  // 固定格式的启动标志行：部署系统据此判断服务已监听
  process.stdout.write(`LISTENING ${address}\n`);

  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM'];
  if (process.platform === 'win32') {
    // Windows 上 Ctrl+Break 与部分服务管理器会发送 SIGBREAK
    signals.push('SIGBREAK');
  }
  for (const signal of signals) {
    process.on(signal, () => {
      void shutdown(app, signal);
    });
  }
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    process.stderr.write(`配置错误：${error.message}\n`);
    process.exit(1);
  }
  logger.error('服务启动失败', { error });
  process.exit(1);
});
