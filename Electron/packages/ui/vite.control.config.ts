import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
export default defineConfig({
  plugins: [react()],
  build: { outDir: '../../apps/control-server/public', emptyOutDir: true, rollupOptions: { input: resolve(__dirname, 'control.html') } },
})
