/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        ember: {
          50: '#fff4ed',
          100: '#ffe6d5',
          200: '#feccaa',
          300: '#fdab74',
          400: '#fb7e3c',
          500: '#f95d16',
          600: '#ea420c',
          700: '#c22f0c',
          800: '#9a2612',
          900: '#7c2212',
        },
        surface: {
          950: '#0a0a0c',
          900: '#101014',
          850: '#16161c',
          800: '#1d1d24',
          700: '#272731',
          600: '#353542',
        },
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
