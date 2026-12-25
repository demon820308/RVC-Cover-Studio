import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { commandPinyinPlugin } from './dev/pinyin/commandPinyinPlugin.mjs';
import { traditionalLocalePlugin } from './dev/i18n/traditionalLocalePlugin.mjs';
import { nebbiaStrokesPlugin } from './dev/nebbia/nebbiaStrokesPlugin.mjs';
import { lyricFallbackPlatformsPlugin } from './dev/build/lyricFallbackPlatforms.mjs';
import { LYRIC_FALLBACK_PLATFORMS } from './shared/lyricRelay.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: '/immersive/',
  worker: { format: 'es' },
  build: {
    outDir: 'f:/YoYo-RVC-Cover/app/immersive',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'yoyo-embed.html'),
      },
      output: {
        entryFileNames: 'assets/yoyo-folia-[hash].js',
        chunkFileNames(chunk) {
          return chunk.moduleIds.some((id) => id.includes('/node_modules/lucide-react/dist/esm/icons/'))
            && chunk.moduleIds.length === 1
            ? 'assets/folium-icons/[name]-[hash].js'
            : 'assets/[name]-[hash].js';
        },
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  plugins: [
    commandPinyinPlugin(),
    traditionalLocalePlugin(),
    nebbiaStrokesPlugin(),
    lyricFallbackPlatformsPlugin({ platforms: LYRIC_FALLBACK_PLATFORMS }),
    react(),
  ],
  define: {
    '__COMMIT_HASH__': JSON.stringify('yoyo-embed'),
    '__GIT_BRANCH__': JSON.stringify('main'),
    '__BUILD_REPO__': JSON.stringify('yoyo-rvc'),
    '__BUILD_COMMIT__': JSON.stringify('yoyo-embed'),
    '__BUILD_KIND__': JSON.stringify('unofficial'),
    '__BUILD_HOST__': JSON.stringify('localhost'),
    '__APP_VERSION__': JSON.stringify('1.0.0'),
    '__APP_VERSION_LABEL__': JSON.stringify('YoYo Folia'),
    '__APP_RELEASE_CHANNEL__': JSON.stringify('realeco'),
    '__DOCKER_STACK_VERSION__': JSON.stringify(''),
    '__LYRIC_FALLBACK_PLATFORMS__': JSON.stringify(LYRIC_FALLBACK_PLATFORMS),
    '__LYRIC_FALLBACK_KNOWN_PLATFORMS__': JSON.stringify(LYRIC_FALLBACK_PLATFORMS),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@folia/folium-source-kit': path.resolve(__dirname, './packages/folium-source-kit/src/index.ts'),
      '@folia/lyric-fallback': path.resolve(__dirname, './packages/lyric-fallback/src/index.ts'),
    },
  },
});
