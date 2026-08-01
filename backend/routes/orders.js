const express = require('express');
const store = require('../db/store');
const asyncHandler = require('../utils/asyncHandler');
const { authenticateToken, requireAdmin, ADMIN_ROLES } = require('../middleware/auth');
const { notify, NOTIFICATION_TYPES } = require('../utils/notify');

const router = express.Router();

// Sifariş statusu dəyişəndə müştəriyə göndəriləcək bildiriş mətnləri
const STATUS_NOTIFICATIONS = {
  'qəbul edildi': {
    type: NOTIFICATION_TYPES.PAYMENT_CONFIRMED,
    title: 'Ödəniş təsdiqləndi',
    message: (code) => `${code} nömrəli sifarişinizin ödənişi təsdiqləndi, sifariş emala başladı.`
  },
  'hazırlanır': {
    type: NOTIFICATION_TYPES.GENERAL,
    title: 'Sifariş hazırlanır',
    message: (code) => `${code} nömrəli sifarişiniz hazırlanmağa başladı.`
  },
  'qablaşdırılır': {
    type: NOTIFICATION_TYPES.ORDER_READY,
    title: 'Sifariş hazırdır',
    message: (code) => `${code} nömrəli sifarişiniz hazırdır və qablaşdırılır.`
  },
  'kuryerə verildi': {
    type: NOTIFICATION_TYPES.ORDER_SHIPPED,
    title: 'Sifariş göndərildi',
    message: (code) => `${code} nömrəli sifarişiniz kuryerə verildi.`
  },
  'yoldadır': {
    type: NOTIFICATION_TYPES.ORDER_SHIPPED,
    title: 'Sifariş yoldadır',
    message: (code) => `${code} nömrəli sifarişiniz yoldadır.`
  },
  'çatdırıldı': {
    type: NOTIFICATION_TYPES.ORDER_DELIVERED,
    title: 'Sifariş çatdırıldı',
    message: (code) => `${code} nömrəli sifarişiniz uğurla çatdırıldı. Bizi seçdiyiniz üçün təşəkkürlər!`
  }
};

const VALID_STATUSES = ['qəbul edildi', 'hazırlanır', 'qablaşdırılır', 'kuryerə verildi', 'yoldadır', 'çatdırıldı'];
// Yalnız kartdan-karta (bank köçürməsi) ödəniş üsulu aktivdir.
const VALID_PAYMENT_METHODS = ['kartdan_karta'];

// Kartdan-karta (bank köçürməsi) seçiləndə sifariş bu statusda gözləyir -
// admin ödənişi təsdiqləyənə qədər emala başlamır, stokdan məhsul çıxılmır
// və maliyyə hesabatına daxil olunmur.
const PENDING_TRANSFER_STATUS = 'ödəniş gözlənilir';

// Sifariş ləğvi
const CANCELLED_STATUS = 'ləğv edildi';
// Müştəri sifarişi yalnız verdikdən sonra bu müddət ərzində özü ləğv edə bilər
const CUSTOMER_CANCEL_WINDOW_MS = 15 * 60 * 1000;

// Tam çatdırılma ünvanı forması sahələri (hamısı məcburidir)
const REQUIRED_ADDRESS_FIELDS = ['first_name', 'last_name', 'phone', 'city', 'district', 'street_address', 'postal_code'];
const OPTIONAL_ADDRESS_FIELDS = [];
const ADDRESS_FIELD_LABELS = {
  first_name: 'Ad',
  last_name: 'Soyad',
  phone: 'Telefon nömrəsi',
  city: 'Şəhər',
  district: 'Rayon',
  street_address: 'Küçə və ünvan',
  postal_code: 'Poçt indeksi'
};

function normalizeAddress(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const missing = REQUIRED_ADDRESS_FIELDS.filter((f) => !String(raw[f] || '').trim());
  if (missing.length > 0) {
    const labels = missing.map((f) => ADDRESS_FIELD_LABELS[f]).join(', ');
    return { error: `Çatdırılma ünvanında bu sahələr mütləqdir: ${labels}.` };
  }
  const postalCode = String(raw.postal_code || '').trim().toUpperCase();
  if (!/^AZ\d{4}$/.test(postalCode)) {
    return { error: 'Poçt indeksi düzgün formatda deyil (məsələn: AZ1000).' };
  }
  const address = {};
  [...REQUIRED_ADDRESS_FIELDS, ...OPTIONAL_ADDRESS_FIELDS].forEach((f) => {
    address[f] = f === 'postal_code' ? postalCode : String(raw[f] || '').trim();
  });
  return { address };
}

function computeStatus(stock_quantity, currentStatus) {
  if (currentStatus === 'archived') return 'archived';
  return Number(stock_quantity) <= 0 ? 'out_of_stock' : 'active';
}

// Sifariş yaradılarkən (kart/nağd) stokdan məhsulları çıxarır.
async function deductStockForItems(resolvedItems) {
  for (const { product, quantity } of resolvedItems) {
    const newStock = product.stock_quantity - quantity;
    await store.update('products', product.id, {
      stock_quantity: newStock,
      status: computeStatus(newStock, product.status)
    });
  }
}

// Kartdan-karta ödənişi admin təsdiqlədikdə, mövcud sifariş sətirlərinə görə stoku çıxarır.
async function deductStockForOrder(orderId) {
  const items = await store.where('order_items', (i) => i.order_id === orderId);
  for (const i of items) {
    const product = await store.find('products', i.product_id);
    if (product) {
      const newStock = product.stock_quantity - i.quantity;
      await store.update('products', product.id, {
        stock_quantity: newStock,
        status: computeStatus(newStock, product.status)
      });
    }
  }
}

// Sifariş ləğv olunduqda, əvvəlcədən stokdan çıxılmış məhsulları geri qaytarır.
async function restoreStockForOrder(orderId) {
  const items = await store.where('order_items', (i) => i.order_id === orderId);
  for (const i of items) {
    const product = await store.find('products', i.product_id);
    if (product) {
      const newStock = product.stock_quantity + i.quantity;
      await store.update('products', product.id, {
        stock_quantity: newStock,
        status: computeStatus(newStock, product.status)
      });
    }
  }
}

// Hər sifariş üçün unikal, insan-oxunaqlı kod yaradır (məs. TRD-20260724-00007)
function generateOrderCode(order) {
  const d = new Date(order.created_at || Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `TRD-${y}${m}${day}-${String(order.id).padStart(5, '0')}`;
}

async function attachItemsAndHistory(order) {
  let ord = order;
  // Köhnə sifarişlərdə kod ola bilməz - ilk dəfə görəndə yaradıb bazaya yazırıq
  if (!ord.code) {
    const code = generateOrderCode(ord);
    ord = (await store.update('orders', ord.id, { code })) || { ...ord, code };
  }
  const items = await store.where('order_items', (i) => i.order_id === ord.id);
  const itemsWithProduct = [];
  for (const i of items) {
    const product = await store.find('products', i.product_id);
    itemsWithProduct.push({ ...i, product_name: product ? product.name : '(silinmiş məhsul)' });
  }
  const history = (await store.where('order_status_history', (h) => h.order_id === ord.id))
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  return { ...ord, items: itemsWithProduct, history };
}

// POST /api/orders - sifariş yaratmaq (müştəri)
router.post('/', authenticateToken, asyncHandler(async (req, res) => {
  const { items, promo_code, payment_method, delivery_address } = req.body; // items: [{product_id, quantity}]
  if (!items || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Səbət boşdur.' });
  }
  if (!VALID_PAYMENT_METHODS.includes(payment_method)) {
    return res.status(400).json({
      error: `Ödəniş üsulu tələb olunur: ${VALID_PAYMENT_METHODS.join(' və ya ')}.`
    });
  }
  const addressResult = normalizeAddress(delivery_address);
  if (addressResult.error) {
    return res.status(400).json({ error: addressResult.error });
  }

  // Stok yoxlanışı
  const resolvedItems = [];
  for (const it of items) {
    const product = await store.find('products', it.product_id);
    if (!product) return res.status(404).json({ error: `Məhsul tapılmadı (id: ${it.product_id}).` });
    if (product.status === 'out_of_stock' || product.stock_quantity < it.quantity) {
      return res.status(400).json({ error: `"${product.name}" üçün kifayət qədər stok yoxdur.` });
    }
    resolvedItems.push({ product, quantity: it.quantity });
  }

  // Ümumi qiymət (məhsulun öz endirimi ilə)
  let total = 0;
  for (const { product, quantity } of resolvedItems) {
    const finalPrice = +(product.price - (product.price * (product.discount_percent || 0)) / 100).toFixed(2);
    total += finalPrice * quantity;
  }

  // Promokod tətbiqi
  let promo = null;
  if (promo_code) {
    const matches = await store.where('promo_codes', (p) => p.code === promo_code.toUpperCase());
    promo = matches[0] || null;
    if (promo) {
      const now = new Date();
      const expired = promo.valid_until && new Date(promo.valid_until) < now;
      const overLimit = promo.usage_limit !== null && promo.used_count >= promo.usage_limit;
      if (!expired && !overLimit) {
        total = +(total - (total * promo.discount_percent) / 100).toFixed(2);
      } else {
        promo = null;
      }
    }
  }

  total = +total.toFixed(2);

  // ---- Ödəniş emalı ----
  // Kartdan-karta (bank köçürməsi): admin ödənişi qəbul edib təsdiqləyənə qədər sifariş
  // "ödəniş gözlənilir" statusunda qalır - bu mərhələdə emal başlamır, stokdan məhsul
  // çıxılmır və maliyyə hesabatına daxil olunmur.
  let payment_status = 'gözləyir';
  let payment_transaction_id = null;
  let orderStatus = PENDING_TRANSFER_STATUS;
  let stockDeducted = false;

  // Sifarişi yarat
  let order = await store.insert('orders', {
    user_id: req.user.id,
    total_price: total,
    promo_code_id: promo ? promo.id : null,
    status: orderStatus,
    payment_method,
    payment_status,
    payment_transaction_id,
    stock_deducted: stockDeducted,
    delivery_address: addressResult.address,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  });

  // Sifariş kodu (id yarandıqdan sonra hesablanır, çünki koda daxildir)
  order = await store.update('orders', order.id, { code: generateOrderCode(order) });

  // Sifariş sətirlərini yarat (hər zaman) + stoku azalt (yalnız stockDeducted true olduqda)
  for (const { product, quantity } of resolvedItems) {
    await store.insert('order_items', {
      order_id: order.id,
      product_id: product.id,
      quantity,
      price_at_purchase: product.price
    });
  }
  if (stockDeducted) {
    await deductStockForItems(resolvedItems);
  }

  // Promokod istifadə sayını artır
  if (promo) {
    await store.update('promo_codes', promo.id, { used_count: (promo.used_count || 0) + 1 });
  }

  // İlk status tarixçəsi
  await store.insert('order_status_history', {
    order_id: order.id,
    status: orderStatus,
    note: 'Sifariş qeydə alındı, kartdan-karta ödənişi gözlənilir.',
    created_at: new Date().toISOString()
  });

  await notify(
    order.user_id,
    NOTIFICATION_TYPES.ORDER_CREATED,
    'Sifariş yaradıldı',
    `${order.code} nömrəli sifarişiniz uğurla qeydə alındı.`,
    { order_id: order.id }
  );

  res.status(201).json(await attachItemsAndHistory(order));
}));

// GET /api/orders - müştəri öz sifarişlərini, admin hamısını görür
router.get('/', authenticateToken, asyncHandler(async (req, res) => {
  let orders = await store.all('orders');
  if (!ADMIN_ROLES.includes(req.user.role)) {
    orders = orders.filter((o) => o.user_id === req.user.id);
  }
  orders = orders.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const result = [];
  for (const o of orders) {
    result.push(await attachItemsAndHistory(o));
  }
  res.json(result);
}));

// GET /api/orders/:id
router.get('/:id', authenticateToken, asyncHandler(async (req, res) => {
  const order = await store.find('orders', req.params.id);
  if (!order) return res.status(404).json({ error: 'Sifariş tapılmadı.' });
  if (!ADMIN_ROLES.includes(req.user.role) && order.user_id !== req.user.id) {
    return res.status(403).json({ error: 'Bu sifarişə baxmaq icazəniz yoxdur.' });
  }
  res.json(await attachItemsAndHistory(order));
}));

/**
 * GET /api/orders/:id/status
 * Yüngül "polling" endpoint-i - müştəri panelindəki
 * Sifariş İzləmə modulu bunu hər bir neçə saniyədən bir çağırır.
 */
router.get('/:id/status', authenticateToken, asyncHandler(async (req, res) => {
  const order = await store.find('orders', req.params.id);
  if (!order) return res.status(404).json({ error: 'Sifariş tapılmadı.' });
  if (!ADMIN_ROLES.includes(req.user.role) && order.user_id !== req.user.id) {
    return res.status(403).json({ error: 'İcazə yoxdur.' });
  }
  const history = (await store.where('order_status_history', (h) => h.order_id === order.id))
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  res.json({
    id: order.id,
    status: order.status,
    updated_at: order.updated_at,
    cancelled_by: order.cancelled_by || null,
    cancellation_reason: order.cancellation_reason || null,
    history
  });
}));

/**
 * PATCH /api/orders/:id/cancel
 * Sifarişi ləğv edir. Həm müştəri özü, həm də admin ləğv edə bilər:
 *  - Müştəri: yalnız sifariş verdikdən sonra 15 dəqiqə ərzində, özününkü olmalıdır.
 *  - Admin: istənilən vaxt, lakin səbəbi qısa qeyd şəklində yazmaq MƏCBURİDİR
 *    (müştəri bunu öz panelində görəcək).
 * Ləğv olunanda stok geri qaytarılır.
 */
router.patch('/:id/cancel', authenticateToken, asyncHandler(async (req, res) => {
  const order = await store.find('orders', req.params.id);
  if (!order) return res.status(404).json({ error: 'Sifariş tapılmadı.' });

  const isAdmin = ADMIN_ROLES.includes(req.user.role);
  if (!isAdmin && order.user_id !== req.user.id) {
    return res.status(403).json({ error: 'Bu sifarişi ləğv etmək icazəniz yoxdur.' });
  }

  if (order.status === CANCELLED_STATUS) {
    return res.status(400).json({ error: 'Bu sifariş artıq ləğv edilib.' });
  }
  if (order.status === 'çatdırıldı') {
    return res.status(400).json({ error: 'Çatdırılmış sifarişi ləğv etmək olmaz.' });
  }

  let note;
  if (isAdmin) {
    note = String(req.body.note || '').trim();
    if (!note) {
      return res.status(400).json({ error: 'Ləğv səbəbini qısaca qeyd etməlisiniz.' });
    }
  } else {
    const elapsed = Date.now() - new Date(order.created_at).getTime();
    if (elapsed > CUSTOMER_CANCEL_WINDOW_MS) {
      return res.status(400).json({ error: 'Sifarişi ləğv etmək müddəti bitib (sifariş verildikdən sonra 15 dəqiqə).' });
    }
    note = String(req.body.note || '').trim() || 'Müştəri tərəfindən ləğv edildi.';
  }

  // Stoku geri qaytar - yalnız əvvəlcədən stokdan çıxılıbsa (kartdan-karta sifarişləri
  // ödəniş təsdiqlənənə qədər stoku heç vaxt azaltmır, ona görə geri qaytarılmamalıdır)
  const wasStockDeducted = order.stock_deducted !== false;
  if (wasStockDeducted) {
    await restoreStockForOrder(order.id);
  }

  const updated = await store.update('orders', order.id, {
    status: CANCELLED_STATUS,
    cancelled_by: isAdmin ? 'admin' : 'customer',
    cancellation_reason: note,
    stock_deducted: false,
    updated_at: new Date().toISOString()
  });
  await store.insert('order_status_history', {
    order_id: order.id,
    status: CANCELLED_STATUS,
    note,
    created_at: new Date().toISOString()
  });

  await notify(
    order.user_id,
    NOTIFICATION_TYPES.ORDER_CANCELLED,
    'Sifariş ləğv edildi',
    `${updated.code || order.code} nömrəli sifarişiniz ləğv edildi. Səbəb: ${note}`,
    { order_id: order.id }
  );

  res.json(await attachItemsAndHistory(updated));
}));

// PATCH /api/orders/:id/status - yalnız admin, statusu dəyişir
router.patch('/:id/status', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const { status, note } = req.body;
  if (!VALID_STATUSES.includes(status)) {
    return res.status(400).json({ error: `Status yalnız bunlardan biri ola bilər: ${VALID_STATUSES.join(', ')}` });
  }
  const order = await store.find('orders', req.params.id);
  if (!order) return res.status(404).json({ error: 'Sifariş tapılmadı.' });

  const updated = await store.update('orders', req.params.id, { status, updated_at: new Date().toISOString() });
  await store.insert('order_status_history', {
    order_id: order.id,
    status,
    note: note || '',
    created_at: new Date().toISOString()
  });

  const notifInfo = STATUS_NOTIFICATIONS[status];
  if (notifInfo) {
    await notify(
      order.user_id,
      notifInfo.type,
      notifInfo.title,
      notifInfo.message(updated.code || order.code),
      { order_id: order.id, status }
    );
  }

  res.json(await attachItemsAndHistory(updated));
}));

/**
 * PATCH /api/orders/:id/confirm-transfer
 * Yalnız admin. Kartdan-karta (bank köçürməsi) ilə verilmiş sifarişlər üçün —
 * admin köçürmənin bank hesabına daxil olduğunu təsdiqləyəndə çağırılır.
 * Bu andan etibarən: sifariş emala başlayır ('qəbul edildi'), stokdan məhsul
 * çıxılır və sifariş maliyyə hesabatına daxil olur (payment_status = 'ödənildi').
 */
router.patch('/:id/confirm-transfer', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const order = await store.find('orders', req.params.id);
  if (!order) return res.status(404).json({ error: 'Sifariş tapılmadı.' });
  if (order.payment_method !== 'kartdan_karta') {
    return res.status(400).json({ error: 'Bu əməliyyat yalnız kartdan-karta ödənişli sifarişlər üçündür.' });
  }
  if (order.status === CANCELLED_STATUS) {
    return res.status(400).json({ error: 'Ləğv edilmiş sifarişin ödənişi təsdiqlənə bilməz.' });
  }
  if (order.payment_status === 'ödənildi') {
    return res.status(400).json({ error: 'Bu sifarişin ödənişi artıq təsdiqlənib.' });
  }

  // Stok yenidən yoxlanılır (təsdiq gecikə bilər, bu müddətdə stok dəyişmiş ola bilər)
  const items = await store.where('order_items', (i) => i.order_id === order.id);
  for (const i of items) {
    const product = await store.find('products', i.product_id);
    if (!product || product.stock_quantity < i.quantity) {
      return res.status(400).json({
        error: `"${product ? product.name : 'Məhsul'}" üçün kifayət qədər stok yoxdur, ödəniş təsdiqlənə bilmədi.`
      });
    }
  }

  await deductStockForOrder(order.id);

  const updated = await store.update('orders', order.id, {
    payment_status: 'ödənildi',
    status: 'qəbul edildi',
    stock_deducted: true,
    updated_at: new Date().toISOString()
  });
  await store.insert('order_status_history', {
    order_id: order.id,
    status: 'qəbul edildi',
    note: 'Kartdan-karta ödənişi admin tərəfindən təsdiqləndi, sifariş emala başladı.',
    created_at: new Date().toISOString()
  });

  await notify(
    order.user_id,
    NOTIFICATION_TYPES.PAYMENT_CONFIRMED,
    'Ödəniş təsdiqləndi',
    `${updated.code || order.code} nömrəli sifarişinizin ödənişi təsdiqləndi, sifariş emala başladı.`,
    { order_id: order.id }
  );

  res.json(await attachItemsAndHistory(updated));
}));

module.exports = router;
