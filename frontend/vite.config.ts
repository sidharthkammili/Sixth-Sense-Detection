import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  publicDir: false,
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      // Keep the browser Host and Origin aligned for the backend's origin check.
      '/api': { target: process.env.SSD_API_TARGET || 'http://127.0.0.1:8080' },
    },
  },
});
