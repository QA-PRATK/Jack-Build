/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './renderer/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        ink: { 900: '#101923', 800: '#16212E', 700: '#1F2E3F', 600: '#2C4057' },
        brand: { 50: '#E6F4F3', 100: '#C4E6E4', 500: '#0E8583', 600: '#0B6E6C', 700: '#095957' },
        amber: { 600: '#B45309' },
      },
      fontFamily: {
        // Windows system fonts: nothing to download, works fully offline
        sans: ['"Segoe UI Variable Text"', '"Segoe UI"', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
