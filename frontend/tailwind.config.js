export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        white: 'var(--surface)',
        stone: {
          50: 'var(--surface-2)',
          100: 'var(--surface-2)',
          200: 'var(--line)',
          300: 'var(--contrast)',
          600: 'var(--secondary)',
        },
        blue: { 50: 'var(--soft)', 200: 'var(--contrast)', 500: 'var(--blue)' },
        teal: { 50: 'var(--mint)' },
        rose: { 50: 'var(--alert)' },
        amber: { 50: 'var(--warn)', 600: 'var(--amber)', 900: 'var(--amber)' },
        ink: 'var(--ink)',
        muted: 'var(--muted)',
        paper: 'var(--paper)',
        line: 'var(--line)',
        brand: 'var(--blue)',
        mastery: 'var(--teal)',
        wrong: 'var(--rose)',
      },
    },
  },
  plugins: [],
}
