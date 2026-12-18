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


    if (url.pathname === "/api/chat" && request.method === "POST") {
      if (!env.DEEPSEEK_API_KEY) {
        return new Response(JSON.stringify({ ok: false, error: "AI 助手尚未配置" }), {
          status: 503, headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
      let payload;
      try { payload = await request.json(); } catch (e) { payload = {}; }
      const question = String(payload.question || "").slice(0, 200).trim();
      if (!question) {
        return new Response(JSON.stringify({ ok: false, error: "问题为空" }), {
          status: 400, headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
      // 拉取最新快照，汇总各分区空闲情况作为回答依据
      let summary = "（快照暂时不可用）";
      try {
        const snapRes = await fetch(UPSTREAM, { headers: { "User-Agent": "chd-charger-site" } });
        const snap = await snapRes.json();
        const lines = [];
        let totalFree = 0, totalPorts = 0;
        for (const a of (snap.areas || [])) {
          const devices = (a.snapshot && a.snapshot.devices) || {};
          let free = 0, ports = 0, piles = 0, freePiles = 0;
          for (const id in devices) {
            const d = devices[id]; piles++;
            free += d.f || 0; ports += d.n || 0;
            if ((d.f || 0) > 0) freePiles++;
          }
          totalFree += free; totalPorts += ports;
          const ageMin = a.age != null ? Math.round(a.age / 60) : "?";
          lines.push(a.name + "：空闲 " + free + "/" + ports + " 口，有空位桩 " + freePiles + "/" + piles + " 台，采样约 " + ageMin + " 分钟前");
        }
        summary = "全校空闲 " + totalFree + "/" + totalPorts + " 口。\n" + lines.join("\n");
      } catch (e) {}
      const dsRes = await fetch("https://api.deepseek.com/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + env.DEEPSEEK_API_KEY,
        },
        body: JSON.stringify({
          model: "deepseek-chat",
          messages: [
            { role: "system", content: "你是长安大学充电桩空位网站的助手。只能根据下面给出的实时采样数据回答哪个分区有空位、空闲多少等问题；数据是采样值不是秒级实时，要提醒用户以现场为准。回答简洁，用中文，不要编造数据中没有的信息（如具体桩位、价格）。\n\n当前数据：\n" + summary },
            { role: "user", content: question },
          ],
          max_tokens: 500,
          temperature: 0.3,
        }),
      });
      if (!dsRes.ok) {
        return new Response(JSON.stringify({ ok: false, error: "AI 服务暂时不可用" }), {
          status: 502, headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
      const ds = await dsRes.json();
      const answer = ds.choices && ds.choices[0] && ds.choices[0].message ? ds.choices[0].message.content : "";
      return new Response(JSON.stringify({ ok: true, answer: answer }), {
        status: 200, headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    }

    return env.ASSETS.fetch(request);
  },
};
