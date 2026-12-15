/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './nono-stage.html', './src/**/*.{ts,tsx}'],
  corePlugins: {
    // The app already has its own reset and tokens. Tailwind is here for the
    // utilities the new components ask for, not to repaint the whole shell.
    preflight: false,
  },
  theme: {
    extend: {},
  },
  plugins: [],
};
