import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// HTTPS + LAN host so a phone on the same network gets a secure context (camera needs it).
export default defineConfig({
  plugins: [basicSsl()],
  server: { host: true },
});
