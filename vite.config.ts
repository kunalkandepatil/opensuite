import fs from 'fs';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const VIRTUAL_BACKGROUNDS_ID = 'virtual:backgrounds';
const RESOLVED_VIRTUAL_BACKGROUNDS_ID = '\0' + VIRTUAL_BACKGROUNDS_ID;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|avif|gif|svg)$/i;

function formatThemeName(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '');
  return base
    .replace(/[-_]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function getBackgroundOptions(rootDir: string) {
  const bgDir = path.resolve(rootDir, 'public', 'backgrounds');
  if (!fs.existsSync(bgDir)) return [];

  return fs
    .readdirSync(bgDir)
    .filter((file) => IMAGE_EXT_RE.test(file))
    .sort((a, b) => a.localeCompare(b))
    .map((file) => ({
      id: file.replace(/\.[^.]+$/, ''),
      label: formatThemeName(file),
      src: `/backgrounds/${file}`,
    }));
}

function backgroundsPlugin(): Plugin {
  let rootDir = process.cwd();
  return {
    name: 'opensuite-backgrounds',
    configResolved(config) {
      rootDir = config.root;
    },
    resolveId(id) {
      if (id === VIRTUAL_BACKGROUNDS_ID) return RESOLVED_VIRTUAL_BACKGROUNDS_ID;
    },
    load(id) {
      if (id === RESOLVED_VIRTUAL_BACKGROUNDS_ID) {
        const options = getBackgroundOptions(rootDir);
        return `export const BACKGROUND_OPTIONS = ${JSON.stringify(options)};`;
      }
    },
    configureServer(server) {
      const bgDir = path.resolve(rootDir, 'public', 'backgrounds');
      server.watcher.add(bgDir);
      const reload = (filePath: string) => {
        if (filePath.startsWith(bgDir)) {
          const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_BACKGROUNDS_ID);
          if (mod) server.moduleGraph.invalidateModule(mod);
          server.ws.send({ type: 'full-reload' });
        }
      };
      server.watcher.on('add', reload);
      server.watcher.on('unlink', reload);
    },
  };
}

export default defineConfig({
  plugins: [react(), backgroundsPlugin()],
  server: {
    port: 5174,
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        manualChunks: {
          'pdf-lib': ['pdf-lib'],
          'pdf-viewer': ['pdfjs-dist'],
          'ui-vendor': ['@unbrn/ui', 'lucide-react'],
        },
      },
    },
  },
  optimizeDeps: {
    include: ['marked', 'pdfmake/build/pdfmake', 'pdfmake/build/vfs_fonts'],
    exclude: ['@unbrn/ui'],
    esbuildOptions: {
      target: 'es2022',
    },
  },
});
