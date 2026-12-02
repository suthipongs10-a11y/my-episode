// Serves the built game. PATHS maps a served path to the key its bytes are
// stored under: "d1:<hash>" in the D1 database (base64 text in parts), anything
// else in the KV namespace. Both are filled in by deploy_kv.py.
const BUILD = "__BUILD__";
const PATHS = __PATHS__;
const TYPES = {
  html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8",
  webp: "image/webp", woff2: "font/woff2", json: "application/json", png: "image/png", svg: "image/svg+xml",
};
export default {
  async fetch(request, env, ctx) {
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    const url = new URL(request.url);
    let path = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    if (path === "" || path.endsWith("/")) path += "index.html";
    const key = Object.hasOwn(PATHS, path) ? PATHS[path] : null;
    if (key === null) return new Response("Not found", { status: 404 });
    const isPage = path === "index.html";
    const cache = caches.default;
    const cacheKey = new Request(`${url.origin}/__kv/${key}/${path}`);
    if (!isPage) {
      const hit = await cache.match(cacheKey);
      if (hit) return hit;
    }
    const body = key.startsWith("d1:") ? await fromD1(env, key) : await env.SITE.get(key, "arrayBuffer");
    if (body === null) return new Response("Not found", { status: 404 });
    const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
    const hashed = /-[A-Za-z0-9_-]{8}\.(js|css|woff2)$/.test(path);
    const res = new Response(body, {
      headers: {
        "content-type": TYPES[ext] ?? "application/octet-stream",
        "cache-control": isPage ? "no-cache" : hashed ? "public, max-age=31536000, immutable" : "public, max-age=86400",
        "x-content-type-options": "nosniff",
        "x-build": BUILD,
      },
    });
    if (!isPage) ctx.waitUntil(cache.put(cacheKey, res.clone()));
    return res;
  },
};

async function fromD1(env, key) {
  const { results } = await env.DB.prepare("SELECT data FROM files WHERE key = ? ORDER BY part").bind(key).all();
  if (!results || results.length === 0) return null;
  const parts = results.map((r) => Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out.buffer;
}
