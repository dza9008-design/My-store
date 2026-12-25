function jsonRes(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function isAuthorized(request, env) {
  if (!env.ADMIN_KEY) return true;
  const key = request.headers.get("x-admin-key") || "";
  return key === env.ADMIN_KEY;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/api/health") {
      const res = await env.DB.prepare("SELECT 1 AS ok").first();
      return jsonRes(res);
    }

    // ===== المنتجات =====
    if (path === "/api/products" && request.method === "GET") {
      const includeAll = url.searchParams.get("all") === "1";
      const sql = includeAll
        ? "SELECT * FROM products ORDER BY created_at DESC"
        : "SELECT * FROM products WHERE is_active = 1 ORDER BY created_at DESC";
      const { results } = await env.DB.prepare(sql).all();
      return jsonRes({ products: results || [] });
    }

    if (path === "/api/products" && request.method === "POST") {
      if (!isAuthorized(request, env)) return jsonRes({ error: "Unauthorized" }, 401);
      const body = await request.json();
      const id = String(body.id || `prod-${Date.now()}`);
      await env.DB.prepare(
        `INSERT INTO products (id, title, category, price, old_price, stock, description, images_json, is_active)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`
      )
        .bind(
          id,
          String(body.title || ""),
          String(body.category || "bags"),
          Number(body.price || 0),
          Number(body.old_price ?? body.oldPrice ?? 0),
          Number(body.stock ?? 0),
          String(body.description || ""),
          JSON.stringify(Array.isArray(body.images) ? body.images : []),
          Number(body.is_active ?? 1)
        )
        .run();
      return jsonRes({ ok: true, id }, 201);
    }

    if (path.startsWith("/api/products/")) {
      const id = decodeURIComponent(path.replace("/api/products/", ""));

      if (request.method === "PUT") {
        if (!isAuthorized(request, env)) return jsonRes({ error: "Unauthorized" }, 401);
        const body = await request.json();
        await env.DB.prepare(
          `UPDATE products
           SET title = ?1, category = ?2, price = ?3, old_price = ?4, stock = ?5,
               description = ?6, images_json = ?7, is_active = ?8
           WHERE id = ?9`
        )
          .bind(
            String(body.title || ""),
            String(body.category || "bags"),
            Number(body.price || 0),
            Number(body.old_price ?? body.oldPrice ?? 0),
            Number(body.stock ?? 0),
            String(body.description || ""),
            JSON.stringify(Array.isArray(body.images) ? body.images : []),
            Number(body.is_active ?? 1),
            id
          )
          .run();
        return jsonRes({ ok: true, id });
      }

      if (request.method === "DELETE") {
        if (!isAuthorized(request, env)) return jsonRes({ error: "Unauthorized" }, 401);
        await env.DB.prepare("DELETE FROM products WHERE id = ?1").bind(id).run();
        return jsonRes({ ok: true, deleted: id });
      }
    }

    // ===== الطلبات =====
    if (path === "/api/orders" && request.method === "GET") {
      if (!isAuthorized(request, env)) return jsonRes({ error: "Unauthorized" }, 401);
      const { results } = await env.DB
        .prepare("SELECT * FROM orders ORDER BY created_at DESC")
        .all();
      return jsonRes({ orders: results || [] });
    }

    if (path === "/api/orders" && request.method === "POST") {
      const body = await request.json();
      const id = String(body.id || `DZ-${Date.now().toString().slice(-6)}`);
      const c = body.customer || {};
      const customerName = String(c.name || body.customer_name || "");
      const phone = String(c.phone || body.phone || "");
      const wilaya = String(
        c.wilayaName
          ? `${c.wilayaCode || ""} - ${c.wilayaName}`.trim()
          : body.wilaya || ""
      );

      await env.DB.prepare(
        `INSERT INTO orders (id, customer_name, phone, wilaya, delivery_type, items_json, total, status)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
      )
        .bind(
          id,
          customerName,
          phone,
          wilaya,
          String(body.deliveryType || body.delivery_type || "home"),
          JSON.stringify(body.items || []),
          Number(body.total || 0),
          String(body.status || "pending")
        )
        .run();
      return jsonRes({ ok: true, id }, 201);
    }

    if (path.startsWith("/api/orders/") && request.method === "PATCH") {
      if (!isAuthorized(request, env)) return jsonRes({ error: "Unauthorized" }, 401);
      const id = decodeURIComponent(path.replace("/api/orders/", ""));
      const body = await request.json();
      await env.DB.prepare("UPDATE orders SET status = ?1 WHERE id = ?2")
        .bind(String(body.status || "pending"), id)
        .run();
      return jsonRes({ ok: true, id });
    }

    return env.ASSETS.fetch(request);
  },
};