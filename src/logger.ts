/**
 * 极简结构化日志。
 *
 * 不引入第三方日志库：输出为「时间 [级别] 消息 {JSON 上下文}」，
 * 级别通过 LOG_LEVEL 环境变量或 {@link setLogLevel} 控制。
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

let currentLevel: LogLevel = 'info';

export function setLogLevel(level: LogLevel): void {
  currentLevel = level;
}

export function getLogLevel(): LogLevel {
  return currentLevel;
}

function safeStringify(meta: Record<string, unknown>): string {
  try {
    return JSON.stringify(meta, (_key, value: unknown) => {
      if (value instanceof Error) {
        return { name: value.name, message: value.message, stack: value.stack };
      }
      if (typeof value === 'bigint') {
        return value.toString();
      }
      return value;
    });
  } catch (error) {
    return `{"_unserializable":${JSON.stringify(String(error))}}`;
  }
}

function write(
  level: Exclude<LogLevel, 'silent'>,
  message: string,
  meta?: Record<string, unknown>,
): void {
  if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[currentLevel]) {
    return;
  }
  const suffix =
    meta !== undefined && Object.keys(meta).length > 0 ? ` ${safeStringify(meta)}` : '';
  const line = `${new Date().toISOString()} [${level.toUpperCase()}] ${message}${suffix}\n`;
  const stream = level === 'error' || level === 'warn' ? process.stderr : process.stdout;
  stream.write(line);
}

export const logger = {
  debug(message: string, meta?: Record<string, unknown>): void {
    write('debug', message, meta);
  },
  info(message: string, meta?: Record<string, unknown>): void {
    write('info', message, meta);
  },
  warn(message: string, meta?: Record<string, unknown>): void {
    write('warn', message, meta);
  },
  error(message: string, meta?: Record<string, unknown>): void {
    write('error', message, meta);
  },
};
