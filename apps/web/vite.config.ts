import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5181,
    proxy: { '/api': 'http://localhost:5180' },
  },
  // MapLibre carga su propio worker con una ruta relativa al paquete: no debe pre-empaquetarse.
  optimizeDeps: { exclude: ['maplibre-gl'] },
  build: { chunkSizeWarningLimit: 2000 },
});
