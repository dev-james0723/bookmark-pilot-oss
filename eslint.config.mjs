import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    '.next/**',
    // Generated Vite/browser fixture bundles are dependencies, not application source.
    '.cache/**',
    '.worktrees/**',
    '.agents/skills/token-pilot/**',
    'out/**',
    'build/**',
    // Archived upstream reference sources are verified by hash, not application lint.
    'docs/ui-mail-v3/template-source/**',
    'next-env.d.ts',
  ]),
]);
