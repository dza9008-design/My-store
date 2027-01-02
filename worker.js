const enc = new TextEncoder();
const ECOTRACK_BASE = "https://anderson-ecommerce.ecotrack.dz/api/v1";
const SHIPPING_CACHE_KEY = "ecotrack_fees_v1";
const CATEGORIES_CACHE_KEY = "store_categories_v1";
const PRODUCTS_REV_KEY = "products_rev_v1";
const NO_STORE = { "Cache-Control": "no-store, no-cache, must-revalidate" };
const BIG_IMAGES_MSG = { error: "حجم الصور كبير جداً، صغّرها ثم أعد المحاولة" };

let shippingCache = { ts: 0, data: null };

const toActive = (v) => ([false, 0, "0", "false", "off"].includes(v) ? 0 : 1);
const tooBig = (json) => enc.encode(json).length > 1800000;

function getDb(env) {
  if (!env || !env.DB) return null;
  try {
    if (typeof env.DB.withSession === "function") {
      return env.DB.withSession("first-primary");
    }
  } catch {}
  return env.DB;
}

function jsonRes(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...NO_STORE,
      ...extraHeaders,
    },
  });
}

function b64UrlEncode(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function b64UrlDecode(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function signJwt(payload, secret) {
  const header = b64UrlEncode(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64UrlEncode(enc.encode(JSON.stringify(payload)));
  const data = `${header}.${body}`;
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return `${data}.${b64UrlEncode(new Uint8Array(sig))}`;
}

async function verifyJwt(token, secret) {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const data = `${parts[0]}.${parts[1]}`;
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const ok = await crypto.subtle.verify("HMAC", key, b64UrlDecode(parts[2]), enc.encode(data));
  if (!ok) return null;
  const payload = JSON.parse(new TextDecoder().decode(b64UrlDecode(parts[1])));
  if (payload.exp && Date.now() > payload.exp) return null;
  return payload;
}

function getCookie(req, name) {
  const raw = req.headers.get("Cookie") || "";
  const hit = raw
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(name + "="));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : "";
}

function getAllowedDevices(env) {
  return String(env.ALLOWED_DEVICES || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function isAdminRequest(request, env) {
  if (!env.ADMIN_JWT_SECRET) return false;

  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ")
    ? auth.slice(7).trim()
    : getCookie(request, "ce_admin_token");
  const payload = await verifyJwt(token, env.ADMIN_JWT_SECRET);
  if (!payload) return false;

  const expectedEmail = String(env.ADMIN_EMAIL || "").trim().toLowerCase();
  if (!expectedEmail || String(payload.email || "").trim().toLowerCase() !== expectedEmail) {
    return false;
  }

  const allowedDevices = getAllowedDevices(env);
  if (allowedDevices.length && !allowedDevices.includes(String(payload.deviceId || "").trim())) {
    return false;
  }

  return true;
}

function parseJsonField(val, fallback) {
  if (Array.isArray(val) || (val && typeof val === "object")) return val;
  if (typeof val === "string" && val.trim()) {
    try {
      return JSON.parse(val);
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function normalizeCategoriesInput(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return list
    .map((c, idx) => {
      if (!c || typeof c !== "object") return null;
      const id = String(c.id || c.slug || `cat-${idx + 1}`).trim();
      const ar = String(c.ar || c.name_ar || c.label || id).trim();
      const fr = String(c.fr || c.name_fr || ar).trim();
      return id ? { id, ar, fr } : null;
    })
    .filter(Boolean);
}

async function ensureShippingCacheTable(db) {
  if (!db) return;
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS shipping_cache (cache_key TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)"
    )
    .run();
}

async function getProductsRevision(db) {
  if (!db) return "";
  try {
    await ensureShippingCacheTable(db);
    const row = await db
      .prepare("SELECT payload_json FROM shipping_cache WHERE cache_key = ?")
      .bind(PRODUCTS_REV_KEY)
      .first();
    return row?.payload_json ? String(row.payload_json) : "0";
  } catch {
    return "";
  }
}

async function bumpProductsRevision(db) {
  if (!db) return "";
  const rev = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  try {
    await ensureShippingCacheTable(db);
    const nowIso = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO shipping_cache (cache_key, payload_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at`
      )
      .bind(PRODUCTS_REV_KEY, rev, nowIso)
      .run();
  } catch {}
  return rev;
}

function formatProductRow(row) {
  if (!row) return null;
  const { extra_json, images_json, ...r } = row;
  return {
    ...parseJsonField(extra_json, {}),
    ...r,
    oldPrice: Number(r.old_price ?? 0),
    is_active: Number(r.is_active ?? 1),
    images: parseJsonField(images_json, []),
  };
}

async function readCategoriesFromD1(db) {
  if (!db) return { categories: [], hasSaved: false };
  try {
    await ensureShippingCacheTable(db);
    const row = await db
      .prepare("SELECT payload_json FROM shipping_cache WHERE cache_key = ?")
      .bind(CATEGORIES_CACHE_KEY)
      .first();
    if (!row || row.payload_json === undefined || row.payload_json === null) {
      return { categories: [], hasSaved: false };
    }
    return { categories: normalizeCategoriesInput(JSON.parse(row.payload_json)), hasSaved: true };
  } catch {
    return { categories: [], hasSaved: false };
  }
}

async function writeCategoriesToD1(db, categories) {
  if (!db) return;
  await ensureShippingCacheTable(db);
  const nowIso = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO shipping_cache (cache_key, payload_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`
    )
    .bind(CATEGORIES_CACHE_KEY, JSON.stringify(categories), nowIso)
    .run();
}

async function getEcotrackToken(env) {
  return String(env.ECOTRACK_TOKEN || "").trim();
}

async function ecotrackFetch(env, endpoint, options = {}) {
  const token = await getEcotrackToken(env);
  if (!token) throw new Error("Missing ECOTRACK_TOKEN secret");

  const sep = endpoint.includes("?") ? "&" : "?";
  const targetUrl = `${ECOTRACK_BASE}${endpoint}${sep}api_token=${encodeURIComponent(token)}`;

  const res = await fetch(targetUrl, {
    ...options,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });

  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    throw new Error(`EcoTrack ${res.status}: ${JSON.stringify(data).slice(0, 300)}`);
  }
  return data;
}

function normalizeList(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && Array.isArray(raw.data)) return raw.data;
  if (raw && typeof raw === "object") {
    return Object.entries(raw).map(([k, v]) =>
      typeof v === "object" && v !== null ? { id: k, ...v } : { id: k, name: String(v) }
    );
  }
  return [];
}

function normalizeWilayaCode(rawCode) {
  const digits = String(rawCode ?? "").replace(/\D/g, "");
  if (!digits) return "";
  const num = Number(digits);
  if (!Number.isFinite(num) || num < 1 || num > 58) return "";
  return String(num).padStart(2, "0");
}

function toNumberOrNull(val) {
  if (val === undefined || val === null || val === "") return null;
  const n = Number(String(val).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function pickFeeValue(row, keys) {
  if (!row || typeof row !== "object") return null;
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(row, k)) {
      const n = toNumberOrNull(row[k]);
      if (n !== null) return n;
    }
  }
  return null;
}

function normalizeFeesMap(rawFees) {
  const map = {};
  if (!rawFees || typeof rawFees !== "object" || rawFees.error) return map;

  const source =
    rawFees.livraison ??
    rawFees.tarifs ??
    rawFees.rates ??
    rawFees.fees ??
    rawFees.data ??
    rawFees;

  const homeKeys = [
    "home",
    "domicile",
    "tarif",
    "tarif_domicile",
    "home_fee",
    "price_home",
    "livraison_domicile",
  ];
  const deskKeys = [
    "stop_desk",
    "stopdesk",
    "desk",
    "stop_desk_fee",
    "stopdesk_fee",
    "tarif_stop_desk",
    "tarif_stopdesk",
    "bureau",
    "agence",
    "livraison_stop_desk",
  ];
  const returnKeys = ["return", "retour", "return_fee", "tarif_retour"];

  const putEntry = (code, row) => {
    const wilayaCode = normalizeWilayaCode(code);
    if (!wilayaCode || !row || typeof row !== "object") return;

    const home = pickFeeValue(row, homeKeys) ?? 0;
    const stopDesk = pickFeeValue(row, deskKeys) ?? 0;
    const returnFee = pickFeeValue(row, returnKeys) ?? 0;

    map[wilayaCode] = {
      wilaya_code: wilayaCode,
      home,
      stop_desk: stopDesk,
      return_fee: returnFee,
    };
  };

  if (Array.isArray(source)) {
    for (const item of source) {
      putEntry(
        item?.wilaya_id ?? item?.wilaya_code ?? item?.code_wilaya ?? item?.code ?? item?.id,
        item
      );
    }
  } else if (source && typeof source === "object") {
    for (const [key, item] of Object.entries(source)) {
      if (item && typeof item === "object") {
        putEntry(
          item.wilaya_id ?? item.wilaya_code ?? item.code_wilaya ?? item.code ?? key,
          item
        );
      }
    }
  }

  return map;
}

async function readD1ShippingFallback(db) {
  if (!db) return null;
  try {
    await ensureShippingCacheTable(db);
    const row = await db
      .prepare("SELECT payload_json, updated_at FROM shipping_cache WHERE cache_key = ?")
      .bind(SHIPPING_CACHE_KEY)
      .first();
    if (!row?.payload_json) return null;
    const parsed = JSON.parse(row.payload_json);
    return {
      ...parsed,
      source: "d1_fallback",
      cachedAt: row.updated_at,
    };
  } catch {
    return null;
  }
}

async function writeD1ShippingCache(db, data) {
  if (!db) return;
  try {
    await ensureShippingCacheTable(db);
    const nowIso = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO shipping_cache (cache_key, payload_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at`
      )
      .bind(SHIPPING_CACHE_KEY, JSON.stringify(data), nowIso)
      .run();
  } catch {}
}

async function getShippingCatalog(env, db, force = false, bypassCooldown = false) {
  const now = Date.now();
  const minTtl = bypassCooldown ? 0 : force ? 15 * 1000 : 60 * 1000;
  if (!bypassCooldown && shippingCache.data && now - shippingCache.ts < minTtl) {
    return shippingCache.data;
  }

  const [feesRaw, wilayasRaw, communesRaw] = await Promise.all([
    ecotrackFetch(env, "/get/fees").catch((e) => ({ error: e.message })),
    ecotrackFetch(env, "/get/wilayas").catch((e) => ({ error: e.message })),
    ecotrackFetch(env, "/get/communes").catch((e) => ({ error: e.message })),
  ]);

  const wilayas = normalizeList(wilayasRaw);
  const communes = normalizeList(communesRaw);
  const fees = normalizeFeesMap(feesRaw);
  const hasLiveFees = Object.keys(fees).length > 0;

  if (!hasLiveFees) {
    const d1Fallback = await readD1ShippingFallback(db);
    if (d1Fallback && d1Fallback.fees && Object.keys(d1Fallback.fees).length > 0) {
      const merged = {
        ...d1Fallback,
        wilayas: wilayas.length ? wilayas : d1Fallback.wilayas || [],
        communes: communes.length ? communes : d1Fallback.communes || [],
        sample_28: d1Fallback.fees["28"] || null,
        errors: {
          fees: feesRaw?.error || "Empty fees response from EcoTrack",
          wilayas: wilayasRaw?.error || "",
          communes: communesRaw?.error || "",
        },
      };
      shippingCache = { ts: now, data: merged };
      return merged;
    }
  }

  const data = {
    source: hasLiveFees ? "ecotrack" : "empty",
    fees,
    sample_28: fees["28"] || null,
    wilayas,
    communes,
    errors: {
      fees: feesRaw?.error || "",
      wilayas: wilayasRaw?.error || "",
      communes: communesRaw?.error || "",
    },
    updatedAt: new Date().toISOString(),
  };

  if (hasLiveFees || wilayas.length || communes.length) {
    shippingCache = { ts: now, data };
    if (hasLiveFees) {
      await writeD1ShippingCache(db, data);
    }
  }

  return data;
}

let extraColumnReady = false;
async function ensureExtraColumn(db) {
  if (extraColumnReady || !db) return;
  try {
    await db.prepare("ALTER TABLE products ADD COLUMN extra_json TEXT").run();
  } catch (e) {
    if (!/duplicate column/i.test(String(e.message))) throw e;
  }
  extraColumnReady = true;
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const db = getDb(env);

      if (path === "/api/health") {
        const res = await db.prepare("SELECT 1 AS ok").first();
        return jsonRes(res || { ok: 1 });
      }

      // التصنيفات (قراءة عامة + حفظ للمدير في D1)
      if (path === "/api/categories") {
        if (request.method === "GET") {
          const { categories, hasSaved } = await readCategoriesFromD1(db);
          return jsonRes({ ok: true, categories, hasSaved }, 200, NO_STORE);
        }
        if (request.method === "PUT") {
          if (!(await isAdminRequest(request, env))) return jsonRes({ error: "Unauthorized" }, 401);
          const body = await request.json().catch(() => ({}));
          const categories = normalizeCategoriesInput(body.categories ?? body);
          await writeCategoriesToD1(db, categories);
          return jsonRes({ ok: true, categories, hasSaved: true }, 200, NO_STORE);
        }
      }

      // بيانات التوصيل العامة اللحظية لصفحة الطلب
      if (path === "/api/shipping/public" && request.method === "GET") {
        const force = url.searchParams.get("refresh") === "1";
        const catalog = await getShippingCatalog(env, db, force, false);
        return jsonRes({ ok: true, ...catalog }, 200, {
          "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        });
      }

      // تسجيل دخول المدير
      if (path === "/api/admin/login" && request.method === "POST") {
        const { email = "", adminKey = "", deviceId = "" } = await request.json().catch(() => ({}));
        const expectedEmail = String(env.ADMIN_EMAIL || "").trim().toLowerCase();
        if (!expectedEmail || String(email).trim().toLowerCase() !== expectedEmail) {
          return jsonRes({ error: "Unauthorized email" }, 401);
        }
        if (!env.ADMIN_KEY || String(adminKey) !== env.ADMIN_KEY) {
          return jsonRes({ error: "Unauthorized key" }, 401);
        }
        const allowedDevices = getAllowedDevices(env);
        const cleanDeviceId = String(deviceId || "").trim();
        if (allowedDevices.length && !allowedDevices.includes(cleanDeviceId)) {
          return jsonRes({ error: "Unauthorized device" }, 403);
        }
        if (!env.ADMIN_JWT_SECRET) {
          return jsonRes({ error: "Missing ADMIN_JWT_SECRET" }, 500);
        }

        const maxAge = 7 * 86400;
        const token = await signJwt(
          { email: expectedEmail, deviceId: cleanDeviceId, exp: Date.now() + maxAge * 1000 },
          env.ADMIN_JWT_SECRET
        );

        return jsonRes(
          { ok: true, token, email: expectedEmail },
          200,
          {
            ...NO_STORE,
            "Set-Cookie": `ce_admin_token=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`,
          }
        );
      }

      if (path === "/api/admin/session" && request.method === "GET") {
        const ok = await isAdminRequest(request, env);
        return jsonRes({ authenticated: ok }, ok ? 200 : 401, NO_STORE);
      }

      if (path === "/api/admin/logout" && request.method === "POST") {
        return jsonRes(
          { ok: true },
          200,
          {
            ...NO_STORE,
            "Set-Cookie": "ce_admin_token=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0",
          }
        );
      }

      // نسخة المنتجات الخفيفة (للتحقق السريع قبل تنزيل الصور)
      if (path === "/api/products/version" && request.method === "GET") {
        const rev = await getProductsRevision(db);
        return jsonRes({ ok: true, rev }, 200, NO_STORE);
      }

      // المنتجات
      if (path === "/api/products") {
        if (request.method === "GET") {
          const includeAll = url.searchParams.get("all") === "1";
          if (includeAll && !(await isAdminRequest(request, env))) {
            return jsonRes({ error: "Unauthorized" }, 401);
          }
          const rev = await getProductsRevision(db);
          const sql = includeAll
            ? "SELECT * FROM products ORDER BY rowid DESC"
            : "SELECT * FROM products WHERE COALESCE(is_active, 1) != 0 ORDER BY rowid DESC";
          const { results } = await db.prepare(sql).all();
          const products = (results || []).map(formatProductRow).filter(Boolean);
          const json = JSON.stringify({ products, rev });
          const hash = await crypto.subtle.digest("SHA-1", enc.encode(json));
          const etag = `"${b64UrlEncode(new Uint8Array(hash))}"`;
          const headers = {
            "Content-Type": "application/json; charset=utf-8",
            ETag: etag,
            "X-Products-Rev": rev,
            ...NO_STORE,
          };
          const inm = (request.headers.get("If-None-Match") || "").trim().replace(/^W\//, "");
          if (inm && inm === etag) return new Response(null, { status: 304, headers });
          return new Response(json, { headers });
        }

        if (request.method === "POST") {
          if (!(await isAdminRequest(request, env))) return jsonRes({ error: "Unauthorized" }, 401);
          const body = await request.json().catch(() => null);
          if (!body || !body.title) return jsonRes({ error: "اسم المنتج مطلوب" }, 400);
          const id = String(body.id || `prod-${crypto.randomUUID()}`).trim();
          const exists = await db.prepare("SELECT id FROM products WHERE id = ?").bind(id).first();
          if (exists) return jsonRes({ error: "هذا المنتج موجود مسبقاً", id }, 409);
          const images = JSON.stringify(Array.isArray(body.images) ? body.images : []);
          const extra = JSON.stringify(body.extra || {});
          if (tooBig(images + extra)) return jsonRes(BIG_IMAGES_MSG, 413);
          await ensureExtraColumn(db);
          await db
            .prepare(
              `INSERT INTO products (id, title, category, price, old_price, stock, description, images_json, is_active, extra_json)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              id,
              String(body.title),
              String(body.category || "bags"),
              Number(body.price) || 0,
              Number(body.old_price ?? body.oldPrice) || 0,
              Number(body.stock) || 0,
              String(body.description || ""),
              images,
              toActive(body.is_active),
              extra
            )
            .run();
          const rev = await bumpProductsRevision(db);
          return jsonRes({ ok: true, id, rev }, 201, NO_STORE);
        }
      }

      const prodMatch = path.match(/^\/api\/products\/([^/]+)$/);
      if (prodMatch) {
        const id = decodeURIComponent(prodMatch[1]);
        if (request.method === "GET") {
          const isAdmin = await isAdminRequest(request, env);
          const row = await db.prepare("SELECT * FROM products WHERE id = ?").bind(id).first();
          if (!row) return jsonRes({ error: "Product not found", id }, 404, NO_STORE);
          if (!isAdmin && Number(row.is_active ?? 1) === 0) {
            return jsonRes({ error: "Product not found", id }, 404, NO_STORE);
          }
          const rev = await getProductsRevision(db);
          return jsonRes({ ok: true, product: formatProductRow(row), rev }, 200, {
            ...NO_STORE,
            "X-Products-Rev": rev,
          });
        }
        if (request.method === "PUT") {
          if (!(await isAdminRequest(request, env))) return jsonRes({ error: "Unauthorized" }, 401);
          const body = await request.json().catch(() => null);
          if (!body) return jsonRes({ error: "بيانات غير صالحة" }, 400);
          const old = await db.prepare("SELECT * FROM products WHERE id = ?").bind(id).first();
          if (!old) return jsonRes({ error: "Product not found", id }, 404, NO_STORE);
          // الحقول غير المرسلة تحتفظ بقيمتها القديمة
          const images = Array.isArray(body.images)
            ? JSON.stringify(body.images)
            : old.images_json || "[]";
          await ensureExtraColumn(db);
          const extra = body.extra ? JSON.stringify(body.extra) : old.extra_json || "{}";
          if (tooBig(images + extra)) return jsonRes(BIG_IMAGES_MSG, 413);
          await db
            .prepare(
              `UPDATE products
               SET title = ?, category = ?, price = ?, old_price = ?, stock = ?, description = ?, images_json = ?, is_active = ?, extra_json = ?
               WHERE id = ?`
            )
            .bind(
              String(body.title || old.title),
              String(body.category || old.category),
              Number(body.price ?? old.price) || 0,
              Number(body.old_price ?? body.oldPrice ?? old.old_price) || 0,
              Number(body.stock ?? old.stock) || 0,
              String(body.description ?? old.description ?? ""),
              images,
              toActive(body.is_active ?? old.is_active),
              extra,
              id
            )
            .run();
          const rev = await bumpProductsRevision(db);
          return jsonRes({ ok: true, id, rev }, 200, NO_STORE);
        }
        if (request.method === "DELETE") {
          if (!(await isAdminRequest(request, env))) return jsonRes({ error: "Unauthorized" }, 401);
          const res = await db.prepare("DELETE FROM products WHERE id = ?").bind(id).run();
          if (!res?.meta?.changes) return jsonRes({ error: "Product not found", id, deleted: false }, 404, NO_STORE);
          const rev = await bumpProductsRevision(db);
          return jsonRes({ ok: true, id, deleted: true, rev }, 200, NO_STORE);
        }
      }

      // الطلبات
      if (path === "/api/orders") {
        if (request.method === "GET") {
          if (!(await isAdminRequest(request, env))) return jsonRes({ error: "Unauthorized" }, 401);
          const { results } = await db.prepare("SELECT * FROM orders ORDER BY rowid DESC").all();
          const orders = (results || []).map((r) => ({
            ...r,
            items: parseJsonField(r.items_json, []),
          }));
          return jsonRes({ orders }, 200, NO_STORE);
        }

        if (request.method === "POST") {
          const body = await request.json().catch(() => ({}));
          const id = String(body.id || `DZ-${Date.now().toString().slice(-6)}`).trim();
          const customer = body.customer || {};
          const items = Array.isArray(body.items)
            ? body.items
            : parseJsonField(body.items_json, []);
          const customerName = String(body.customer_name || customer.name || "").trim();
          const phone = String(body.phone || customer.phone || "").trim();
          const wilayaLabel = String(
            body.wilaya || `${customer.wilayaCode || ""} - ${customer.wilayaName || ""}`
          ).trim();
          const commune = String(body.commune || customer.commune || "").trim();
          const rawDeliv = String(body.delivery_type || body.deliveryType || "home").toLowerCase();
          const deliveryType = rawDeliv === "stopdesk" || rawDeliv === "desk" ? "stopdesk" : "home";
          const subtotal = Number(body.subtotal ?? body.total ?? 0);
          const discount = Number(body.discount ?? 0);
          const shipping = Number(body.shipping ?? 0);
          const total = Number(body.total ?? subtotal - discount + shipping);
          const status = String(body.status || "جديد");
          const carrier = String(body.carrier || "Anderson Ecotrack");
          const tracking = String(body.tracking || "");
          const coupon = String(body.coupon || "");
          const createdAt = String(body.created_at || body.createdAt || new Date().toLocaleString("fr-DZ"));

          await db
            .prepare(
              `INSERT INTO orders (id, customer_name, phone, wilaya, commune, delivery_type, items_json, subtotal, discount, shipping, total, status, carrier, tracking, coupon, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              id,
              customerName,
              phone,
              wilayaLabel,
              commune,
              deliveryType,
              JSON.stringify(items),
              subtotal,
              discount,
              shipping,
              total,
              status,
              carrier,
              tracking,
              coupon,
              createdAt
            )
            .run();

          const createdOrder = {
            id,
            customer_name: customerName,
            phone,
            wilaya: wilayaLabel,
            commune,
            delivery_type: deliveryType,
            items,
            subtotal,
            discount,
            shipping,
            total,
            status,
            carrier,
            tracking,
            coupon,
            created_at: createdAt,
          };

          return jsonRes({ ok: true, id, order: createdOrder }, 201, NO_STORE);
        }
      }

      const ordMatch = path.match(/^\/api\/orders\/([^/]+)$/);
      if (ordMatch) {
        const id = decodeURIComponent(ordMatch[1]);
        if (request.method === "PATCH") {
          if (!(await isAdminRequest(request, env))) return jsonRes({ error: "Unauthorized" }, 401);
          const body = await request.json().catch(() => ({}));
          if (body.status !== undefined) {
            await db.prepare("UPDATE orders SET status = ? WHERE id = ?").bind(String(body.status), id).run();
          }
          if (body.carrier !== undefined || body.tracking !== undefined) {
            const current = await db.prepare("SELECT carrier, tracking FROM orders WHERE id = ?").bind(id).first();
            await db
              .prepare("UPDATE orders SET carrier = ?, tracking = ? WHERE id = ?")
              .bind(
                body.carrier !== undefined ? String(body.carrier) : String(current?.carrier || ""),
                body.tracking !== undefined ? String(body.tracking) : String(current?.tracking || ""),
                id
              )
              .run();
          }
          return jsonRes({ ok: true, id }, 200, NO_STORE);
        }
        if (request.method === "DELETE") {
          if (!(await isAdminRequest(request, env))) return jsonRes({ error: "Unauthorized" }, 401);
          const res = await db.prepare("DELETE FROM orders WHERE id = ?").bind(id).run();
          return jsonRes({ ok: true, id, deleted: Boolean(res?.meta?.changes) }, 200, NO_STORE);
        }
      }

      // مزامنة فورية للولايات والبلديات وأسعار التوصيل من Anderson EcoTrack
      if (path === "/api/shipping/sync" && request.method === "GET") {
        if (!(await isAdminRequest(request, env))) return jsonRes({ error: "Unauthorized" }, 401);
        const catalog = await getShippingCatalog(env, db, true, true);
        return jsonRes({ ok: true, ...catalog }, 200, NO_STORE);
      }

      // إرسال طلب مؤكد إلى Anderson EcoTrack
      if (path === "/api/shipping/create" && request.method === "POST") {
        if (!(await isAdminRequest(request, env))) return jsonRes({ error: "Unauthorized" }, 401);
        const { orderId = "" } = await request.json().catch(() => ({}));
        const order = await db.prepare("SELECT * FROM orders WHERE id = ?").bind(String(orderId)).first();
        if (!order) return jsonRes({ error: "Order not found" }, 404);

        const items = parseJsonField(order.items_json, []);
        const produit = items
          .map((i) => `${i.title || i.name || "Produit"} x${i.qty || 1}`)
          .join(", ")
          .slice(0, 250);
        const wilayaCode = normalizeWilayaCode(String(order.wilaya || "").split("-")[0].trim());

        const payload = new URLSearchParams({
          reference: String(order.id),
          nom_client: String(order.customer_name || ""),
          telephone: String(order.phone || ""),
          adresse: String(order.commune || ""),
          commune: String(order.commune || ""),
          code_wilaya: wilayaCode,
          produit: produit || "Commande",
          montant: String(Number(order.total || 0)),
          type: order.delivery_type === "stopdesk" ? "2" : "1",
          stop_desk: order.delivery_type === "stopdesk" ? "1" : "0",
        });

        const created = await ecotrackFetch(env, "/create/order", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: payload.toString(),
        });

        const tracking = String(created?.tracking || created?.data?.tracking || created?.id || "");
        await db
          .prepare("UPDATE orders SET carrier = ?, tracking = ?, status = ? WHERE id = ?")
          .bind("Anderson Ecotrack", tracking, "تم الإرسال للتوصيل", order.id)
          .run();

        return jsonRes({ ok: true, tracking, ecotrack: created }, 200, NO_STORE);
      }

      if (!env.ASSETS || typeof env.ASSETS.fetch !== "function") {
        return jsonRes(
          { error: "ASSETS binding missing", hint: "Check Workers & Pages asset binding or wrangler.toml" },
          500,
          NO_STORE
        );
      }
      const assetRes = await env.ASSETS.fetch(request);
      if (
        path === "/" ||
        path === "/index.html" ||
        path === "/app.js" ||
        path === "/data.js" ||
        path === "/styles.css" ||
        path === "/admin.html" ||
        path === "/admin" ||
        path.startsWith("/admin/") ||
        path === "/product-editor.html" ||
        path === "/product-editor"
      ) {
        const headers = new Headers(assetRes.headers);
        headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
        return new Response(assetRes.body, {
          status: assetRes.status,
          statusText: assetRes.statusText,
          headers,
        });
      }
      return assetRes;
    } catch (err) {
      console.error(err);
      return jsonRes(
        { error: "Worker exception", message: err && err.message ? err.message : String(err) },
        500,
        NO_STORE
      );
    }
  },
};
