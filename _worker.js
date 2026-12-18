// 长安大学充电桩空位 — Cloudflare Pages 高级模式 Worker
// 作用：浏览器请求同源 /api/snap 时，由服务端转发开源项目
// longsong-chd-charger 的公开只读快照，绕开跨域限制，
// 不再依赖 GitHub Actions 定时任务（其 schedule 会被延迟甚至丢弃）。
// 其余请求全部交给静态资源（index.html 等）。
// 无登录、无凭证、不收集任何用户信息；上游响应缓存 60 秒，避免频繁请求。

const UPSTREAM = "https://chd-charge.pages.dev/api/snap?area=all";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/api/snap") {
      const cache = caches.default;
      const cacheKey = new Request(url.origin + "/api/snap", { method: "GET" });

      const cached = await cache.match(cacheKey);
      if (cached) return cached;

      let upstream;
      try {
        upstream = await fetch(UPSTREAM, {
          headers: { "User-Agent": "chd-charger-site (public snapshot proxy)" },
        });
      } catch (e) {
        return new Response(JSON.stringify({ ok: false, error: "upstream unreachable" }), {
          status: 502,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }

      if (!upstream.ok) {
        return new Response(JSON.stringify({ ok: false, error: "upstream " + upstream.status }), {
          status: 502,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }

      const body = await upstream.text();
      const response = new Response(body, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=60",
        },
      });
      ctx.waitUntil(cache.put(cacheKey, response.clone()));
      return response;
    }

    return env.ASSETS.fetch(request);
  },
};
