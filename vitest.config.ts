import { defineConfig } from 'vitest/config';

// タイムゾーンはワーカー生成前に固定する必要があるため、config 評価時に設定する
process.env.TZ = 'Asia/Tokyo';

export default defineConfig({
  test: {
    environment: 'jsdom',
    globals: true,
    passWithNoTests: true,
    include: ['src/**/*.test.ts'],
    setupFiles: ['./vitest.setup.ts'],
  },
});
