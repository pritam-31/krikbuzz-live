/**
 * Vite Configuration
 * 
 * Configures Vite with React, TanStack Query, and TailwindCSS dark navy theme.
 * 
 * @module client/vite.config
 */

import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

export default defineConfig({
  plugins: [react()],

  // TanStack Query configuration
  server: {
    deps: {
      client: ['@tanstack/react-query', '@tanstack/react-query-devtools'],
    },
  },

  // Vitest configuration
  test: {
    globals: true,
    environment: 'jsdom',
    css: true,
  },

  // TailwindCSS configuration via postcss
  css: {
    postcss: {
      plugins: [tailwindcss(), autoprefixer()],
    },
  },
});