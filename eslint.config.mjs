import nx from '@nx/eslint-plugin';

/**
 * Project boundaries
 *
 * scope:*  – which application a project belongs to
 *   scope:web-portal / scope:web-admin  -> own scope + scope:shared
 *   scope:shared                        -> scope:shared only
 *
 * type:*   – what layer a project is (dependencies point downwards only)
 *   type:app / type:e2e
 *   type:permissions -> auth, models, utils
 *   type:auth        -> api, models, utils
 *   type:api         -> models, utils
 *   type:ui          -> models, utils
 *   type:utils       -> models
 *   type:models      -> (nothing)
 */
const eslintConfig = [
  ...nx.configs['flat/base'],
  ...nx.configs['flat/typescript'],
  ...nx.configs['flat/javascript'],
  {
    ignores: ['**/dist', '**/out-tsc', '**/vite.config.*.timestamp*'],
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        {
          enforceBuildableLibDependency: true,
          allow: ['^.*/eslint(\\.base)?\\.config\\.[cm]?[jt]s$'],
          depConstraints: [
            // ---- scope ----
            {
              sourceTag: 'scope:web-portal',
              onlyDependOnLibsWithTags: ['scope:web-portal', 'scope:shared'],
            },
            {
              sourceTag: 'scope:web-admin',
              onlyDependOnLibsWithTags: ['scope:web-admin', 'scope:shared'],
            },
            {
              sourceTag: 'scope:shared',
              onlyDependOnLibsWithTags: ['scope:shared'],
            },
            // ---- type ----
            {
              sourceTag: 'type:app',
              onlyDependOnLibsWithTags: [
                'type:ui',
                'type:api',
                'type:auth',
                'type:permissions',
                'type:models',
                'type:utils',
              ],
            },
            {
              sourceTag: 'type:e2e',
              onlyDependOnLibsWithTags: ['type:models', 'type:utils'],
            },
            {
              sourceTag: 'type:permissions',
              onlyDependOnLibsWithTags: [
                'type:auth',
                'type:models',
                'type:utils',
              ],
            },
            {
              sourceTag: 'type:auth',
              onlyDependOnLibsWithTags: [
                'type:api',
                'type:models',
                'type:utils',
              ],
            },
            {
              sourceTag: 'type:api',
              onlyDependOnLibsWithTags: ['type:models', 'type:utils'],
            },
            {
              sourceTag: 'type:ui',
              onlyDependOnLibsWithTags: ['type:models', 'type:utils'],
            },
            {
              sourceTag: 'type:utils',
              onlyDependOnLibsWithTags: ['type:models'],
            },
            {
              sourceTag: 'type:models',
              onlyDependOnLibsWithTags: [],
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      '**/*.ts',
      '**/*.tsx',
      '**/*.cts',
      '**/*.mts',
      '**/*.js',
      '**/*.jsx',
      '**/*.cjs',
      '**/*.mjs',
    ],
    rules: {},
  },
];

export default eslintConfig;
