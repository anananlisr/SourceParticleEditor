import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { sourceAssetPlugin } from './server/sourceAssetPlugin'

export default defineConfig({
  plugins: [react(), sourceAssetPlugin()],
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
  test: { include: ['tests/**/*.test.ts'] },
})
