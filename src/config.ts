/**
 * 运行配置。
 *
 * 启动时从 `.env`（若存在）与环境变量读取，所有配置项都在这里集中解析与校验，
 * 非法值会直接抛错，避免带着错误配置运行到推理阶段才失败。
 *
 * 配置分为两类：
 * - {@link AppConfig}：应用配置（模型目录、推理后端等），库与 CLI 也会使用，不依赖端口；
 * - {@link ServerConfig}：服务配置，端口必须由部署系统通过 `PORT` 环境变量注入，没有默认值。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import type { LogLevel } from './logger.js';

loadDotenv({ quiet: true });

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));

/** 项目根目录：src/ 与 dist/ 都直接位于根目录下一层 */
export const ROOT_DIR = path.resolve(MODULE_DIR, '..');

/** 配置错误：环境变量缺失或非法。服务启动时遇到它会输出一行说明并以退出码 1 结束 */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export type RunMode = 'beast' | 'normal';

/**
 * 输入图像内嵌 ICC 色彩配置的处理方式：
 * - `ignore`：忽略内嵌配置，直接使用像素值（与上游 OpenCV 解码行为一致，默认）
 * - `convert`：按内嵌配置转换到 sRGB（色彩更准确，但与上游结果略有差异）
 */
export type DecodeIccMode = 'ignore' | 'convert';

export interface AppConfig {
  rootDir: string;
  modelsDir: string;
  assetsDir: string;
  /** beast：模型常驻内存；normal：每次推理后释放（与上游 Python 版默认行为一致） */
  runMode: RunMode;
  decodeIcc: DecodeIccMode;
  onnx: {
    executionProviders: string[];
    intraOpNumThreads: number;
  };
  facePlusPlus: {
    apiKey: string;
    apiSecret: string;
    endpoint: string;
  };
  watermarkFont: string;
  logLevel: LogLevel;
}

export interface ServerConfig {
  /** 监听地址，默认 0.0.0.0（所有网卡） */
  host: string;
  /** 监听端口：必须由部署系统通过 PORT 环境变量注入，没有默认值 */
  port: number;
  corsOrigin: string[];
  maxUploadBytes: number;
  maxFieldBytes: number;
}

type Env = Record<string, string | undefined>;

function readString(env: Env, key: string, fallback: string): string {
  const raw = env[key];
  if (raw === undefined) {
    return fallback;
  }
  const value = raw.trim();
  return value === '' ? fallback : value;
}

function readInt(env: Env, key: string, fallback: number, min: number, max: number): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const value = Number(raw.trim());
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(`环境变量 ${key} 必须是 ${min} ~ ${max} 之间的整数，当前值：${raw}`);
  }
  return value;
}

function readEnum<T extends string>(env: Env, key: string, allowed: readonly T[], fallback: T): T {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const value = raw.trim() as T;
  if (!allowed.includes(value)) {
    throw new ConfigError(`环境变量 ${key} 必须是 ${allowed.join(' | ')} 之一，当前值：${raw}`);
  }
  return value;
}

function readList(env: Env, key: string, fallback: string[]): string[] {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const items = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
  if (items.length === 0) {
    throw new ConfigError(`环境变量 ${key} 至少需要包含一个有效值，当前值：${raw}`);
  }
  return items;
}

/**
 * 读取监听端口。
 *
 * 端口完全由部署系统注入：未提供或非法时直接抛错，服务不会退回到任何内置端口。
 */
function readPort(env: Env): number {
  const raw = env.PORT;
  if (raw === undefined || raw.trim() === '') {
    throw new ConfigError(
      '未设置 PORT 环境变量：监听端口必须由部署系统注入（例如 PORT=8080），应用没有默认端口',
    );
  }
  const value = raw.trim();
  if (!/^\d+$/.test(value)) {
    throw new ConfigError(`环境变量 PORT 必须是 1 ~ 65535 之间的十进制整数，当前值：${raw}`);
  }
  const port = Number(value);
  if (port < 1 || port > 65535) {
    throw new ConfigError(`环境变量 PORT 必须是 1 ~ 65535 之间的十进制整数，当前值：${raw}`);
  }
  return port;
}

/** 解析应用配置（不依赖端口，库与 CLI 也可使用） */
export function loadConfig(env: Env = process.env): AppConfig {
  const rootDir = ROOT_DIR;
  return {
    rootDir,
    modelsDir: path.resolve(rootDir, readString(env, 'MODELS_DIR', path.join('models'))),
    assetsDir: path.join(rootDir, 'assets'),
    runMode: readEnum<RunMode>(env, 'RUN_MODE', ['beast', 'normal'], 'normal'),
    decodeIcc: readEnum<DecodeIccMode>(env, 'DECODE_ICC', ['ignore', 'convert'], 'ignore'),
    onnx: {
      executionProviders: readList(env, 'ONNX_EXECUTION_PROVIDERS', ['cpu']),
      intraOpNumThreads: readInt(env, 'ONNX_INTRA_OP_THREADS', 0, 0, 1024),
    },
    facePlusPlus: {
      apiKey: readString(env, 'FACE_PLUS_API_KEY', ''),
      apiSecret: readString(env, 'FACE_PLUS_API_SECRET', ''),
      endpoint: readString(
        env,
        'FACE_PLUS_ENDPOINT',
        'https://api-cn.faceplusplus.com/facepp/v3/detect',
      ),
    },
    watermarkFont: path.resolve(
      rootDir,
      readString(env, 'WATERMARK_FONT', path.join('assets', 'fonts', 'watermark-font.ttf')),
    ),
    logLevel: readEnum<LogLevel>(
      env,
      'LOG_LEVEL',
      ['debug', 'info', 'warn', 'error', 'silent'],
      'info',
    ),
  };
}

/** 解析服务配置；PORT 缺失或非法时抛出 {@link ConfigError} */
export function loadServerConfig(env: Env = process.env): ServerConfig {
  const maxUploadMb = readInt(env, 'MAX_UPLOAD_MB', 20, 1, 1024);
  const maxFieldMb = readInt(env, 'MAX_FIELD_MB', 10, 1, 1024);
  return {
    host: readString(env, 'HOST', '0.0.0.0'),
    port: readPort(env),
    corsOrigin: readList(env, 'CORS_ORIGIN', ['*']),
    maxUploadBytes: maxUploadMb * 1024 * 1024,
    maxFieldBytes: maxFieldMb * 1024 * 1024,
  };
}

let cachedApp: AppConfig | null = null;
let cachedServer: ServerConfig | null = null;

/** 获取应用配置（首次调用时解析并缓存） */
export function getConfig(): AppConfig {
  if (cachedApp === null) {
    cachedApp = loadConfig();
  }
  return cachedApp;
}

/** 获取服务配置（首次调用时解析并缓存；PORT 未注入时抛错） */
export function getServerConfig(): ServerConfig {
  if (cachedServer === null) {
    cachedServer = loadServerConfig();
  }
  return cachedServer;
}

/** 清空配置缓存，仅供测试在修改环境变量后使用 */
export function resetConfigCache(): void {
  cachedApp = null;
  cachedServer = null;
}

export type ModelCategory = 'matting' | 'face';

/** 解析模型权重文件路径：`<modelsDir>/<category>/<name>.onnx` */
export function resolveModelPath(category: ModelCategory, name: string): string {
  return path.join(getConfig().modelsDir, category, `${name}.onnx`);
}
