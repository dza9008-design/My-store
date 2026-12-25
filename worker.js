export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      const res = await env.DB.prepare("SELECT 1 AS ok").first();
      return Response.json(res);
    }

    return env.ASSETS.fetch(request);
  },
};