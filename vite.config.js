import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'

export default defineConfig({
  plugins: [vue()],
  build: {
    rollupOptions: {
      input: {
        main: resolve('index.html'),
        history: resolve('history/index.html'),
        about: resolve('about/index.html'),
        contact: resolve('contact/index.html'),
      },
    },
  },
  server: {
    proxy: { '/api': 'http://127.0.0.1:3001', '/sitemap-earthquakes.xml': 'http://127.0.0.1:3001' },
  },
})
