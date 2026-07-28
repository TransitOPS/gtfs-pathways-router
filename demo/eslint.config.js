// @ts-check

import js from "@eslint/js";

export default [
  js.configs.recommended,
  {
    files: [
      "*.js",
      "src/**/*.js",
      "web/src/**/*.js",
      "test/**/*.js",
      "scripts/**/*.mjs",
    ],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      globals: {
        AbortController: "readonly",
        Blob: "readonly",
        Buffer: "readonly",
        clearTimeout: "readonly",
        CompressionStream: "readonly",
        DataTransfer: "readonly",
        DecompressionStream: "readonly",
        DragEvent: "readonly",
        File: "readonly",
        PerformanceObserver: "readonly",
        TextDecoder: "readonly",
        TextEncoder: "readonly",
        URL: "readonly",
        Worker: "readonly",
        atob: "readonly",
        console: "readonly",
        crypto: "readonly",
        document: "readonly",
        fetch: "readonly",
        performance: "readonly",
        process: "readonly",
        self: "readonly",
        setTimeout: "readonly",
        structuredClone: "readonly",
        window: "readonly",
      },
    },
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
  {
    ignores: ["node_modules/", "dist/"],
  },
];
