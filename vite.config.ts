import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';

const base = process.env.VITE_BASE ?? '/';

export default defineConfig({
  base: base.endsWith('/') ? base : `${base}/`,
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        fallback: fileURLToPath(new URL('./404.html', import.meta.url))
      }
    }
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'Integ Games',
        short_name: 'Integ Games',
        description: 'A calm, fast arcade in your browser.',
        theme_color: '#090D18',
        background_color: '#090D18',
        display: 'standalone',
        start_url: '.',
        icons: [
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }
        ]
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
        // Pebble Putt's 3D engine (Three.js, ~150 KB gzipped) is only fetched by that game, so it is not precached
        // for everyone; once a player opens the game it is kept for offline play.
        globIgnores: ['**/pebble-putt-gl-*.js'],
        runtimeCaching: [
          { urlPattern: /\/assets\/pebble-putt-gl-[\w-]+\.js$/, handler: 'CacheFirst', options: { cacheName: 'pebble-putt-3d', expiration: { maxEntries: 2 } } },
          // Plus Pals' recorded voice (public/plus-pals-voice, ~450 small mp3 per language) is never precached: the
          // game fetches the few lines a level can say. Each one heard is kept for offline play. A re-recorded
          // language gets a new ?v= in its URLs, so the old takes just age out of the cache.
          { urlPattern: /\/plus-pals-voice\/[a-z]+\/[^/?]+\.mp3(?:\?|$)/, handler: 'CacheFirst', options: { cacheName: 'plus-pals-voice', cacheableResponse: { statuses: [200] }, expiration: { maxEntries: 1000, maxAgeSeconds: 60 * 60 * 24 * 180 } } },
          // The background music (public/music, six loops of about 0.75 MB) is never precached either: a track is
          // fetched when a game that uses it starts, then kept for offline play. A replaced track has a new ?v=.
          { urlPattern: /\/music\/[^/?]+\.mp3(?:\?|$)/, handler: 'CacheFirst', options: { cacheName: 'site-music', cacheableResponse: { statuses: [200] }, expiration: { maxEntries: 12, maxAgeSeconds: 60 * 60 * 24 * 180 } } }
        ]
      }
    })
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.ts'],
    // Deterministic bot sweeps over whole campaigns are slow on shared CI runners; they are not timing tests.
    testTimeout: 30_000
  }
});
