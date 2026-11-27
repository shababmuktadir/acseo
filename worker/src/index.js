export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health" && request.method === "GET") {
      return Response.json({ ok: true, service: "acseo-d1-gateway" });
    }

    if (url.pathname !== "/query" || request.method !== "POST") {
      return Response.json({ error: "Not Found" }, { status: 404 });
    }

    const secret = request.headers.get("X-ACSEO-Secret") || "";
    if (!env.WORKER_API_SECRET || secret !== env.WORKER_API_SECRET) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
      const { sql, params = [] } = await request.json();
      if (!sql || typeof sql !== "string") {
        return Response.json({ error: "Missing SQL" }, { status: 400 });
      }
      const stmt = env.DB.prepare(sql).bind(...params);
      const res = await stmt.all();
      return Response.json({
        success: true,
        results: res.results || [],
        meta: res.meta || {},
      });
    } catch (err) {
      return Response.json({ success: false, error: String(err) }, { status: 500 });
    }
  },
};
