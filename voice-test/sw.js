import {ASSET_CACHE, SHELL_CACHE, assets} from './manifest.js?v=2';

const base = new URL('./', self.location.href);
const local = (path) => new URL(path, base).href;
const files = new Set(assets.map(({path}) => local(path)));
const shell = new Set(['index.html','voice.css?v=2','voice.js?v=2','manifest.js','voice-worker.js'].map(local));

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    await (await caches.open(SHELL_CACHE)).addAll([...shell].map((url) => new Request(url, {cache: 'reload'})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await caches.delete('time-receipt-voice-shell-v1');
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const {url, mode} = event.request;
  if (files.has(url)) {
    // Synthetic local URLs have no network fallback.
    event.respondWith(caches.match(url, {cacheName: ASSET_CACHE}).then((cached) => cached ?? new Response('Run setup first', {status: 404})));
    return;
  }
  if (mode === 'navigate' && (url.split('?')[0] === base.href || url.split('?')[0] === local('index.html'))) {
    event.respondWith(caches.match(local('index.html'), {cacheName: SHELL_CACHE}).then((cached) => cached ?? fetch(event.request)));
    return;
  }
  if (shell.has(url)) event.respondWith(caches.match(url, {cacheName: SHELL_CACHE}).then((cached) => cached ?? fetch(event.request)));
});
