module.exports = {
  darkMode: 'class',
  content: ['./team-ranking.html'],
  theme: {
    extend: {
      colors: {
        slate: {
          500: '#8290a5',
          600: '#7b8aa0',
          850: '#151f32',
          900: '#0f172a',
          950: '#090d16',
        },
        brand: {
          50: '#eff6ff',
          300: '#93c5fd',
          400: '#60a5fa',
          500: '#3b82f6',
          600: '#2563eb',
          700: '#1d4ed8',
          950: '#172554'
        }
      },
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      }
    }
  }
}
