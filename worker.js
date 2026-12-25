export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      const res = await env.DB.prepare("SELECT 1 AS ok").first();
      return Response.json(res);
    }

    if (url.pathname === "/api/products" && request.method === "GET") {
      const { results } = await env.DB
        .prepare("SELECT * FROM products WHERE is_active = 1 ORDER BY created_at DESC")
        .all();
      return Response.json({ products: results });
    }

    return env.ASSETS.fetch(request);
  },
};