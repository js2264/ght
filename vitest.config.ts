import { defineConfig } from 'vitest/config'
import { defines } from './vite.config'

/**
 * The suites run in Node by default; a suite that builds DOM says so with
 * `// @vitest-environment jsdom` at its top. The build-time constants are the
 * web build's, so a test sees what the site sees.
 */
export default defineConfig({
  define: defines('web'),
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
})
