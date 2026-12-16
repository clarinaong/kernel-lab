import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier/flat';
import reactHooks from 'eslint-plugin-react-hooks';
import { reactRefresh } from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores([
    '**/node_modules/**',
    '**/dist/**',
    '**/build/**',
    '**/coverage/**',
    '**/generated/**',
    '**/*.generated.*',
    '**/*.d.ts',
    '**/*.tsbuildinfo',
    '**/package-lock.json',
    'target/**',
  ]),
  {
    files: [
      'web/**/*.{js,jsx,mjs,cjs,ts,tsx}',
      '*.config.mjs',
      'scripts/*.mjs',
    ],
    extends: [js.configs.recommended],
  },
  {
    files: ['web/**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommended],
  },
  {
    files: ['web/src/**/*.{js,jsx,ts,tsx}'],
    languageOptions: { globals: globals.browser },
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite()],
  },
  {
    files: ['web/tests/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['web/*.config.ts', '*.config.mjs', 'scripts/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  prettier,
]);
