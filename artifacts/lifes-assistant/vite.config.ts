import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { securityHeaders } from "../../config/security-headers.mjs";

import runtimeErrorOverlay from '@replit/vite-plugin-runtime-error-modal';

const rawPort = process.env.PORT;

if (!rawPort) {
  throw new Error(
    'PORT environment variable is required but was not provided.',
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH;

if (!basePath) {
  throw new Error(
    'BASE_PATH environment variable is required but was not provided.',
  );
}

export default defineConfig({
  base: basePath,
  plugins: [
    react({ babel: { plugins: ['styled-jsx/babel'] } }),
    tailwindcss(),
    {
      name: "life-offline-shell",
      enforce: "post",
      generateBundle(_options, bundle) {
        const entries = Object.values(bundle).filter(file => (file.type === "chunk" && file.isEntry) || file.fileName.endsWith(".css")).map(file => basePath + file.fileName);
        const revision = createHash("sha256").update(entries.join("|")).digest("hex").slice(0, 12);
        const worker = readFileSync(path.resolve(import.meta.dirname, "public/service-worker.js"), "utf8")
          .replace('const CACHE = "life-shell-development";', `const CACHE = "life-shell-${revision}";`)
          .replace('const SEED = ["/"];', `const SEED = ${JSON.stringify([basePath, ...entries, basePath + "logo.svg"])};`);
        this.emitFile({ type: "asset", fileName: "service-worker.js", source: worker });
      },
    },
    runtimeErrorOverlay(),
    ...(process.env.NODE_ENV !== 'production' &&
    process.env.REPL_ID !== undefined
      ? [
          await import('@replit/vite-plugin-cartographer').then((m) =>
            m.cartographer({
              root: path.resolve(import.meta.dirname, '..'),
            }),
          ),
          await import('@replit/vite-plugin-dev-banner').then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@assets': path.resolve(
        import.meta.dirname,
        '..',
        '..',
        'attached_assets',
      ),
    },
    dedupe: ['react', 'react-dom'],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/public'),
    emptyOutDir: true,
  },
  server: {
    headers: securityHeaders(true),
    port,
    strictPort: true,
    host: '0.0.0.0',
    allowedHosts: true,
    fs: {
      strict: true,
    },
  },
  preview: {
    headers: securityHeaders(false),
    port,
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
