/* ESLint de la app. Está instalado aparte en herramientas/eslint (typescript-eslint todavía no acepta TypeScript 7,
   el de la app; allí usa su propio TypeScript solo para leer el código). Se corre con:  npm run lint */
import { createRequire } from 'node:module';

const req = createRequire(new URL('./herramientas/eslint/package.json', import.meta.url));
const js = req('@eslint/js');
const tseslint = req('typescript-eslint');
const reactHooks = req('eslint-plugin-react-hooks');
const globals = req('globals');

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'data/**', 'respaldos/**', 'bot/**', 'ocr/**', 'osrm/**', 'herramientas/**', 'db/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: { globals: globals.browser },
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'warn' },
  },
  { files: ['apps/server/**/*.ts', 'packages/**/*.ts', 'scripts/**/*.{js,ts,mjs}', '*.js'], languageOptions: { globals: globals.node } },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
);
