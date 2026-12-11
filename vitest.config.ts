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
  },
});
