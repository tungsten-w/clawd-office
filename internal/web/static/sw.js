// Only top-level Office pages get a fallback. No cache or replay of API traffic.
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.mode !== 'navigate' || request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !['/', '/dialogue/', '/dialogue', '/usage/', '/usage', '/performance/', '/performance'].includes(url.pathname)) return;
  event.respondWith(fetch(request).catch(() => new Response(`<!doctype html>
<html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Clawd Office · Offline</title>
<style>
body{background:#11121b;color:#e8e6f0;font:16px/1.6 monospace;display:grid;place-items:center;min-height:100dvh;margin:0}
main{max-width:28em;padding:2em}h1{font-size:1.6em}a{display:inline-block;background:#f29c77;color:#11121b;padding:.6em 1em;border-radius:.5em}
</style>
<main><strong>Clawd Office</strong><h1>Office unreachable</h1>
<p>Check your network and NetBird connection, then try again.</p>
<a href="" onclick="location.reload();return false">Try again</a></main></html>`, {
    headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'}
  })));
});
