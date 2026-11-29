import { fileURLToPath } from 'node:url'

export default {
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: { include: ['src/**/*.test.ts'], maxWorkers: 2, minWorkers: 1 },
}
