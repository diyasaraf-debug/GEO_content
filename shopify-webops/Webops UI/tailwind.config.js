/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        shopify: {
          green: '#008060',
          dark: '#006e52',
          light: '#e6f2ee',
        },
      },
    },
  },
  plugins: [],
};
