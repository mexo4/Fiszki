/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Konfiguracja Vite (serwer deweloperski + budowanie) i Vitest (testy).
export default defineConfig({
  plugins: [react()],
  // Ścieżki względne – zbudowaną aplikację można otworzyć z dowolnego folderu/hostingu.
  base: './',
  server: {
    host: true, // udostępnia serwer w sieci lokalnej (test na telefonie)
    port: 5173,
  },
  test: {
    environment: 'node',
    setupFiles: ['./src/test/setup.ts'],
  },
});
