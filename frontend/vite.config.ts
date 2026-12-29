import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const backend = { target: 'http://127.0.0.1:8000', changeOrigin: true }
const proxy = { '/api': backend, '/downloads/': backend }
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true, proxy },
  preview: { proxy },
  build: {
    rollupOptions: {
      output: {
        // Keep shared runtime helpers out of chart chunks so the welcome page can skip zrender.
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (id.includes('/node_modules/katex/')) return 'katex'
          if (id.includes('/node_modules/zrender/')) return 'zrender'
          if (id.includes('/node_modules/echarts/')) return 'echarts'
        },
      },
    },
  },
})
