/** Dark navy premium sports-tech theme. Mobile-first (320px). */
const navy = {
  50: '#0b0e17',
  100: '#101320',
  200: '#151828',
  300: '#1a1d30',
  400: '#1f223a',
  500: '#252743',
  600: '#2d304d',
  700: '#343755',
  800: '#3b3e5a',
  900: '#424560',
  950: '#0f0f1f',
};

export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  darkMode: 'class',
  theme: {
    screens: { xs: '320px', sm: '640px', md: '768px', lg: '1024px' },
    extend: {
      colors: {
        navy,
        indicator: '#00d4aa',
        wicket: '#ef4444',
        boundary: '#f97316',
        accent: '#38bdf8',
      },
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'] },
      keyframes: {
        blink: { '0%,100%': { opacity: '1' }, '50%': { opacity: '0.45' } },
        fadeIn: { from: { opacity: '0' }, to: { opacity: '1' } },
      },
      animation: {
        blink: 'blink 1.5s step-end infinite',
        'fade-in': 'fadeIn .25s ease-out',
      },
    },
  },
  plugins: [],
};
