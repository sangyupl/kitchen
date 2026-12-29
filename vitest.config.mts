import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 20_000 } // some write to a real disk a hundred times, slow on a busy computer
})
