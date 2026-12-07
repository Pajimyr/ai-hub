import { readdir, readFile, writeFile } from "node:fs/promises"
const destination = new URL("../dist/web/", import.meta.url)
const files = async (directory) => {
  const result = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) result.push(...(await files(new URL(`${entry.name}/`, directory))).map(path => `${entry.name}/${path}`))
    else result.push(entry.name)
  }
  return result
}
const buildId = (await readFile(new URL(".next/BUILD_ID", destination), "utf8")).trim()
const assets = ["/", ...(await files(new URL(".next/static/", destination))).map(path => `/_next/static/${path}`), ...(await files(new URL("public/generated/", destination))).map(path => `/generated/${path}`)]
await writeFile(new URL("public/offline-worker.js", destination), `// Generated for ${buildId}. Only the public application shell is cached.
// Wrap cached static responses to preserve worker request URLs, including Turbopack bootstrap parameters.\nconst CACHE = ${JSON.stringify(`ai-hub-shell-${buildId}`)};\nconst ASSETS = ${JSON.stringify(assets)};\nself.addEventListener("install", event => { event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting())); });\nself.addEventListener("activate", event => { event.waitUntil(self.clients.claim()); });\nself.addEventListener("fetch", event => {\n  const url = new URL(event.request.url);\n  if (event.request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;\n  if (event.request.mode === "navigate") {\n    event.respondWith(fetch(event.request).then(response => response.ok ? response : caches.match("/", { cacheName: CACHE })).catch(() => caches.match("/", { cacheName: CACHE })));\n  } else if (ASSETS.includes(url.pathname)) {\n    event.respondWith(caches.match(url.pathname, { cacheName: CACHE }).then(cached => cached ? new Response(cached.body, { status: cached.status, headers: cached.headers }) : fetch(event.request)));\n  }\n});\n`)
