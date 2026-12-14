import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'public-auth-configuration',
      configResolved({ env }) {
        const key = env.VITE_SUPABASE_ANON_KEY?.trim();
        if (!key && !env.VITE_SUPABASE_URL?.trim()) return;
        // Only public client keys may be bundled. Decoding here classifies a
        // configuration value and never authenticates a user.
        let anonymous = false;
        try {
          const parts = key?.split('.');
          anonymous = parts?.length === 3 &&
            JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role === 'anon';
        } catch {
          // New publishable keys are opaque.
        }
        if (!anonymous && !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key ?? '')) {
          throw new Error('Configure a public Supabase anon or publishable key for the web build.');
        }
        const origin = env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '');
        if (!origin?.startsWith('https://') || new URL(origin).origin !== origin) {
          throw new Error('Configure VITE_SUPABASE_URL with the HTTPS project origin.');
        }
      },
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@server': path.resolve(__dirname, 'server/src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist/client',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-')) {
            return 'admin-charts';
          }
          if (
            id.includes('node_modules/react/') ||
            id.includes('node_modules/react-dom/') ||
            id.includes('node_modules/react-router-dom/')
          ) {
            return 'vendor-react';
          }
        },
      },
    },
  },
});
