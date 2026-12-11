import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, loadServerConfig } from '../../src/config.js';

describe('服务配置：端口必须由部署系统注入', () => {
  it('未设置 PORT 时应抛出 ConfigError，且提示端口需注入', () => {
    expect(() => loadServerConfig({})).toThrow(ConfigError);
    expect(() => loadServerConfig({})).toThrowError(/PORT/);
    expect(() => loadServerConfig({})).toThrowError(/部署系统/);
  });

  it.each(['', '   ', '0', '65536', '-1', 'abc', '80.5', '8080px', '0x1F90'])(
    '非法端口 %j 应被拒绝',
    (value) => {
      expect(() => loadServerConfig({ PORT: value })).toThrow(ConfigError);
    },
  );

  it('合法端口应被解析为整数', () => {
    expect(loadServerConfig({ PORT: '8080' }).port).toBe(8080);
    expect(loadServerConfig({ PORT: ' 8090 ' }).port).toBe(8090);
    expect(loadServerConfig({ PORT: '1' }).port).toBe(1);
    expect(loadServerConfig({ PORT: '65535' }).port).toBe(65535);
  });

  it('HOST 默认监听所有网卡，可被覆盖', () => {
    expect(loadServerConfig({ PORT: '8080' }).host).toBe('0.0.0.0');
    expect(loadServerConfig({ PORT: '8080', HOST: '127.0.0.1' }).host).toBe('127.0.0.1');
  });

  it('上传与字段大小限制有默认值，并可按 MB 调整', () => {
    const defaults = loadServerConfig({ PORT: '8080' });
    expect(defaults.maxUploadBytes).toBe(20 * 1024 * 1024);
    expect(defaults.maxFieldBytes).toBe(10 * 1024 * 1024);

    const custom = loadServerConfig({ PORT: '8080', MAX_UPLOAD_MB: '5', MAX_FIELD_MB: '2' });
    expect(custom.maxUploadBytes).toBe(5 * 1024 * 1024);
    expect(custom.maxFieldBytes).toBe(2 * 1024 * 1024);
    expect(() => loadServerConfig({ PORT: '8080', MAX_UPLOAD_MB: '0' })).toThrow(ConfigError);
  });
});

describe('应用配置：不依赖端口', () => {
  it('没有 PORT 时也能解析（库与 CLI 不受端口约束）', () => {
    const config = loadConfig({});
    expect(config.runMode).toBe('normal');
    expect(config.decodeIcc).toBe('ignore');
    expect(config.onnx.executionProviders).toEqual(['cpu']);
    expect(config.logLevel).toBe('info');
    expect(config.modelsDir.endsWith('models')).toBe(true);
  });

  it('非法枚举值应抛出 ConfigError', () => {
    expect(() => loadConfig({ RUN_MODE: 'fast' })).toThrowError(/RUN_MODE/);
    expect(() => loadConfig({ DECODE_ICC: 'auto' })).toThrowError(/DECODE_ICC/);
    expect(() => loadConfig({ LOG_LEVEL: 'verbose' })).toThrowError(/LOG_LEVEL/);
    expect(() => loadConfig({ ONNX_EXECUTION_PROVIDERS: ' , ' })).toThrowError(
      /ONNX_EXECUTION_PROVIDERS/,
    );
  });
});
