/**
 * PostCSS Configuration
 * 
 * Configures PostCSS with TailwindCSS and Autoprefixer.
 * 
 * @module client/postcss.config
 */

import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

export default {
  plugins: [tailwindcss(), autoprefixer({ grid: true })],
};