/**
 * 下载模型权重文件到 `models/` 目录。
 *
 * 对应上游 `scripts/download_model.py`。权重来源与上游完全一致：
 * - 抠图模型与 RetinaFace 来自 HivisionIDPhotos 的 GitHub Release
 * - RMBG-1.4 来自 Hugging Face
 * - BiRefNet-v1-lite 来自 BiRefNet 的 GitHub Release
 *
 * 用法：
 *   npm run download-models                      # 下载默认组合（MODNet ×2 + RetinaFace）
 *   npm run download-models -- --models all      # 下载全部
 *   npm run download-models -- --models rmbg-1.4 # 下载指定模型
 *   npm run download-models -- --list            # 查看可下载的模型
 */
import { createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { Command } from 'commander';
import { resolveModelPath, type ModelCategory } from '../src/config.js';

interface ModelInfo {
  name: string;
  category: ModelCategory;
  url: string;
  sizeHint: string;
  description: string;
}

const RELEASE_BASE =
  'https://github.com/Zeyi-Lin/HivisionIDPhotos/releases/download/pretrained-model';

const MODELS: readonly ModelInfo[] = [
  {
    name: 'modnet_photographic_portrait_matting',
    category: 'matting',
    url: `${RELEASE_BASE}/modnet_photographic_portrait_matting.onnx`,
    sizeHint: '24.7MB',
    description: 'MODNet 官方权重（证件照接口默认抠图模型）',
  },
  {
    name: 'hivision_modnet',
    category: 'matting',
    url: `${RELEASE_BASE}/hivision_modnet.onnx`,
    sizeHint: '24.7MB',
    description: '对纯色换底适配性更好的抠图模型（人像抠图接口默认）',
  },
  {
    name: 'retinaface-resnet50',
    category: 'face',
    url: `${RELEASE_BASE}/retinaface-resnet50.onnx`,
    sizeHint: '约 110MB',
    description: 'RetinaFace 人脸检测（默认人脸检测模型）',
  },
  {
    name: 'rmbg-1.4',
    category: 'matting',
    url: 'https://huggingface.co/briaai/RMBG-1.4/resolve/main/onnx/model.onnx?download=true',
    sizeHint: '176.2MB',
    description: 'BRIA AI 开源的抠图模型',
  },
  {
    name: 'birefnet-v1-lite',
    category: 'matting',
    url: 'https://github.com/ZhengPeng7/BiRefNet/releases/download/v1/BiRefNet-general-bb_swin_v1_tiny-epoch_232.onnx',
    sizeHint: '224MB',
    description: 'BiRefNet 轻量版，精度最高、耗时最长',
  },
];

const DEFAULT_MODELS = [
  'modnet_photographic_portrait_matting',
  'hivision_modnet',
  'retinaface-resnet50',
];

const MIN_VALID_BYTES = 1024 * 1024;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 2000;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes}B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)}KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

async function fileSize(filePath: string): Promise<number | null> {
  try {
    const info = await stat(filePath);
    return info.isFile() ? info.size : null;
  } catch {
    return null;
  }
}

async function fetchWithRetry(model: ModelInfo, url: string): Promise<Response> {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, { redirect: 'follow' });
      if (response.ok && response.body !== null) {
        return response;
      }
      // 4xx 属于确定性错误，重试没有意义
      if (response.status >= 400 && response.status < 500) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }
      lastError = new Error(`HTTP ${response.status} ${response.statusText}`);
    } catch (error) {
      lastError = error;
      if (error instanceof Error && /^HTTP 4\d\d/.test(error.message)) {
        break;
      }
    }
    if (attempt < MAX_ATTEMPTS) {
      console.warn(`       第 ${attempt} 次尝试失败，${RETRY_DELAY_MS / 1000} 秒后重试…`);
      await delay(RETRY_DELAY_MS * attempt);
    }
  }
  const reason = lastError instanceof Error ? lastError.message : String(lastError);
  console.error(`[失败] ${model.name}：${reason}`);
  throw lastError instanceof Error ? lastError : new Error(reason);
}

async function download(model: ModelInfo, force: boolean): Promise<boolean> {
  const target = resolveModelPath(model.category, model.name);
  const existing = await fileSize(target);
  if (existing !== null && existing > 0 && !force) {
    console.log(`[跳过] ${model.name} 已存在（${formatBytes(existing)}）：${target}`);
    return true;
  }

  await mkdir(path.dirname(target), { recursive: true });
  const tempPath = `${target}.part`;
  console.log(`[下载] ${model.name}（${model.sizeHint}）\n       ${model.url}`);

  try {
    const response = await fetchWithRetry(model, model.url);

    const total = Number(response.headers.get('content-length') ?? '0');
    let downloaded = 0;
    let lastReported = -1;
    const body = Readable.fromWeb(response.body as WebReadableStream);
    body.on('data', (chunk: Buffer) => {
      downloaded += chunk.length;
      if (total > 0) {
        const percent = Math.floor((downloaded / total) * 100);
        if (percent >= lastReported + 10) {
          lastReported = percent;
          console.log(`       ${percent}%（${formatBytes(downloaded)} / ${formatBytes(total)}）`);
        }
      }
    });

    await pipeline(body, createWriteStream(tempPath));

    const size = await fileSize(tempPath);
    if (size === null || size < MIN_VALID_BYTES) {
      console.error(`[失败] ${model.name}：下载的文件过小（${size ?? 0} 字节），可能是错误页面`);
      await unlink(tempPath).catch(() => undefined);
      return false;
    }

    await rename(tempPath, target);
    console.log(`[完成] ${model.name} → ${target}（${formatBytes(size)}）`);
    return true;
  } catch (error) {
    if (!(error instanceof Error && /^HTTP 4\d\d/.test(error.message))) {
      console.error(
        `[失败] ${model.name}：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    await unlink(tempPath).catch(() => undefined);
    return false;
  }
}

function printModelList(): void {
  console.log('可下载的模型：');
  for (const model of MODELS) {
    const isDefault = DEFAULT_MODELS.includes(model.name);
    console.log(
      `  - ${model.name}${isDefault ? '（默认）' : ''}\n      ${model.description}，${model.sizeHint}\n      ${model.url}`,
    );
  }
}

async function main(): Promise<void> {
  const program = new Command();
  program
    .name('download-models')
    .description('下载 HivisionIDPhotos 的模型权重文件')
    .option('--models <names...>', '要下载的模型名，all 表示全部；不传则下载默认组合')
    .option('--list', '列出可下载的模型')
    .option('--force', '已存在时也重新下载')
    .parse(process.argv);

  const options = program.opts<{ models?: string[]; list?: boolean; force?: boolean }>();

  if (options.list === true) {
    printModelList();
    return;
  }

  const requested = options.models ?? DEFAULT_MODELS;
  const selected = requested.includes('all')
    ? [...MODELS]
    : requested.map((name) => {
        const model = MODELS.find((item) => item.name === name);
        if (model === undefined) {
          throw new Error(`未知的模型名：${name}（使用 --list 查看可下载的模型）`);
        }
        return model;
      });

  let failed = 0;
  for (const model of selected) {
    const ok = await download(model, options.force === true);
    if (!ok) {
      failed += 1;
    }
  }

  if (failed > 0) {
    console.error(`\n有 ${failed} 个模型下载失败。`);
    process.exitCode = 1;
    return;
  }
  console.log('\n全部模型已就绪。');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
