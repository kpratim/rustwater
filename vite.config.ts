import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  build: { target: 'es2023', chunkSizeWarningLimit: 2500 },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 60000 },
} as Parameters<typeof defineConfig>[0])
