// ESLint 9 reads only flat config files: it ignored the old .eslintrc.js and climbed up to whatever
// eslint.config.js sat in a parent folder (on a checkout inside the mobile app's folder, the app's
// Expo config, which applied React-hook and Expo rules to this Node API). Same rules as .eslintrc.js had.
import js from '@eslint/js';
import tsPlugin from '@typescript-eslint/eslint-plugin';

export default [
  { ignores: ['dist/', 'node_modules/', '**/*.js'] },
  js.configs.recommended,
  ...tsPlugin.configs['flat/recommended'],
  {
    files: ['**/*.ts'],
    rules: {
      // Fields taken out of an object on purpose (`const { password: _, ...safeUser } = user`) are fine.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', ignoreRestSiblings: true }],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      '@typescript-eslint/no-non-null-assertion': 'warn',
      'prefer-const': 'error',
      'no-var': 'error',
    },
  },
];
