/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Bricolage Grotesque"', 'sans-serif'],
        sans: ['"DM Sans"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
      colors: {
        spotter: {
          abyss: '#051016',
          ocean: '#081B25',
          panel: '#0B222E',
          card: '#102C3B',
          coral: '#FA4659',
          teal: '#009E8E',
          mint: '#2DD4BF',
          ice: '#B6DCDD',
        },
      },
    },
  },
  plugins: [],
};
