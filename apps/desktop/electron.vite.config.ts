import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: { build: { externalizeDeps: { exclude: ['@sb/api-contract'] } } },
  preload: { build: { externalizeDeps: { exclude: ['@sb/api-contract'] } } },
  renderer: {
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': resolve(__dirname, 'src/renderer/src') } }
  }
})
