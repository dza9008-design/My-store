(() => {
  "use strict";

  const CFG = window.STORE_CONFIG || {};
  const KEYS = {
    CART: "dzstore_cart",
    ORDERS: "dzstore_orders",
    LANG: "dzstore_lang",
    LAST_ORDER: "dzstore_last_order_ts",
  };

  // تفريغ المنتجات الافتراضية من data.js حتى لا يظهر إلا ما نُشر من لوحة التحكم في D1
  window.PRODUCTS = [];
  window.SHIPPING_FEES = {};

  const state = {
    lang: localStorage.getItem(KEYS.LANG) || "ar",
    category: "all",
    quickFilter: "all",
    sort: "featured",
    search: "",
    products: [],
    productsLoaded: false,
    cart: readJSON(KEYS.CART, []),
    orders: readJSON(KEYS.ORDERS, []),
    cartCoupon: null,
    modal: {
      product: null,
      color: null,
      size: null,
      bundleIdx: 0,
      qty: 1,
      coupon: null,
    },
  };

  const $ = (id) => document.getElementById(id);

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // تجاهل أخطاء امتلاء التخزين المحلي
    }
  }

  function t(key, vars = {}) {
    const dict = (window.I18N && window.I18N[state.lang]) || (window.I18N && window.I18N.ar) || {};
    let str = dict[key] ?? (window.I18N && window.I18N.ar && window.I18N.ar[key]) ?? key;
    Object.keys(vars).forEach((k) => {
      str = str.replaceAll(`{${k}}`, vars[k]);
    });
    return str;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function money(amount) {
    return `${Math.round(Number(amount) || 0).toLocaleString("fr-DZ")} ${t("currency")}`;
  }

  function getDiscountPct(p) {
    if (!p.oldPrice || p.oldPrice <= p.price) return 0;
    return Math.round(((p.oldPrice - p.price) / p.oldPrice) * 100);
  }

  function getCategoryName(id) {
    const cat = (window.CATEGORIES || []).find((c) => c.id === id);
    return cat ? (cat[state.lang] || cat.ar || cat.fr || id) : id;
  }

  function findWilaya(code) {
    const clean = String(code || "").padStart(2, "0");
    return (window.WILAYAS || []).find((w) => String(w.code).padStart(2, "0") === clean) || null;
  }

  function normalizePhone(val) {
    return String(val || "").replace(/\D/g, "");
  }

  function isValidDzPhone(val) {
    return /^0[567]\d{8}$/.test(normalizePhone(val));
  }

  function calcCouponDiscount(coupon, subtotal) {
    if (!coupon) return 0;
    if (coupon.type === "percent") return Math.round((subtotal * coupon.value) / 100);
    if (coupon.type === "fixed") return Math.min(subtotal, coupon.value);
    return 0;
  }

  function findCoupon(codeRaw) {
    const code = String(codeRaw || "").trim().toUpperCase();
    if (!code) return null;
    return (window.COUPONS || []).find((c) => c.code.toUpperCase() === code) || null;
  }

  function computeShipping(afterDiscount, wilayaObj, deliveryType, forceFree = false) {
    if (forceFree) return 0;
    if (CFG.freeShippingThreshold > 0 && afterDiscount >= CFG.freeShippingThreshold) return 0;
    if (!wilayaObj) return null;
    const code = String(wilayaObj.code || "").padStart(2, "0");
    const feeObj = window.SHIPPING_FEES?.[code];
    if (deliveryType === "desk") {
      return Number(feeObj?.stop_desk ?? wilayaObj.stop_desk ?? wilayaObj.desk ?? 0);
    }
    return Number(feeObj?.home ?? wilayaObj.home ?? 0);
  }

  function buildWhatsappUrl(text) {
    return `https://wa.me/${CFG.whatsapp}?text=${encodeURIComponent(text)}`;
  }

  let toastTimer;
  function showToast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  function normalizeApiProduct(r) {
    const titleStr = typeof r.title === "string" ? r.title : (r.title?.ar || r.title?.fr || r.id || "منتج");
    const descStr = typeof r.description === "string" ? r.description : (r.description?.ar || r.description?.fr || "");
    let imgs = [];
    if (Array.isArray(r.images)) {
      imgs = r.images;
    } else if (typeof r.images_json === "string" && r.images_json.trim()) {
      try {
        const parsed = JSON.parse(r.images_json);
        if (Array.isArray(parsed)) imgs = parsed;
      } catch {
        imgs = [];
      }
    }
    if (!imgs.length) {
      imgs = ["https://images.unsplash.com/photo-1584917865442-de89df76afd3?auto=format&fit=crop&w=800&q=80"];
    }

    return {
      id: String(r.id || ""),
      category: String(r.category || "bags"),
      title: {
        ar: typeof r.title === "object" && r.title?.ar ? r.title.ar : titleStr,
        fr: (typeof r.title === "object" && r.title?.fr) || r.titleFr || titleStr,
      },
      description: {
        ar: typeof r.description === "object" && r.description?.ar ? r.description.ar : descStr,
        fr: (typeof r.description === "object" && r.description?.fr) || r.descriptionFr || descStr,
      },
      price: Number(r.price || 0),
      oldPrice: Number(r.old_price ?? r.oldPrice ?? 0),
      stock: Number(r.stock ?? 0),
      is_active: Number(r.is_active ?? 1),
      rating: Number(r.rating || 4.9),
      reviewsCount: Number(r.reviewsCount || 0),
      bestseller: Boolean(r.bestseller),
      images: imgs,
      colors: Array.isArray(r.colors) ? r.colors : [],
      sizes: Array.isArray(r.sizes) ? r.sizes : [],
      bundles: Array.isArray(r.bundles) ? r.bundles : [],
      highlights: r.highlights || { ar: [], fr: [] },
      reviews: Array.isArray(r.reviews) ? r.reviews : [],
    };
  }

  async function loadCategoriesFromApi() {
    try {
      const res = await fetch(`/api/categories?_t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      const rawCats = Array.isArray(data?.categories) ? data.categories : (Array.isArray(data) ? data : null);
      if (rawCats && (data?.hasSaved === true || rawCats.length > 0)) {
        const normalized = rawCats
          .map((c, idx) => {
            if (!c || typeof c !== "object") return null;
            const id = String(c.id || c.slug || `cat-${idx + 1}`).trim();
            const ar = String(c.ar || c.name_ar || c.label || id).trim();
            const fr = String(c.fr || c.name_fr || ar).trim();
            return id ? { id, ar, fr } : null;
          })
          .filter(Boolean);
        if (!normalized.some((c) => c.id === "all")) {
          normalized.unshift({ id: "all", ar: "الكل", fr: "Tous" });
        }
        window.CATEGORIES = normalized;
        if (state.category !== "all" && !normalized.some((c) => c.id === state.category)) {
          state.category = "all";
        }
        renderCategories();
        renderProducts();
      }
    } catch {
      // يبقي التصنيفات المحلية في حال تعذر الاتصال
    }
  }

  let productsEtag = "";
  let productsRev = "";
  let productsInFlight = false;
  let productsQueued = false;
  let productsQueuedForce = false;

  async function loadProductsFromApi(force = false) {
    if (productsInFlight) {
      productsQueued = true;
      productsQueuedForce = productsQueuedForce || force;
      return;
    }
    productsInFlight = true;
    let changed = false;
    try {
      // في التحديث الدوري نتحقق من رقم النسخة الخفيف أولاً قبل تنزيل صور المنتجات
      if (!force && state.productsLoaded && productsRev) {
        const vRes = await fetch(`/api/products/version?_t=${Date.now()}`, { cache: "no-store" });
        if (vRes.ok) {
          const vData = await vRes.json().catch(() => ({}));
          if (vData?.rev && String(vData.rev) === productsRev) {
            return;
          }
        }
      }

      const headers = !force && productsEtag ? { "If-None-Match": productsEtag } : {};
      const res = await fetch(`/api/products?_t=${Date.now()}`, {
        cache: "no-store",
        headers,
      });
      if (res.status === 304) {
        const hRev = res.headers.get("X-Products-Rev");
        if (hRev) productsRev = hRev;
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data.products)) return;
      productsEtag = res.headers.get("ETag") || "";
      productsRev = String(data.rev || res.headers.get("X-Products-Rev") || "");
      state.products = data.products
        .filter((r) => Number(r.is_active ?? 1) !== 0)
        .map(normalizeApiProduct);
      changed = true;
      // حذف المنتجات المحذوفة من السلة
      const ids = new Set(state.products.map((p) => p.id));
      const kept = state.cart.filter((i) => ids.has(i.id));
      if (kept.length !== state.cart.length) {
        state.cart = kept;
        saveJSON(KEYS.CART, state.cart);
        updateCartUI();
      }
    } catch {
      // عند انقطاع الشبكة تبقى المنتجات المعروضة كما هي
    } finally {
      productsInFlight = false;
      if (changed || !state.productsLoaded) {
        state.productsLoaded = true;
        window.PRODUCTS = state.products;
        renderProducts();
        renderOffers();
      }
      if (productsQueued) {
        const nextForce = productsQueuedForce;
        productsQueued = false;
        productsQueuedForce = false;
        loadProductsFromApi(nextForce);
      }
    }
  }

  function startLiveSync() {
    const refresh = (force = false) => {
      if (document.visibilityState !== "visible") return;
      loadProductsFromApi(force);
      loadCategoriesFromApi();
    };
    setInterval(() => refresh(false), 10000);
    document.addEventListener("visibilitychange", () => refresh(false));
    window.addEventListener("pageshow", (e) => {
      if (e.persisted) refresh(true);
    });
  }

  function applyShippingCatalog(data) {
    if (!data || !data.ok) return;
    const fees = data.fees && typeof data.fees === "object" ? data.fees : {};
    const apiWilayas = Array.isArray(data.wilayas) ? data.wilayas : [];
    const apiCommunes = Array.isArray(data.communes) ? data.communes : [];

    const normalizedFees = {};
    Object.keys(fees).forEach((k) => {
      const code = String(k).replace(/\D/g, "").padStart(2, "0");
      if (!code || code === "00") return;
      const f = fees[k] || {};
      const home = Number(f.home ?? f.domicile ?? f.tarif ?? 0);
      const stopDesk = Number(f.stop_desk ?? f.stopdesk ?? f.desk ?? f.tarif_stopdesk ?? f.tarif_stop_desk ?? 0);
      normalizedFees[code] = { home, stop_desk: stopDesk };
    });
    window.SHIPPING_FEES = normalizedFees;

    if (apiCommunes.length) {
      window.COMMUNES = apiCommunes;
    }

    const baseMap = new Map(
      (window.WILAYAS || []).map((w) => [String(w.code).padStart(2, "0"), { ...w }])
    );

    apiWilayas.forEach((w) => {
      const code = String(w.wilaya_id || w.code || w.id || "").replace(/\D/g, "").padStart(2, "0");
      if (!code || code === "00") return;
      const existing = baseMap.get(code) || {
        code,
        ar: w.name || code,
        fr: w.name || code,
        home: 600,
        desk: 400,
        stop_desk: 400,
      };
      const f = normalizedFees[code];
      existing.ar = w.ar || w.name || w.wilaya_name || existing.ar;
      existing.fr = w.fr || w.name || w.wilaya_name || existing.fr;
      if (f) {
        if (f.home >= 0) existing.home = f.home;
        if (f.stop_desk >= 0) {
          existing.desk = f.stop_desk;
          existing.stop_desk = f.stop_desk;
        }
      }
      baseMap.set(code, existing);
    });

    Object.keys(normalizedFees).forEach((code) => {
      const existing = baseMap.get(code);
      if (!existing) return;
      const f = normalizedFees[code];
      if (f.home >= 0) existing.home = f.home;
      if (f.stop_desk >= 0) {
        existing.desk = f.stop_desk;
        existing.stop_desk = f.stop_desk;
      }
    });

    if (baseMap.size) {
      window.WILAYAS = Array.from(baseMap.values()).sort((a, b) => Number(a.code) - Number(b.code));
    }

    populateWilayaSelect($("orderWilaya"));
    populateWilayaSelect($("cartWilaya"));
    document.dispatchEvent(new CustomEvent("ecotrack:synced", { detail: data }));
    updateModalSummary();
    if ($("cartCheckoutModal") && !$("cartCheckoutModal").classList.contains("hidden")) {
      updateCartCheckoutSummary();
    }
  }

  async function syncShippingFromApi(force = false) {
    try {
      const qs = force ? "?refresh=1&_t=" + Date.now() : "?_t=" + Date.now();
      const res = await fetch(`/api/shipping/public${qs}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (data && data.ok) {
        applyShippingCatalog(data);
      }
    } catch {
      // يبقي القيم المحلية في حال انقطاع الشبكة
    }
  }

  function initPixels() {
    if (CFG.metaPixelId) {
      !(function (f, b, e, v, n, t, s) {
        if (f.fbq) return;
        n = f.fbq = function () {
          n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
        };
        if (!f._fbq) f._fbq = n;
        n.push = n; n.loaded = !0; n.version = "2.0"; n.queue = [];
        t = b.createElement(e); t.async = !0; t.src = v;
        s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s);
      })(window, document, "script", "https://connect.facebook.net/en_US/fbevents.js");
      window.fbq("init", CFG.metaPixelId);
      window.fbq("track", "PageView");
    }
    if (CFG.tiktokPixelId) {
      !(function (w, d, t) {
        w.TiktokAnalyticsObject = t;
        const ttq = (w[t] = w[t] || []);
        ttq.methods = ["page", "track", "identify", "instances", "debug", "on", "off", "once", "ready", "alias", "group", "enableCookie"];
        ttq.setAndDefer = function (t, e) { t[e] = function () { t.push([e].concat(Array.prototype.slice.call(arguments, 0))); }; };
        for (let i = 0; i < ttq.methods.length; i++) ttq.setAndDefer(ttq, ttq.methods[i]);
        ttq.load = function (e) {
          const s = d.createElement("script"); s.async = !0;
          s.src = `https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=${e}&lib=${t}`;
          const a = d.getElementsByTagName("script")[0]; a.parentNode.insertBefore(s, a);
        };
        ttq.load(CFG.tiktokPixelId);
        ttq.page();
      })(window, document, "ttq");
    }
  }

  function trackEvent(eventName, payload = {}) {
    if (window.fbq) window.fbq("track", eventName, payload);
    if (window.ttq) window.ttq.track(eventName, payload);
  }

  async function sendToGoogleSheets(order) {
    if (!CFG.googleSheetsWebhook) return;
    try {
      await fetch(CFG.googleSheetsWebhook, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(order),
      });
    } catch {
      // يبقى الطلب محفوظاً محلياً وفي D1/واتساب
    }
  }

  async function sendOrderToD1(order) {
    const payload = {
      id: order.id,
      created_at: order.createdAt,
      status: "جديد",
      customer_name: order.customer.name,
      phone: order.customer.phone,
      wilaya: `${order.customer.wilayaCode} - ${order.customer.wilayaName}`,
      commune: order.customer.commune,
      delivery_type: order.deliveryType || "home",
      coupon: order.coupon || "",
      items_json: JSON.stringify(order.items || []),
      subtotal: Number(order.subtotal || 0),
      discount: Number(order.discount || 0),
      shipping: Number(order.shipping || 0),
      total: Number(order.total || 0),
      customer: order.customer,
      items: order.items || [],
    };

    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || errData.message || `HTTP ${res.status}`);
    }
    return res.json().catch(() => ({ ok: true }));
  }

  function checkCooldown() {
    const last = Number(localStorage.getItem(KEYS.LAST_ORDER) || 0);
    const cd = Number(CFG.orderCooldownSeconds || 20);
    const diff = Math.ceil((last + cd * 1000 - Date.now()) / 1000);
    return diff > 0 ? diff : 0;
  }

  function applyBrand() {
    if ($("brandLogo")) $("brandLogo").textContent = CFG.brandLogo || "CE";
    if ($("footerBrandLogo")) $("footerBrandLogo").textContent = CFG.brandLogo || "CE";
    if ($("brandName")) $("brandName").textContent = CFG.brandName || "Chic & Elegance";
    if ($("footerBrandName")) $("footerBrandName").textContent = CFG.brandName || "Chic & Elegance";
    if ($("heroImage") && CFG.heroImage) $("heroImage").src = CFG.heroImage;
    if ($("footerPhoneLink")) {
      $("footerPhoneLink").href = `tel:${CFG.phone || ""}`;
      $("footerPhoneLink").textContent = CFG.phone || "";
    }
    if ($("footerEmail")) $("footerEmail").textContent = CFG.email || "";
    const waGreet = buildWhatsappUrl(
      state.lang === "ar"
        ? `مرحباً، أود الاستفسار عن منتجات ${CFG.brandName || "Chic & Elegance"}`
        : `Bonjour, je souhaite me renseigner sur les produits de ${CFG.brandName || "Chic & Elegance"}`
    );
    if ($("footerWhatsappLink")) $("footerWhatsappLink").href = waGreet;
    if ($("floatingWhatsapp")) $("floatingWhatsapp").href = waGreet;
  }

  function applyLanguage() {
    const isAr = state.lang === "ar";
    document.documentElement.lang = state.lang;
    document.documentElement.dir = isAr ? "rtl" : "ltr";
    if ($("langToggle")) $("langToggle").textContent = isAr ? "FR" : "AR";
    if ($("pageTitle")) {
      $("pageTitle").textContent = isAr
        ? `${CFG.brandName || "Chic & Elegance"} — متجر إلكتروني جزائري`
        : `${CFG.brandName || "Chic & Elegance"} — Boutique en ligne Algérie`;
    }
    if ($("announcementText") && CFG.announcement) {
      $("announcementText").textContent = CFG.announcement[state.lang] || "";
    }
    if ($("footerCopy")) {
      $("footerCopy").textContent = t("copyRight", { y: CFG.year || 2026, b: CFG.brandName || "Chic & Elegance" });
    }

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      el.placeholder = t(el.dataset.i18nPlaceholder);
    });

    applyBrand();
    populateWilayaSelect($("orderWilaya"));
    populateWilayaSelect($("cartWilaya"));
    renderCategories();
    renderProducts();
    renderOffers();
    renderReviews();
    renderFaqs();
    updateCartUI();
    if ($("productModal") && !$("productModal").classList.contains("hidden") && state.modal.product) {
      renderProductModalContent();
    }
    if ($("cartCheckoutModal") && !$("cartCheckoutModal").classList.contains("hidden")) {
      updateCartCheckoutSummary();
    }
  }

  function populateWilayaSelect(selectEl) {
    if (!selectEl) return;
    const prev = selectEl.value;
    const opts = [`<option value="">${escapeHtml(t("selectWilayaPh"))}</option>`];
    (window.WILAYAS || []).forEach((w) => {
      opts.push(
        `<option value="${w.code}">${w.code} — ${escapeHtml(w[state.lang] || w.ar || w.fr)}</option>`
      );
    });
    selectEl.innerHTML = opts.join("");
    if (prev && Array.from(selectEl.options).some((o) => o.value === prev)) {
      selectEl.value = prev;
    }
  }

  function renderCategories() {
    if (!$("categoriesList")) return;
    $("categoriesList").innerHTML = (window.CATEGORIES || [])
      .map(
        (c) => `
      <button type="button" class="cat-pill ${state.category === c.id ? "active" : ""}" data-cat="${escapeHtml(c.id)}">
        ${escapeHtml(c[state.lang] || c.ar || c.fr || c.id)}
      </button>`
      )
      .join("");
  }

  function getFilteredProducts() {
    const q = state.search.trim().toLowerCase();
    let list = state.products.filter((p) => {
      if (state.category !== "all" && p.category !== state.category) return false;
      if (state.quickFilter === "offer" && getDiscountPct(p) <= 0) return false;
      if (state.quickFilter === "bestseller" && !p.bestseller) return false;
      if (q) {
        const hay = `${p.title?.ar || ""} ${p.title?.fr || ""} ${p.description?.ar || ""} ${p.description?.fr || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (state.sort === "price-asc") list.sort((a, b) => a.price - b.price);
    else if (state.sort === "price-desc") list.sort((a, b) => b.price - a.price);
    else if (state.sort === "discount") list.sort((a, b) => getDiscountPct(b) - getDiscountPct(a));
    else if (state.sort === "rating") list.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    return list;
  }

  function renderProducts() {
    if (!$("productsGrid")) return;
    const list = getFilteredProducts();
    if ($("productsCount")) $("productsCount").textContent = t("productsFound", { n: list.length });
    if ($("emptyState")) $("emptyState").classList.toggle("hidden", list.length > 0);
    $("productsGrid").innerHTML = list
      .map((p) => {
        const pct = getDiscountPct(p);
        return `
        <article class="product-card" data-product-id="${escapeHtml(p.id)}">
          <div class="product-media" data-open="${escapeHtml(p.id)}">
            <img src="${escapeHtml(p.images?.[0] || "")}" alt="${escapeHtml(p.title?.[state.lang] || "")}" loading="lazy" />
            ${pct > 0 ? `<span class="product-badge">-${pct}%</span>` : ""}
            ${p.bestseller ? `<span class="product-badge-best">${escapeHtml(t("bestseller"))}</span>` : ""}
          </div>
          <div class="product-body">
            <span class="product-cat">${escapeHtml(getCategoryName(p.category))}</span>
            <h3 class="product-title" data-open="${escapeHtml(p.id)}">${escapeHtml(p.title?.[state.lang] || "")}</h3>
            <div class="product-rating"><span>★</span> ${Number(p.rating || 4.9).toFixed(1)} (${p.reviewsCount || 0})</div>
            <div class="product-price-row">
              <strong class="product-price">${escapeHtml(money(p.price))}</strong>
              ${p.oldPrice > p.price ? `<del class="product-old-price">${escapeHtml(money(p.oldPrice))}</del>` : ""}
            </div>
            <div class="product-actions">
              <button type="button" class="btn btn-primary btn-sm" data-open="${escapeHtml(p.id)}">${escapeHtml(t("orderNow"))}</button>
              <button type="button" class="btn btn-outline btn-sm" data-quick-add="${escapeHtml(p.id)}" aria-label="${escapeHtml(t("addToCart"))}">+</button>
            </div>
          </div>
        </article>`;
      })
      .join("");
  }

  function renderOffers() {
    if (!$("offersGrid")) return;
    const deals = state.products.filter((p) => (p.bundles && p.bundles.length > 1) || getDiscountPct(p) >= 20).slice(0, 3);
    $("offersGrid").innerHTML = deals
      .map((p) => {
        const bestBundle = p.bundles && p.bundles.length > 1 ? p.bundles[p.bundles.length - 1] : null;
        const label = bestBundle
          ? state.lang === "ar" ? bestBundle.labelAr : bestBundle.labelFr
          : `-${getDiscountPct(p)}%`;
        return `
        <article class="offer-card" data-open="${escapeHtml(p.id)}">
          <div class="offer-media">
            <img src="${escapeHtml(p.images?.[0] || "")}" alt="${escapeHtml(p.title?.[state.lang] || "")}" loading="lazy" />
          </div>
          <div class="offer-body">
            <span class="offer-tag">${escapeHtml(label)}</span>
            <h3>${escapeHtml(p.title?.[state.lang] || "")}</h3>
            <strong class="product-price">${escapeHtml(money(bestBundle ? bestBundle.price : p.price))}</strong>
            <span class="muted" style="font-size:.82rem;font-weight:700">${escapeHtml(t("offerAction"))} ←</span>
          </div>
        </article>`;
      })
      .join("");
  }

  function renderReviews() {
    if (!$("reviewsGrid")) return;
    $("reviewsGrid").innerHTML = (window.REVIEWS || [])
      .map((r) => {
        const wilaya = state.lang === "ar" ? r.wilayaAr : r.wilayaFr;
        const text = state.lang === "ar" ? r.textAr : r.textFr;
        const stars = "★".repeat(r.rating) + "☆".repeat(5 - r.rating);
        return `
        <article class="review-card">
          <div class="review-head">
            <div class="review-avatar">${escapeHtml((r.name || "").charAt(0))}</div>
            <div>
              <strong>${escapeHtml(r.name)}</strong>
              <div class="review-meta">${escapeHtml(wilaya)}</div>
            </div>
          </div>
          <div class="review-stars">${stars}</div>
          <p>${escapeHtml(text)}</p>
        </article>`;
      })
      .join("");
  }

  function renderFaqs() {
    if (!$("faqList")) return;
    $("faqList").innerHTML = (window.FAQS || [])
      .map((f, i) => {
        const q = state.lang === "ar" ? f.qAr : f.qFr;
        const a = state.lang === "ar" ? f.aAr : f.aFr;
        return `
        <div class="faq-item ${i === 0 ? "open" : ""}">
          <button type="button" class="faq-q" data-faq-idx="${i}">
            <span>${escapeHtml(q)}</span>
            <span>${i === 0 ? "−" : "+"}</span>
          </button>
          <div class="faq-a">${escapeHtml(a)}</div>
        </div>`;
      })
      .join("");
  }

  function openProductModal(productId) {
    const p = state.products.find((x) => x.id === productId);
    if (!p) return;
    state.modal = {
      product: p,
      color: p.colors && p.colors.length ? p.colors[0] : null,
      size: p.sizes && p.sizes.length ? p.sizes[0] : null,
      bundleIdx: p.bundles && p.bundles.length ? 0 : -1,
      qty: 1,
      coupon: null,
    };
    $("modalCouponInput").value = "";
    $("modalCouponMsg").classList.add("hidden");
    $("codFormError").classList.add("hidden");
    renderProductModalContent();
    $("productModal").classList.remove("hidden");
    document.body.style.overflow = "hidden";
    syncShippingFromApi(false);
    trackEvent("ViewContent", { content_ids: [p.id], content_name: p.title?.fr || p.title?.ar, value: p.price, currency: "DZD" });
  }

  function closeProductModal() {
    $("productModal").classList.add("hidden");
    document.body.style.overflow = "";
  }

  function renderProductModalContent() {
    const { product: p, color, size, bundleIdx, qty } = state.modal;
    const pct = getDiscountPct(p);

    $("modalMainImage").src = p.images?.[0] || "";
    $("modalMainImage").alt = p.title?.[state.lang] || "";
    $("modalDiscountBadge").textContent = `-${pct}%`;
    $("modalDiscountBadge").classList.toggle("hidden", pct <= 0);

    $("modalThumbs").innerHTML = (p.images || [])
      .map(
        (img, i) => `
      <button type="button" class="thumb-btn ${i === 0 ? "active" : ""}" data-thumb="${escapeHtml(img)}">
        <img src="${escapeHtml(img)}" alt="" />
      </button>`
      )
      .join("");

    const hl = (p.highlights && p.highlights[state.lang]) || [];
    $("modalHighlights").innerHTML = hl.map((h) => `<div class="highlight-item">${escapeHtml(h)}</div>`).join("");

    $("modalCategory").textContent = getCategoryName(p.category);
    $("modalStockBadge").textContent = p.stock <= 10 ? `${t("lowStock")} (${p.stock})` : t("inStock");
    $("modalTitle").textContent = p.title?.[state.lang] || "";
    $("modalRating").innerHTML = `<span>${"★".repeat(Math.round(p.rating || 5))}</span> ${Number(p.rating || 4.9).toFixed(1)} (${p.reviewsCount || 0})`;
    $("modalPrice").textContent = money(p.price);
    $("modalOldPrice").textContent = money(p.oldPrice);
    $("modalOldPrice").classList.toggle("hidden", !(p.oldPrice > p.price));
    $("modalDescription").textContent = p.description?.[state.lang] || "";

    const hasColors = p.colors && p.colors.length > 0;
    $("modalColorsGroup").classList.toggle("hidden", !hasColors);
    if (hasColors) {
      $("modalColors").innerHTML = p.colors
        .map(
          (c) => `
        <button type="button" class="color-swatch ${color && color.id === c.id ? "active" : ""}" data-color="${escapeHtml(c.id)}">
          <i style="background:${escapeHtml(c.hex)}"></i>${escapeHtml(c[state.lang] || c.ar)}
        </button>`
        )
        .join("");
    }

    const hasSizes = p.sizes && p.sizes.length > 0;
    $("modalSizesGroup").classList.toggle("hidden", !hasSizes);
    if (hasSizes) {
      $("modalSizes").innerHTML = p.sizes
        .map(
          (s) => `
        <button type="button" class="size-btn ${size === s ? "active" : ""}" data-size="${escapeHtml(s)}">${escapeHtml(s)}</button>`
        )
        .join("");
    }

    const hasBundles = p.bundles && p.bundles.length > 0;
    $("modalBundlesGroup").classList.toggle("hidden", !hasBundles);
    if (hasBundles) {
      $("modalBundles").innerHTML = p.bundles
        .map((b, i) => {
          const lbl = state.lang === "ar" ? b.labelAr : b.labelFr;
          const badge = state.lang === "ar" ? b.badgeAr : b.badgeFr;
          return `
          <div class="bundle-card ${bundleIdx === i ? "active" : ""}" data-bundle="${i}">
            <div>
              <strong>${escapeHtml(lbl)}${badge ? `<span class="bundle-badge">${escapeHtml(badge)}</span>` : ""}</strong>
              <small>${b.qty} × ${escapeHtml(money(Math.round(b.price / b.qty)))}</small>
            </div>
            <strong>${escapeHtml(money(b.price))}</strong>
          </div>`;
        })
        .join("");
    }

    $("orderQty").value = qty;

    const revs = p.reviews || [];
    $("modalReviews").innerHTML = revs.length
      ? revs
          .map(
            (r) => `
        <div class="mini-review">
          <strong>${escapeHtml(r.name)}</strong> <span class="muted">• ${escapeHtml(r.wilaya)}</span>
          <span style="color:var(--accent);margin-inline-start:.4rem">${"★".repeat(r.rating)}</span>
          <p style="margin:.2rem 0 0">${escapeHtml(r.text)}</p>
        </div>`
          )
          .join("")
      : "";

    updateModalSummary();
  }

  function getModalPricing() {
    const { product: p, bundleIdx, qty, coupon } = state.modal;
    const bundle = bundleIdx >= 0 && p.bundles && p.bundles[bundleIdx] ? p.bundles[bundleIdx] : null;
    const subtotal = bundle ? bundle.price : p.price * qty;
    const effectiveQty = bundle ? bundle.qty : qty;
    const discount = calcCouponDiscount(coupon, subtotal);
    const afterDiscount = Math.max(0, subtotal - discount);
    const wilayaObj = findWilaya($("orderWilaya")?.value);
    const deliveryInput = document.querySelector('input[name="deliveryType"]:checked');
    const deliveryType = deliveryInput ? deliveryInput.value : "home";
    const forceFree = Boolean((bundle && bundle.freeShip) || (coupon && coupon.type === "freeship"));
    const shipping = computeShipping(afterDiscount, wilayaObj, deliveryType, forceFree);
    const total = afterDiscount + (shipping || 0);
    return { subtotal, effectiveQty, discount, afterDiscount, wilayaObj, deliveryType, shipping, total, forceFree };
  }

  function updateModalSummary() {
    if (!state.modal.product) return;
    const pr = getModalPricing();
    const isFree = pr.forceFree || (CFG.freeShippingThreshold > 0 && pr.afterDiscount >= CFG.freeShippingThreshold);
    const code = pr.wilayaObj ? String(pr.wilayaObj.code).padStart(2, "0") : "";
    const feeObj = code ? window.SHIPPING_FEES?.[code] : null;
    const homeFee = feeObj?.home ?? pr.wilayaObj?.home ?? 0;
    const deskFee = feeObj?.stop_desk ?? pr.wilayaObj?.stop_desk ?? pr.wilayaObj?.desk ?? 0;

    if ($("homePriceLabel")) {
      $("homePriceLabel").textContent = pr.wilayaObj ? (isFree ? t("free") : money(homeFee)) : "—";
    }
    if ($("deskPriceLabel")) {
      $("deskPriceLabel").textContent = pr.wilayaObj ? (isFree ? t("free") : money(deskFee)) : "—";
    }

    if ($("summarySubtotal")) $("summarySubtotal").textContent = money(pr.subtotal);
    if ($("summaryDiscountRow")) $("summaryDiscountRow").classList.toggle("hidden", pr.discount <= 0);
    if ($("summaryDiscount")) $("summaryDiscount").textContent = `-${money(pr.discount)}`;
    if ($("summaryShipping")) {
      $("summaryShipping").textContent =
        pr.shipping === null ? t("chooseWilayaMsg") : pr.shipping === 0 ? t("free") : money(pr.shipping);
    }
    if ($("summaryTotal")) $("summaryTotal").textContent = money(pr.total);
    if ($("stickyPrice")) $("stickyPrice").textContent = money(pr.total);
  }

  function addToCart(product, qty = 1, color = null, size = null, customTotal = null) {
    const colorText = color ? (color[state.lang] || color.ar || "") : "";
    const sizeText = size || "";
    const key = `${product.id}|${color ? color.id : ""}|${sizeText}`;
    const unitPrice = customTotal ? Math.round(customTotal / qty) : product.price;
    const existing = state.cart.find((item) => item.key === key);
    if (existing) {
      existing.qty = Math.min(20, existing.qty + qty);
      existing.unitPrice = unitPrice;
    } else {
      state.cart.push({
        key,
        id: product.id,
        titleAr: product.title?.ar || product.id,
        titleFr: product.title?.fr || product.title?.ar || product.id,
        img: product.images?.[0] || "",
        unitPrice,
        qty,
        color: colorText,
        size: sizeText,
      });
    }
    saveJSON(KEYS.CART, state.cart);
    updateCartUI();
    showToast(t("addedToCart"));
    trackEvent("AddToCart", { content_ids: [product.id], value: unitPrice * qty, currency: "DZD" });
  }

  function updateCartUI() {
    const count = state.cart.reduce((s, i) => s + i.qty, 0);
    if ($("cartCount")) $("cartCount").textContent = count;

    if (!state.cart.length) {
      if ($("cartItems")) $("cartItems").innerHTML = `<div class="cart-empty">${escapeHtml(t("cartEmpty"))}</div>`;
      if ($("cartCheckoutBtn")) $("cartCheckoutBtn").disabled = true;
    } else {
      if ($("cartCheckoutBtn")) $("cartCheckoutBtn").disabled = false;
      if ($("cartItems")) {
        $("cartItems").innerHTML = state.cart
          .map((item) => {
            const title = state.lang === "ar" ? item.titleAr : item.titleFr;
            const meta = [item.color, item.size].filter(Boolean).join(" • ");
            return `
            <div class="cart-item">
              <img class="cart-item-img" src="${escapeHtml(item.img)}" alt="" />
              <div class="cart-item-info">
                <strong>${escapeHtml(title)}</strong>
                ${meta ? `<small>${escapeHtml(meta)}</small>` : ""}
                <div style="color:var(--primary-dark);font-weight:800;font-size:.86rem">${escapeHtml(money(item.unitPrice * item.qty))}</div>
                <div class="cart-item-actions">
                  <div class="cart-qty">
                    <button type="button" data-cart-dec="${escapeHtml(item.key)}">−</button>
                    <span>${item.qty}</span>
                    <button type="button" data-cart-inc="${escapeHtml(item.key)}">+</button>
                  </div>
                  <button type="button" class="cart-remove" data-cart-del="${escapeHtml(item.key)}">${escapeHtml(t("remove"))}</button>
                </div>
              </div>
            </div>`;
          })
          .join("");
      }
    }

    const subtotal = state.cart.reduce((s, i) => s + i.unitPrice * i.qty, 0);
    const discount = calcCouponDiscount(state.cartCoupon, subtotal);
    const total = Math.max(0, subtotal - discount);
    if ($("cartSubtotal")) $("cartSubtotal").textContent = money(subtotal);
    if ($("cartDiscountRow")) $("cartDiscountRow").classList.toggle("hidden", discount <= 0);
    if ($("cartDiscount")) $("cartDiscount").textContent = `-${money(discount)}`;
    if ($("cartTotal")) $("cartTotal").textContent = money(total);
  }

  function openCart() {
    $("cartBackdrop").classList.remove("hidden");
    $("cartDrawer").classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function closeCart() {
    $("cartBackdrop").classList.add("hidden");
    $("cartDrawer").classList.add("hidden");
    document.body.style.overflow = "";
  }

  function getCartCheckoutPricing() {
    const subtotal = state.cart.reduce((s, i) => s + i.unitPrice * i.qty, 0);
    const discount = calcCouponDiscount(state.cartCoupon, subtotal);
    const afterDiscount = Math.max(0, subtotal - discount);
    const wilayaObj = findWilaya($("cartWilaya")?.value);
    const deliveryInput = document.querySelector('input[name="cartDelivery"]:checked');
    const deliveryType = deliveryInput ? deliveryInput.value : "home";
    const forceFree = Boolean(state.cartCoupon && state.cartCoupon.type === "freeship");
    const shipping = computeShipping(afterDiscount, wilayaObj, deliveryType, forceFree);
    const total = afterDiscount + (shipping || 0);
    return { subtotal, discount, afterDiscount, wilayaObj, deliveryType, shipping, total, forceFree };
  }

  function updateCartCheckoutSummary() {
    const pr = getCartCheckoutPricing();
    const isFree = pr.forceFree || (CFG.freeShippingThreshold > 0 && pr.afterDiscount >= CFG.freeShippingThreshold);
    const code = pr.wilayaObj ? String(pr.wilayaObj.code).padStart(2, "0") : "";
    const feeObj = code ? window.SHIPPING_FEES?.[code] : null;
    const homeFee = feeObj?.home ?? pr.wilayaObj?.home ?? 0;
    const deskFee = feeObj?.stop_desk ?? pr.wilayaObj?.stop_desk ?? pr.wilayaObj?.desk ?? 0;

    if ($("cartHomePrice")) {
      $("cartHomePrice").textContent = pr.wilayaObj ? (isFree ? t("free") : money(homeFee)) : "—";
    }
    if ($("cartDeskPrice")) {
      $("cartDeskPrice").textContent = pr.wilayaObj ? (isFree ? t("free") : money(deskFee)) : "—";
    }

    if ($("cartOrderSummary")) {
      $("cartOrderSummary").innerHTML = `
        <div class="summary-line"><span>${escapeHtml(t("subtotal"))}</span><span>${escapeHtml(money(pr.subtotal))}</span></div>
        ${pr.discount > 0 ? `<div class="summary-line discount"><span>${escapeHtml(t("discount"))}</span><span>-${escapeHtml(money(pr.discount))}</span></div>` : ""}
        <div class="summary-line"><span>${escapeHtml(t("shipping"))}</span><span>${escapeHtml(pr.shipping === null ? t("chooseWilayaMsg") : pr.shipping === 0 ? t("free") : money(pr.shipping))}</span></div>
        <div class="summary-line total"><strong>${escapeHtml(t("total"))}</strong><strong>${escapeHtml(money(pr.total))}</strong></div>`;
    }
  }

  async function finalizeOrder(order) {
    state.orders.unshift(order);
    saveJSON(KEYS.ORDERS, state.orders);
    localStorage.setItem(KEYS.LAST_ORDER, String(Date.now()));

    try {
      await sendOrderToD1(order);
    } catch (err) {
      showToast(`تم حفظ الطلب محلياً (${err && err.message ? err.message : "خطأ في الاتصال"})`);
    }

    sendToGoogleSheets(order);
    trackEvent("Purchase", { value: order.total, currency: "DZD", content_name: order.id });

    const itemsLines = order.items
      .map((i) => `- ${i.title} (x${i.qty})${i.variant ? ` [${i.variant}]` : ""}: ${i.price} DZD`)
      .join("\n");
    const waMsg = [
      `🛍️ ${CFG.brandName || "Chic & Elegance"} - #${order.id}`,
      `👤 ${order.customer.name}`,
      `📞 ${order.customer.phone}`,
      `📍 ${order.customer.wilayaCode} - ${order.customer.wilayaName} / ${order.customer.commune}`,
      `🚚 ${order.deliveryType === "desk" ? "Stop Desk" : "Domicile"}`,
      "",
      itemsLines,
      `💰 ${order.total} DZD`,
    ].join("\n");

    $("successOrderId").textContent = order.id;
    $("successSummary").innerHTML = `
      <div class="summary-line"><span>${escapeHtml(t("fullName").replace(" *", ""))}</span><strong>${escapeHtml(order.customer.name)}</strong></div>
      <div class="summary-line"><span>${escapeHtml(t("wilaya").replace(" *", ""))}</span><span>${escapeHtml(order.customer.wilayaCode)} - ${escapeHtml(order.customer.wilayaName)}</span></div>
      <div class="summary-line total"><strong>${escapeHtml(t("total"))}</strong><strong>${escapeHtml(money(order.total))}</strong></div>`;
    $("successWhatsappBtn").href = buildWhatsappUrl(waMsg);
    $("successModal").classList.remove("hidden");
  }

  function validateCustomer(name, phone, wilayaCode, commune, errEl) {
    const cd = checkCooldown();
    if (cd > 0) {
      errEl.textContent = t("errCooldown", { s: cd });
      errEl.classList.remove("hidden");
      return false;
    }
    if (name.length < 3) {
      errEl.textContent = t("errName");
      errEl.classList.remove("hidden");
      return false;
    }
    if (!isValidDzPhone(phone)) {
      errEl.textContent = t("errPhone");
      errEl.classList.remove("hidden");
      return false;
    }
    if (!wilayaCode) {
      errEl.textContent = t("errWilaya");
      errEl.classList.remove("hidden");
      return false;
    }
    if (commune.length < 2) {
      errEl.textContent = t("errCommune");
      errEl.classList.remove("hidden");
      return false;
    }
    errEl.classList.add("hidden");
    return true;
  }

  function genOrderId() {
    return `DZ-${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 90 + 10)}`;
  }

  function renderOrdersHistory() {
    if (!state.orders.length) {
      $("ordersList").innerHTML = `<div class="cart-empty">${escapeHtml(t("noOrders"))}</div>`;
      return;
    }
    $("ordersList").innerHTML = state.orders
      .map(
        (o) => `
      <div class="order-card">
        <div class="order-card-head">
          <strong dir="ltr">${escapeHtml(o.id)}</strong>
          <span class="order-status">${escapeHtml(o.status || t("statusNew"))}</span>
        </div>
        <div class="muted" style="font-size:.78rem">${escapeHtml(o.createdAt)} • ${escapeHtml(o.customer.wilayaName)}</div>
        <div style="margin:.35rem 0">${o.items.map((i) => `${escapeHtml(i.title)} ×${i.qty}`).join("، ")}</div>
        <strong style="color:var(--primary-dark)">${escapeHtml(money(o.total))}</strong>
      </div>`
      )
      .join("");
  }

  function bindEvents() {
    $("langToggle")?.addEventListener("click", () => {
      state.lang = state.lang === "ar" ? "fr" : "ar";
      localStorage.setItem(KEYS.LANG, state.lang);
      applyLanguage();
    });

    $("searchInput")?.addEventListener("input", (e) => {
      state.search = e.target.value;
      $("searchClear")?.classList.toggle("hidden", !state.search);
      renderProducts();
    });
    $("searchClear")?.addEventListener("click", () => {
      state.search = "";
      if ($("searchInput")) $("searchInput").value = "";
      $("searchClear")?.classList.add("hidden");
      renderProducts();
    });

    $("categoriesList")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cat]");
      if (!btn) return;
      state.category = btn.dataset.cat;
      renderCategories();
      renderProducts();
    });

    $("quickFilters")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-filter]");
      if (!btn) return;
      state.quickFilter = btn.dataset.filter;
      document.querySelectorAll("#quickFilters .chip").forEach((c) => c.classList.toggle("active", c === btn));
      renderProducts();
    });

    $("sortSelect")?.addEventListener("change", (e) => {
      state.sort = e.target.value;
      renderProducts();
    });

    $("resetFiltersBtn")?.addEventListener("click", () => {
      state.category = "all";
      state.quickFilter = "all";
      state.search = "";
      if ($("searchInput")) $("searchInput").value = "";
      $("searchClear")?.classList.add("hidden");
      document.querySelectorAll("#quickFilters .chip").forEach((c) => c.classList.toggle("active", c.dataset.filter === "all"));
      renderCategories();
      renderProducts();
    });

    document.addEventListener("click", (e) => {
      const openBtn = e.target.closest("[data-open]");
      if (openBtn) {
        openProductModal(openBtn.dataset.open);
        return;
      }
      const quickAdd = e.target.closest("[data-quick-add]");
      if (quickAdd) {
        const p = state.products.find((x) => x.id === quickAdd.dataset.quickAdd);
        if (p) addToCart(p, 1, p.colors?.[0] || null, p.sizes?.[0] || null);
        return;
      }
      const faqBtn = e.target.closest("[data-faq-idx]");
      if (faqBtn) {
        const item = faqBtn.closest(".faq-item");
        const isOpen = item.classList.toggle("open");
        faqBtn.lastElementChild.textContent = isOpen ? "−" : "+";
      }
    });

    $("closeProductModal")?.addEventListener("click", closeProductModal);
    $("productModal")?.addEventListener("click", (e) => {
      if (e.target === $("productModal")) closeProductModal();
    });

    $("modalThumbs")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-thumb]");
      if (!btn) return;
      $("modalMainImage").src = btn.dataset.thumb;
      document.querySelectorAll("#modalThumbs .thumb-btn").forEach((tBtn) => tBtn.classList.toggle("active", tBtn === btn));
    });

    $("modalColors")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-color]");
      if (!btn) return;
      const c = state.modal.product.colors.find((x) => x.id === btn.dataset.color);
      if (c) {
        state.modal.color = c;
        renderProductModalContent();
      }
    });

    $("modalSizes")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-size]");
      if (!btn) return;
      state.modal.size = btn.dataset.size;
      renderProductModalContent();
    });

    $("modalBundles")?.addEventListener("click", (e) => {
      const card = e.target.closest("[data-bundle]");
      if (!card) return;
      const idx = Number(card.dataset.bundle);
      const b = state.modal.product.bundles[idx];
      if (!b) return;
      state.modal.bundleIdx = idx;
      state.modal.qty = b.qty;
      renderProductModalContent();
    });

    $("qtyMinus")?.addEventListener("click", () => {
      if (state.modal.qty > 1) {
        state.modal.qty -= 1;
        state.modal.bundleIdx = -1;
        renderProductModalContent();
      }
    });
    $("qtyPlus")?.addEventListener("click", () => {
      if (state.modal.qty < 20) {
        state.modal.qty += 1;
        state.modal.bundleIdx = -1;
        renderProductModalContent();
      }
    });

    $("orderWilaya")?.addEventListener("change", updateModalSummary);
    document.querySelectorAll('input[name="deliveryType"]').forEach((r) => r.addEventListener("change", updateModalSummary));

    $("applyModalCoupon")?.addEventListener("click", () => {
      const coupon = findCoupon($("modalCouponInput").value);
      const msgEl = $("modalCouponMsg");
      msgEl.classList.remove("hidden", "ok", "err");
      if (!coupon) {
        state.modal.coupon = null;
        msgEl.textContent = t("couponInvalid");
        msgEl.classList.add("err");
      } else {
        state.modal.coupon = coupon;
        msgEl.textContent = `${t("couponApplied")} (${state.lang === "ar" ? coupon.labelAr : coupon.labelFr})`;
        msgEl.classList.add("ok");
      }
      updateModalSummary();
    });

    $("stickyOrderBtn")?.addEventListener("click", () => {
      $("codOrderForm")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    $("modalAddToCartBtn")?.addEventListener("click", () => {
      const pr = getModalPricing();
      addToCart(state.modal.product, pr.effectiveQty, state.modal.color, state.modal.size, pr.subtotal);
      closeProductModal();
      openCart();
    });

    $("codOrderForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = $("orderName").value.trim();
      const phone = normalizePhone($("orderPhone").value);
      const wilayaCode = $("orderWilaya").value;
      const commune = $("orderCommune").value.trim();
      if (!validateCustomer(name, phone, wilayaCode, commune, $("codFormError"))) return;

      const pr = getModalPricing();
      const p = state.modal.product;
      const variant = [state.modal.color ? (state.modal.color[state.lang] || state.modal.color.ar) : "", state.modal.size || ""].filter(Boolean).join(" / ");
      const order = {
        id: genOrderId(),
        createdAt: new Date().toLocaleString("fr-DZ"),
        status: "جديد",
        customer: { name, phone, wilayaCode, wilayaName: pr.wilayaObj[state.lang] || pr.wilayaObj.ar, commune },
        deliveryType: pr.deliveryType,
        coupon: state.modal.coupon ? state.modal.coupon.code : "",
        items: [{ id: p.id, title: p.title?.[state.lang] || p.title?.ar || p.id, variant, qty: pr.effectiveQty, price: pr.subtotal }],
        subtotal: pr.subtotal,
        discount: pr.discount,
        shipping: pr.shipping || 0,
        total: pr.total,
      };
      $("codOrderForm").reset();
      closeProductModal();
      await finalizeOrder(order);
    });

    $("cartBtn")?.addEventListener("click", openCart);
    $("closeCartBtn")?.addEventListener("click", closeCart);
    $("cartBackdrop")?.addEventListener("click", closeCart);

    $("cartItems")?.addEventListener("click", (e) => {
      const inc = e.target.closest("[data-cart-inc]");
      const dec = e.target.closest("[data-cart-dec]");
      const del = e.target.closest("[data-cart-del]");
      if (inc) {
        const it = state.cart.find((x) => x.key === inc.dataset.cartInc);
        if (it && it.qty < 20) it.qty += 1;
      } else if (dec) {
        const it = state.cart.find((x) => x.key === dec.dataset.cartDec);
        if (it) {
          it.qty -= 1;
          if (it.qty <= 0) state.cart = state.cart.filter((x) => x.key !== it.key);
        }
      } else if (del) {
        state.cart = state.cart.filter((x) => x.key !== del.dataset.cartDel);
      } else {
        return;
      }
      saveJSON(KEYS.CART, state.cart);
      updateCartUI();
    });

    $("applyCartCoupon")?.addEventListener("click", () => {
      const coupon = findCoupon($("cartCouponInput").value);
      const msgEl = $("cartCouponMsg");
      msgEl.classList.remove("hidden", "ok", "err");
      if (!coupon) {
        state.cartCoupon = null;
        msgEl.textContent = t("couponInvalid");
        msgEl.classList.add("err");
      } else {
        state.cartCoupon = coupon;
        msgEl.textContent = `${t("couponApplied")} (${state.lang === "ar" ? coupon.labelAr : coupon.labelFr})`;
        msgEl.classList.add("ok");
      }
      updateCartUI();
    });

    $("cartCheckoutBtn")?.addEventListener("click", () => {
      if (!state.cart.length) return;
      closeCart();
      $("cartFormError").classList.add("hidden");
      updateCartCheckoutSummary();
      $("cartCheckoutModal").classList.remove("hidden");
      document.body.style.overflow = "hidden";
      syncShippingFromApi(false);
    });

    $("closeCartCheckout")?.addEventListener("click", () => {
      $("cartCheckoutModal").classList.add("hidden");
      document.body.style.overflow = "";
    });
    $("cartWilaya")?.addEventListener("change", updateCartCheckoutSummary);
    document.querySelectorAll('input[name="cartDelivery"]').forEach((r) => r.addEventListener("change", updateCartCheckoutSummary));

    $("cartCodForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = $("cartName").value.trim();
      const phone = normalizePhone($("cartPhone").value);
      const wilayaCode = $("cartWilaya").value;
      const commune = $("cartCommune").value.trim();
      if (!validateCustomer(name, phone, wilayaCode, commune, $("cartFormError"))) return;

      const pr = getCartCheckoutPricing();
      const order = {
        id: genOrderId(),
        createdAt: new Date().toLocaleString("fr-DZ"),
        status: "جديد",
        customer: { name, phone, wilayaCode, wilayaName: pr.wilayaObj[state.lang] || pr.wilayaObj.ar, commune },
        deliveryType: pr.deliveryType,
        coupon: state.cartCoupon ? state.cartCoupon.code : "",
        items: state.cart.map((i) => ({
          id: i.id,
          title: state.lang === "ar" ? i.titleAr : i.titleFr,
          variant: [i.color, i.size].filter(Boolean).join(" / "),
          qty: i.qty,
          price: i.unitPrice * i.qty,
        })),
        subtotal: pr.subtotal,
        discount: pr.discount,
        shipping: pr.shipping || 0,
        total: pr.total,
      };
      state.cart = [];
      state.cartCoupon = null;
      saveJSON(KEYS.CART, state.cart);
      updateCartUI();
      $("cartCodForm").reset();
      $("cartCheckoutModal").classList.add("hidden");
      await finalizeOrder(order);
    });

    $("closeSuccessModal")?.addEventListener("click", () => {
      $("successModal").classList.add("hidden");
      document.body.style.overflow = "";
    });

    $("ordersBtn")?.addEventListener("click", () => {
      renderOrdersHistory();
      $("ordersModal").classList.remove("hidden");
      document.body.style.overflow = "hidden";
    });
    $("closeOrdersModal")?.addEventListener("click", () => {
      $("ordersModal").classList.add("hidden");
      document.body.style.overflow = "";
    });
    $("ordersModal")?.addEventListener("click", (e) => {
      if (e.target === $("ordersModal")) {
        $("ordersModal").classList.add("hidden");
        document.body.style.overflow = "";
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      closeProductModal();
      closeCart();
      $("cartCheckoutModal")?.classList.add("hidden");
      $("successModal")?.classList.add("hidden");
      $("ordersModal")?.classList.add("hidden");
      document.body.style.overflow = "";
    });
  }

  initPixels();
  applyLanguage();
  bindEvents();
  loadCategoriesFromApi();
  loadProductsFromApi(true);
  syncShippingFromApi(false);
  startLiveSync();
})();