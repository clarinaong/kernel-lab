import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    manifest: true,
    // Keep the client available before any UI owns its lifecycle.
    rolldownOptions: {
      input: {
        app: fileURLToPath(new URL('./index.html', import.meta.url)),
        validation: fileURLToPath(
          new URL('./src/validation/client.ts', import.meta.url),
        ),
      },
      preserveEntrySignatures: 'exports-only',
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
