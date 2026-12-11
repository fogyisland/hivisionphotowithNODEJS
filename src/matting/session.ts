/**
 * ONNX 模型会话管理。
 *
 * - 按模型 key 懒加载并缓存 `InferenceSession`；
 * - 通过引用计数保证并发请求共享同一个会话，且不会在使用中被释放；
 * - `RUN_MODE=beast` 时常驻内存（对应上游「野兽模式」），否则引用归零后立即释放，
 *   与上游 Python 版默认的低内存策略保持一致。
 */
import { existsSync } from 'node:fs';
import * as ort from 'onnxruntime-node';
import { getConfig } from '../config.js';
import { ModelLoadError, ModelNotFoundError } from '../errors.js';
import { logger } from '../logger.js';

interface SessionEntry {
  promise: Promise<ort.InferenceSession>;
  refs: number;
}

function createSessionOptions(): ort.InferenceSession.SessionOptions {
  const { executionProviders, intraOpNumThreads } = getConfig().onnx;
  const options: ort.InferenceSession.SessionOptions = {
    executionProviders,
    graphOptimizationLevel: 'all',
    logSeverityLevel: 3,
  };
  if (intraOpNumThreads > 0) {
    options.intraOpNumThreads = intraOpNumThreads;
  }
  return options;
}

async function createSession(modelPath: string): Promise<ort.InferenceSession> {
  if (!existsSync(modelPath)) {
    throw new ModelNotFoundError(
      `模型权重文件不存在：${modelPath}（请执行 npm run download-models 下载权重）`,
      { modelPath },
    );
  }

  const options = createSessionOptions();
  const startedAt = performance.now();
  try {
    const session = await ort.InferenceSession.create(modelPath, options);
    logger.debug('模型加载完成', {
      modelPath,
      executionProviders: options.executionProviders,
      costMs: Math.round(performance.now() - startedAt),
    });
    return session;
  } catch (error) {
    const providers = options.executionProviders ?? ['cpu'];
    const isCpuOnly = providers.length === 1 && providers[0] === 'cpu';
    if (isCpuOnly) {
      throw new ModelLoadError(`模型加载失败：${modelPath}`, {
        cause: error,
        details: { modelPath },
      });
    }
    logger.warn('使用指定推理后端加载模型失败，回退到 CPU', {
      modelPath,
      executionProviders: providers,
      error,
    });
    try {
      return await ort.InferenceSession.create(modelPath, {
        ...options,
        executionProviders: ['cpu'],
      });
    } catch (fallbackError) {
      throw new ModelLoadError(`模型加载失败（CPU 回退同样失败）：${modelPath}`, {
        cause: fallbackError,
        details: { modelPath },
      });
    }
  }
}

export class OnnxModelRegistry {
  private readonly entries = new Map<string, SessionEntry>();

  private get keepAlive(): boolean {
    return getConfig().runMode === 'beast';
  }

  /** 获取模型会话（引用计数 +1），首次调用时加载模型 */
  async acquire(key: string, modelPath: string): Promise<ort.InferenceSession> {
    let entry = this.entries.get(key);
    if (entry === undefined) {
      const created: SessionEntry = { promise: createSession(modelPath), refs: 0 };
      this.entries.set(key, created);
      created.promise.catch(() => {
        // 加载失败时移除缓存，允许后续请求重试
        if (this.entries.get(key) === created) {
          this.entries.delete(key);
        }
      });
      entry = created;
    }
    entry.refs += 1;
    return entry.promise;
  }

  /** 归还模型会话（引用计数 -1），引用归零且非野兽模式时释放内存 */
  async release(key: string): Promise<void> {
    const entry = this.entries.get(key);
    if (entry === undefined) {
      return;
    }
    entry.refs -= 1;
    if (entry.refs > 0 || this.keepAlive) {
      return;
    }
    this.entries.delete(key);
    try {
      const session = await entry.promise;
      await session.release();
      logger.debug('模型会话已释放', { key });
    } catch (error) {
      logger.debug('释放模型会话失败', { key, error });
    }
  }

  /** 在模型会话上执行推理，结束后自动归还 */
  async withSession<T>(
    key: string,
    modelPath: string,
    fn: (session: ort.InferenceSession) => Promise<T>,
  ): Promise<T> {
    const session = await this.acquire(key, modelPath);
    try {
      return await fn(session);
    } finally {
      await this.release(key);
    }
  }

  /** 释放所有已缓存的会话（进程退出前调用） */
  async releaseAll(): Promise<void> {
    const entries = [...this.entries.values()];
    this.entries.clear();
    await Promise.all(
      entries.map(async (entry) => {
        try {
          const session = await entry.promise;
          await session.release();
        } catch (error) {
          logger.debug('释放模型会话失败', { error });
        }
      }),
    );
  }

  /** 当前已缓存的模型 key */
  keys(): string[] {
    return [...this.entries.keys()];
  }
}

/** 全局模型注册表 */
export const modelRegistry = new OnnxModelRegistry();
