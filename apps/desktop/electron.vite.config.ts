import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: { build: { externalizeDeps: { exclude: ['@sb/api-contract'] } } },
  preload: { build: { externalizeDeps: { exclude: ['@sb/api-contract'] } } },
  renderer: { plugins: [react()] }
})
