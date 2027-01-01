import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineConfig, loadEnv } from '@rsbuild/core'
import { pluginReact } from '@rsbuild/plugin-react'
import { pluginTailwindcss } from '@rsbuild/plugin-tailwindcss'
import { tanstackRouter } from '@tanstack/router-plugin/rspack'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig(({ envMode }) => {
  const env = loadEnv({ mode: envMode, prefixes: ['VITE_'] })
  const serverUrl =
    process.env.VITE_REACT_APP_SERVER_URL ||
    env.rawPublicVars.VITE_REACT_APP_SERVER_URL ||
    'http://localhost:3000'

  const isProd = envMode === 'production'
  const devProxy = Object.fromEntries(
    (['/api', '/v1', '/mj', '/pg'] as const).map((key) => [
      key,
      { target: serverUrl, changeOrigin: true },
    ])
  ) as Record<string, { target: string; changeOrigin: boolean }>

  return {
    plugins: [pluginReact(), pluginTailwindcss({ optimize: false })],
    // Rsbuild 2: replaces deprecated `performance.chunkSplit` (RSPack 2 aligned).
    // React/react-dom are split by @rsbuild/plugin-react into lib-react at the
    // same priority, so a vendor-react cache group here would never match.
    splitChunks: {
      preset: 'default',
      cacheGroups: {
        'vendor-i18n': {
          test: /node_modules[\\/](i18next|react-i18next|i18next-browser-languagedetector)[\\/]/,
          name: 'vendor-i18n',
          chunks: 'all',
          priority: 20,
          enforce: true,
        },
        'vendor-form': {
          test: /node_modules[\\/](zod|react-hook-form|@hookform)[\\/]/,
          name: 'vendor-form',
          chunks: 'all',
          priority: 20,
          enforce: true,
        },
        'vendor-http': {
          test: /node_modules[\\/]axios[\\/]/,
          name: 'vendor-http',
          chunks: 'all',
          priority: 20,
          enforce: true,
        },
        'vendor-date': {
          test: /node_modules[\\/](date-fns|@date-fns|react-day-picker)[\\/]/,
          name: 'vendor-date',
          chunks: 'all',
          priority: 20,
          enforce: true,
        },
        'vendor-motion': {
          test: /node_modules[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/,
          name: 'vendor-motion',
          chunks: 'all',
          priority: 20,
          enforce: true,
        },
        'vendor-ui-primitives': {
          test: /node_modules[\\/](@base-ui|@radix-ui)[\\/]/,
          name: 'vendor-ui-primitives',
          chunks: 'all',
          priority: 0,
          enforce: true,
        },
        'vendor-tanstack': {
          test: /node_modules[\\/]@tanstack[\\/]/,
          name: 'vendor-tanstack',
          chunks: 'all',
          priority: 0,
          enforce: true,
        },
      },
    },
    source: {
      entry: {
        index: './src/main.tsx',
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    html: {
      template: './index.html',
      favicon: './public/favicon.ico',
    },
    server: {
      host: '0.0.0.0',
      strictPort: false,
      proxy: devProxy,
    },
    output: {
      // Production optimizations
      minify: isProd,
      target: 'web',
      distPath: {
        root: 'dist',
      },
      // Rely on Rsbuild default legalComments ("linked" → per-chunk *.LICENSE.txt) in all modes.
      // Do not set "none" in production: that strips minifier-preserved third-party notices and
      // extracted license files, which some distributions require for open-source compliance.
    },
    performance: {
      // Remove console in production
      removeConsole: isProd ? ['log'] : false,
      // Reuse the persistent build cache between local builds and CI layers.
      buildCache: true,
      printFileSize: process.env.NEW_API_IMAGE_BUILD !== '1',
    },
    tools: {
      rspack: {
        plugins: [
          tanstackRouter({
            target: 'react',
            // Dev: avoid per-route async chunks (reduces white flash on navigation + faster HMR feedback).
            // Prod: keep route-based code splitting.
            autoCodeSplitting: isProd,
          }),
        ],
      },
    },
  }
})
