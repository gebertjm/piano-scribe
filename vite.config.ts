import { copyFileSync, mkdirSync } from 'node:fs';
import preact from '@preact/preset-vite';
import { defaultClientConditions, defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// Browsers only allow multi-threaded WebAssembly on pages served with these headers.
const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

const ortRuntime = (): Plugin => ({
  name: 'ort-runtime',
  config() {
    mkdirSync('public/ort', { recursive: true });
    for (const v of ['', '.jspi']) for (const e of ['mjs', 'wasm']) copyFileSync(`node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded${v}.${e}`, `public/ort/ort-wasm-simd-threaded${v}.${e}`);
  },
});

export default defineConfig({
  server: { headers }, preview: { headers },
  worker: { format: 'es' },
  // Load the WebAssembly runtime from /ort instead of bundling a second copy.
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1000 },
  plugins: [
    ortRuntime(),
    preact(),
    VitePWA({
      // The app offers updates itself: see src/app/update.tsx.
      registerType: 'prompt', injectRegister: null,
      manifest: {
        name: 'Piano Scribe', short_name: 'Piano Scribe', description: 'Writes down what you play on an acoustic piano.',
        display: 'standalone', orientation: 'portrait', background_color: '#101113', theme_color: '#101113', start_url: './', scope: './',
        icons: [
          { src: 'icons/192.png', sizes: '192x192', type: 'image/png' }, { src: 'icons/512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{html,js,css,woff2,png,bin}', 'capture-worklet.js'],
        globIgnores: ['ort/**', 'models/**', 'sw-handover.js'],
        clientsClaim: true, importScripts: ['sw-handover.js'],
        // The runtime, models and samples are large, so they are saved the first time they are used.
        // Pages and workers request the runtime with different headers; one saved copy must serve both.
        runtimeCaching: [{ urlPattern: /\/(ort|samples)\//, handler: 'CacheFirst', options: { cacheName: 'runtime-v1', matchOptions: { ignoreVary: true } } }],
      },
    }),
  ],
  test: { include: ['tests/**/*.test.ts'], testTimeout: 20000 },
} as never);
