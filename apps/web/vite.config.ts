import os from 'node:os';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vitest/config';

// 5173 / 3000 for "pnpm dev"; the browser tests run their own copy on other ports (HCF_*_PORT).
const PORT = Number(process.env.HCF_WEB_PORT ?? 5173);
const API_PORT = Number(process.env.HCF_API_PORT ?? 3000);

/** This computer's addresses on the shop network / Wi-Fi (what another PC or a phone types). */
function networkAddresses(): string[] {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a!.address);
}

/** Print, in plain words, the address to open on this computer and on the others. */
function printAddresses(): Plugin {
  return {
    name: 'hcf-print-addresses',
    configureServer(server) {
      server.httpServer?.once('listening', () => {
        const lines = [
          '',
          '  Home Comfort POS is running.',
          `  On this computer:                 http://localhost:${PORT}`,
          ...networkAddresses().map(
            (ip) => `  Other PCs / phones on this Wi-Fi: http://${ip}:${PORT}`,
          ),
          '',
        ];
        if (networkAddresses().length === 0)
          lines.splice(3, 0, '  (Not connected to a network: other PCs cannot reach it yet.)');
        server.config.logger.info(lines.join('\n'));
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), printAddresses()],
  server: {
    port: PORT,
    strictPort: true,
    // Every network address, so the other PCs (and phones) can open http://<this-computer>:5173.
    host: '0.0.0.0',
    // During development the API runs separately on this computer; the screens reach it through
    // this same address (…:5173/api). In production the API serves these screens itself.
    proxy: { '/api': `http://127.0.0.1:${API_PORT}` },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
