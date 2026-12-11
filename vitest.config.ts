import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 180_000,
    hookTimeout: 180_000,
    // OpenCV.js 的 WASM 实例每个进程一份，串行执行更省内存也更稳定
    pool: 'forks',
    maxWorkers: 1,
    // 服务配置要求端口由外部注入；测试不需要真实监听，给一个合法值即可
    env: {
      PORT: '8080',
    },
  },
});
