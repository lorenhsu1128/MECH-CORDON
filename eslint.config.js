'use strict';
const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  { ignores: ['node_modules/**', 'dist/**', 'test-results/**', 'scripts/vendor/**'] },
  js.configs.recommended,
  {
    files: ['server.js', 'eslint.config.js', 'scripts/**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'commonjs', globals: { ...globals.node } },
  },
  {
    // three.js 的打包進入點（scripts/build.js 以 esbuild 打包成 lib/three/three.js）：ES module、在瀏覽器執行
    files: ['scripts/three-bundle.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...globals.browser } },
  },
  {
    // 角色產生器（docs/portrait-design.md）：原生 ES modules，瀏覽器與 Node（scripts/chargen.js）共用
    files: ['mech_cordon_studio/**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...globals.browser } },
  },
  {
    files: [
      'server-studio.js',
      'server-studio-zip.js',
      'server-studio-gpu.js',
      'server-studio-export.js',
      'server-bgmgen.js',
      'server-mechsheet.js',
      'server-forge.js',
      'server-motion.js',
      'tools/mechsheet/*.js',
      'tools/forge/*.js',
      'tools/motion/*.js',
    ],
    languageOptions: { ecmaVersion: 2022, sourceType: 'commonjs', globals: { ...globals.node } },
  },
  {
    // 機甲設計圖的網頁（tools/mechsheet/README.md）：原生 ES modules，THREE 是遊戲的 three.js 打包（全域）
    files: ['tools/mechsheet/web/**/*.js', 'tools/forge/web/**/*.js', 'tools/motion/web/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser, THREE: 'readonly', MotionRig: 'readonly' },
    },
  },
  {
    // 遊戲原始碼：ES modules，由 esbuild 打包；THREE／Peer 等函式庫從 CDN 以全域變數載入
    files: ['src/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser, THREE: 'readonly', Peer: 'readonly', SimplexNoise: 'readonly' },
    },
  },
  {
    rules: {
      'no-unused-vars': 'off',
      'no-empty': 'off',
      'no-cond-assign': 'off',
      'no-case-declarations': 'off',
      'no-fallthrough': 'off',
      // UI 字串中刻意使用全形空白（U+3000）
      'no-irregular-whitespace': ['error', { skipStrings: true, skipTemplates: true }],
    },
  },
];
