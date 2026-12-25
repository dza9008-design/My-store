const json = (d, s = 200) => Response.json(d, { status: s });
const clean = v => String(v ?? '').trim().slice(0, 150);

export default {
  async fetch(req, env) {
    const { pathname: p } = new URL(req.url);
    const post = req.method === 'POST';
    const body = post ? await req.json().catch(() => ({})) : {};
    const db = env.DB;

    if (p === '/api/products' && !post)
      return json((await db.prepare('SELECT * FROM products WHERE active=1 ORDER BY id DESC').all()).results);

    if (p === '/api/orders' && post) {
      const f = ['first', 'last', 'phone', 'wilaya', 'commune', 'address'].map(k => clean(body[k]));
      const qty = Number(body.qty);
      if (f.some(v => !v) || !/^0[5-7]\d{8}$/.test(f[2]) || !Number.isInteger(qty) || qty < 1 || qty > 10)
        return json({ error: 'تحقق من المعلومات ورقم الهاتف' }, 400);
      // السعر يُحسب من قاعدة البيانات وليس من المتصفح
      const pr = await db.prepare('SELECT * FROM products WHERE id=? AND active=1').bind(body.product_id).first();
      if (!pr) return json({ error: 'المنتج غير متوفر' }, 404);
      await db.prepare('INSERT INTO orders(product_name,total,qty,first,last,phone,wilaya,commune,address) VALUES(?,?,?,?,?,?,?,?,?)')
        .bind(pr.name, pr.price * qty, qty, ...f).run();
      return json({ ok: true });
    }

    if (!p.startsWith('/api/admin/')) return json({ error: 'not found' }, 404);
    if (!env.ADMIN_KEY || req.headers.get('authorization') !== `Bearer ${env.ADMIN_KEY}`)
      return json({ error: 'كلمة المرور خاطئة' }, 401);

    if (p === '/api/admin/orders')
      return json((await db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 200').all()).results);

    if (p === '/api/admin/products' && post) {
      const price = Number(body.price);
      if (!clean(body.name) || !Number.isInteger(price) || price <= 0) return json({ error: 'اسم أو سعر غير صحيح' }, 400);
      await db.prepare('INSERT INTO products(name,price,image) VALUES(?,?,?)')
        .bind(clean(body.name), price, String(body.image ?? '').trim()).run();
      return json({ ok: true });
    }

    if (p === '/api/admin/ship' && post) {
      // نحجز الطلب أولاً حتى لا يُرسل مرتين
      const o = await db.prepare("UPDATE orders SET status='sending' WHERE id=? AND status='new' RETURNING *").bind(body.id).first();
      if (!o) return json({ error: 'الطلب أُرسل من قبل' }, 409);
      const key = `ORDER-${o.id}`;
      const res = await fetch('https://api.yalidine.app/v1/parcels/', {
        method: 'POST',
        headers: { 'X-API-ID': env.YALIDINE_ID, 'X-API-TOKEN': env.YALIDINE_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify([{
          order_id: key, from_wilaya_name: env.FROM_WILAYA,
          firstname: o.first, familyname: o.last, contact_phone: o.phone, address: o.address,
          to_commune_name: o.commune, to_wilaya_name: o.wilaya,
          product_list: `${o.product_name} x${o.qty}`, price: o.total,
          do_insurance: false, declared_value: o.total, length: 10, width: 10, height: 10, weight: 1,
          freeshipping: false, is_stopdesk: false, has_exchange: false
        }])
      }).catch(() => null);
      const r = res && (await res.json().catch(() => null))?.[key];
      const ok = r?.success;
      await db.prepare('UPDATE orders SET status=?, tracking=? WHERE id=?')
        .bind(ok ? 'shipped' : 'new', ok ? r.tracking : null, o.id).run();
      return ok ? json({ ok: true }) : json({ error: r?.message || 'رفضت Yalidine الطلب. تحقق من المفاتيح واسم البلدية، وراجع لوحة Yalidine قبل إعادة المحاولة' }, 502);
    }
    return json({ error: 'not found' }, 404);
  }
};