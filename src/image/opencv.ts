/**
 * OpenCV.js（WASM）加载器。
 *
 * `@techstark/opencv-js` 在 Node 环境下导出的是一个 Promise（或尚未完成初始化的模块对象），
 * 这里统一封装为「异步初始化一次、之后同步使用」。
 */
import { createRequire } from 'node:module';
import type { CV } from '@techstark/opencv-js';
import { NotInitializedError } from '../errors.js';

const requireModule = createRequire(import.meta.url);

/**
 * 加载 OpenCV.js 模块。
 *
 * 注意：这里刻意使用 `createRequire` 而不是 `import`。
 * 该包的 `module.exports` 是一个 Promise，而 cjs-module-lexer 会把 `then` 识别为具名导出，
 * 于是 `await import()`（以及 vitest、esbuild 等工具的模块转换）会在等待模块命名空间时
 * 调用 `then`，抛出 “Method Promise.prototype.then called on incompatible receiver”。
 * 通过 `require` 可以直接拿到原始导出，行为与上游一致。
 */
function loadModule(): unknown {
  return requireModule('@techstark/opencv-js');
}

let instance: CV | null = null;
let pending: Promise<CV> | null = null;

function isReady(candidate: unknown): candidate is CV {
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    typeof (candidate as { Mat?: unknown }).Mat === 'function'
  );
}

async function load(): Promise<CV> {
  const exported: unknown = loadModule();
  let cv: CV;
  if (exported instanceof Promise) {
    cv = await exported;
  } else if (isReady(exported)) {
    cv = exported;
  } else {
    const module = exported as { onRuntimeInitialized?: () => void };
    await new Promise<void>((resolve) => {
      module.onRuntimeInitialized = () => {
        resolve();
      };
    });
    cv = exported as CV;
  }
  if (!isReady(cv)) {
    throw new NotInitializedError('OpenCV.js 初始化失败：未找到 Mat 构造函数');
  }
  return cv;
}

/** 初始化 OpenCV.js（幂等，重复调用共享同一个 Promise） */
export function initOpenCv(): Promise<CV> {
  if (instance !== null) {
    return Promise.resolve(instance);
  }
  if (pending === null) {
    pending = load().then(
      (cv) => {
        instance = cv;
        pending = null;
        return cv;
      },
      (error: unknown) => {
        pending = null;
        throw error;
      },
    );
  }
  return pending;
}

/** 获取已初始化的 OpenCV 实例；未初始化时抛错 */
export function getOpenCv(): CV {
  if (instance === null) {
    throw new NotInitializedError('OpenCV.js 尚未初始化，请先 await initOpenCv()');
  }
  return instance;
}

export function isOpenCvReady(): boolean {
  return instance !== null;
}
