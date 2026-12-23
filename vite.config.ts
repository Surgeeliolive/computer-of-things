/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { ALL_MAJORS, parseMajors } from './src/data/majors/select.ts'

// Tauri sets TAURI_DEV_HOST when developing on a physical device (mobile).
const host = process.env.TAURI_DEV_HOST

// https://vite.dev/config/  ·  https://v2.tauri.app/start/frontend/vite/
export default defineConfig(({ mode }) => {
  // VITE_MAJORS picks the majors to compile in (see BUILD.md). Each one becomes a true/false constant,
  // so the bundler can drop the files of a major that is left out.
  const majors = parseMajors(loadEnv(mode, process.cwd(), 'VITE_').VITE_MAJORS)
  return {
    define: Object.fromEntries(ALL_MAJORS.map((id) => [`__MAJOR_${id.toUpperCase()}__`, String(majors.includes(id))])),
    plugins: [react(), tailwindcss()],
    // Keep Rust compiler errors visible in the terminal when running `tauri dev`.
    clearScreen: false,
    server: {
      port: 1420,
      strictPort: true,
      host: host || false,
      hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
      watch: { ignored: ['**/src-tauri/**'] },
      // Vite's own defaults, plus the folder with the license signing key.
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.secrets/**'] },
    },
    envPrefix: ['VITE_', 'TAURI_ENV_*'],
    build: {
      // WebView2 on Windows is evergreen Chromium, so modern output is safe.
      target: 'es2022',
      sourcemap: !!process.env.TAURI_ENV_DEBUG,
      chunkSizeWarningLimit: 1500,
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts'],
    },
  }
})
