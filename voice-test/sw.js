import {ASSET_CACHE, SHELL_CACHE, assets, parakeetAssets} from './manifest.js?v=3';

const base = new URL('./', self.location.href);
const local = (path) => new URL(path, base).href;
const files = new Set([...assets, ...parakeetAssets].map(({path}) => local(path)));
const shell = new Set([
  'index.html', 'voice.css?v=2', 'voice.js?v=2', 'manifest.js', 'voice-worker.js',
  'compare.html', 'voice.css?v=3', 'compare.js', 'capture.js', 'manifest.js?v=3', 'parakeet-worker.js',
].map(local));

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    await (await caches.open(SHELL_CACHE)).addAll([...shell].map((url) => new Request(url, {cache: 'reload'})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await Promise.all(['time-receipt-voice-shell-v1','time-receipt-voice-shell-v2'].map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});
self.addEventListener('message', (event) => {
  if (event.data === 'time-receipt-voice-version') event.ports[0]?.postMessage(3);
});
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const {url, mode} = event.request;
  if (files.has(url)) {
    // Synthetic local URLs have no network fallback.
    event.respondWith(caches.match(url, {cacheName: ASSET_CACHE}).then((cached) => cached ?? new Response('Run setup first', {status: 404})));
    return;
  }
  if (mode === 'navigate') {
    const route = url.split('?')[0];
    const entry = route === base.href ? local('index.html') : route;
    if (entry === local('index.html') || entry === local('compare.html')) {
      event.respondWith(caches.match(entry, {cacheName: SHELL_CACHE}).then((cached) => cached ?? fetch(event.request)));
      return;
    }
  }
  if (shell.has(url)) event.respondWith(caches.match(url, {cacheName: SHELL_CACHE}).then((cached) => cached ?? fetch(event.request)));
});
