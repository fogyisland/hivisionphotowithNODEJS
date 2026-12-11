import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetConfigCache, resolveModelPath, ROOT_DIR } from '../../src/config.js';
import { buildApp } from '../../src/server/app.js';

interface ReadyResponse {
  status: 'ready' | 'not_ready';
  checks: {
    opencv: boolean;
    missingModels: string[];
    models: { matting: Record<string, boolean>; face: Record<string, boolean> };
  };
}

const hasDefaultModels =
  existsSync(resolveModelPath('matting', 'modnet_photographic_portrait_matting')) &&
  existsSync(resolveModelPath('face', 'retinaface-resnet50'));

describe('健康检查探针', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ accessLog: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health/live 应返回 200', async () => {
    const response = await app.inject({ method: 'GET', url: '/health/live' });
    expect(response.statusCode).toBe(200);
    const body = response.json<{ status: string; uptimeSeconds: number }>();
    expect(body.status).toBe('ok');
    expect(body.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  it('GET /health/ready 的状态码应与模型是否就绪一致', async () => {
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    const body = response.json<ReadyResponse>();

    // buildApp 返回时 OpenCV 已初始化
    expect(body.checks.opencv).toBe(true);

    if (hasDefaultModels) {
      expect(response.statusCode).toBe(200);
      expect(body.status).toBe('ready');
      expect(body.checks.missingModels).toEqual([]);
    } else {
      expect(response.statusCode).toBe(503);
      expect(body.status).toBe('not_ready');
    }
  });

  it('GET /health 应返回详情，并包含就绪状态', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    const body = response.json<{ status: string; ready: boolean; missingModels: string[] }>();
    expect(body.status).toBe('ok');
    expect(body.ready).toBe(hasDefaultModels);
    expect(Array.isArray(body.missingModels)).toBe(true);
  });
});

describe('模型缺失时的就绪探针', () => {
  let app: FastifyInstance;
  let emptyModelsDir: string;
  const originalModelsDir = process.env.MODELS_DIR;

  beforeAll(async () => {
    const tmpRoot = path.join(ROOT_DIR, 'tmp');
    await mkdir(tmpRoot, { recursive: true });
    emptyModelsDir = await mkdtemp(path.join(tmpRoot, 'probe-'));
    process.env.MODELS_DIR = emptyModelsDir;
    resetConfigCache();
    app = await buildApp({ accessLog: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    if (originalModelsDir === undefined) {
      delete process.env.MODELS_DIR;
    } else {
      process.env.MODELS_DIR = originalModelsDir;
    }
    resetConfigCache();
    await rm(emptyModelsDir, { recursive: true, force: true });
    // 目录为空时顺手清理掉 tmp 本身
    await rm(path.join(ROOT_DIR, 'tmp'), { recursive: false }).catch(() => undefined);
  });

  it('应返回 503 并列出缺失的模型', async () => {
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(503);

    const body = response.json<ReadyResponse>();
    expect(body.status).toBe('not_ready');
    expect(body.checks.opencv).toBe(true);
    expect(body.checks.missingModels).toContain('modnet_photographic_portrait_matting');
    expect(body.checks.missingModels).toContain('retinaface-resnet50');
  });

  it('存活探针不受模型缺失影响', async () => {
    const response = await app.inject({ method: 'GET', url: '/health/live' });
    expect(response.statusCode).toBe(200);
  });
});
