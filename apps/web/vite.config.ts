import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // Listen on the shop network too, so the other PCs can open http://<this-computer>:5173.
    host: true,
    // During development the API runs separately; in production it serves these screens itself.
    proxy: { '/api': 'http://localhost:3000' },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
