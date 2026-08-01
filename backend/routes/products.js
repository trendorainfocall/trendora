const express = require('express');
const store = require('../db/store');
const asyncHandler = require('../utils/asyncHandler');
const { authenticateToken, requireAdmin } = require('../middleware/auth');

const router = express.Router();

const MAX_IMAGES = 10; // Məhsul başına maksimum şəkil sayı

/**
 * Stok sayına əsasən statusu hesablayır.
 * Texniki tələb: stok_sayı == 0 olduqda -> 'out_of_stock'
 */
function computeStatus(stock_quantity, currentStatus) {
  if (currentStatus === 'archived') return 'archived';
  return Number(stock_quantity) <= 0 ? 'out_of_stock' : 'active';
}

function withFinalPrice(product) {
  const discount = Number(product.discount_percent) || 0;
  const final_price = +(product.price - (product.price * discount) / 100).toFixed(2);
  return { ...product, final_price };
}

// Bir şəkil məlumat obyektinin mətn sahələrini təmizləyir (uzunluq limiti ilə)
function sanitizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

// Rəng kodunu təmizləyir - yalnız #rrggbb / #rgb formatına icazə verilir, əks halda boş qaytarır
function sanitizeColorCode(value) {
  const v = sanitizeText(value, 20);
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v) ? v : '';
}

// Admin tərəfindən seçilə bilən şəkil en/hündürlük nisbətləri (aspect ratio).
// Frontend-də göstərilən konteynerin ölçüsünü müəyyən edir (object-fit: cover ilə birgə).
const ALLOWED_ASPECT_RATIOS = ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3'];
function sanitizeAspectRatio(value) {
  const v = sanitizeText(value, 12);
  return ALLOWED_ASPECT_RATIOS.includes(v) ? v : '1:1';
}

// Şəkil linkinin düzgün URL formatında olduğunu yoxlayır (yalnız http(s):// və ya
// serverdəki köhnə '/uploads/...' yollarına icazə verilir).
function isValidImageUrl(url) {
  return /^https?:\/\/.+/i.test(url) || /^\//.test(url);
}

// Tək bir şəkil girişini (string URL və ya {url, title, color_name, color_code, description,
// features, composition, usage, notes, aspect_ratio} obyekti) standart bir obyektə çevirir.
// Admin tərəfindən daxil edilən məlumatlar bu yolla təmizlənir. `features`, `composition`,
// `usage` və `notes` hər şəkilə aid ayrıca Xüsusiyyətlər / Tərkib / İstifadə qaydası / Qeydlər
// mətnləridir. `aspect_ratio` isə həmin şəklin admin panelində hansı en/hündürlük nisbəti ilə
// göstəriləcəyini müəyyən edir.
function normalizeImageEntry(entry) {
  if (typeof entry === 'string') {
    const url = entry.trim();
    if (!url || !isValidImageUrl(url)) return null;
    return {
      url, title: '', color_name: '', color_code: '', description: '',
      features: '', composition: '', usage: '', notes: '', aspect_ratio: '1:1'
    };
  }
  if (entry && typeof entry === 'object' && typeof entry.url === 'string' && entry.url.trim() && isValidImageUrl(entry.url.trim())) {
    return {
      url: entry.url.trim(),
      title: sanitizeText(entry.title, 80),
      color_name: sanitizeText(entry.color_name, 40),
      color_code: sanitizeColorCode(entry.color_code),
      description: sanitizeText(entry.description, 300),
      features: sanitizeText(entry.features, 2000),
      composition: sanitizeText(entry.composition, 2000),
      usage: sanitizeText(entry.usage, 2000),
      notes: sanitizeText(entry.notes, 2000),
      aspect_ratio: sanitizeAspectRatio(entry.aspect_ratio)
    };
  }
  return null;
}

// `images` massivini təmizləyir və MAX_IMAGES ilə məhdudlaşdırır.
// Hər şəkil üçün admin tərəfindən daxil edilən Başlıq, Rəng adı, Rəng kodu və
// Qısa təsvir sahələri saxlanılır. Əgər `images` göndərilməyibsə, köhnə tək-şəkilli
// sifarişlərlə uyğunluq üçün image_url-dən fallback qurur.
function normalizeImages(images, fallbackImageUrl) {
  if (Array.isArray(images)) {
    return images.map(normalizeImageEntry).filter(Boolean).slice(0, MAX_IMAGES);
  }
  const fallback = normalizeImageEntry(fallbackImageUrl);
  return fallback ? [fallback] : [];
}

// GET /api/products?category=&search=&status=  - hamı üçün açıq
router.get('/', asyncHandler(async (req, res) => {
  const { category, search, status } = req.query;
  let products = await store.all('products');

  if (category) products = products.filter((p) => p.category_id === Number(category));
  if (status) products = products.filter((p) => p.status === status);
  if (search) {
    const q = search.toLowerCase();
    products = products.filter(
      (p) => p.name.toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q)
    );
  }

  res.json(products.map(withFinalPrice));
}));

// GET /api/products/:id
router.get('/:id', asyncHandler(async (req, res) => {
  const product = await store.find('products', req.params.id);
  if (!product) return res.status(404).json({ error: 'Məhsul tapılmadı.' });
  res.json(withFinalPrice(product));
}));

// POST /api/products - yalnız admin
router.post('/', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const { category_id, name, description, price, stock_quantity, discount_percent, image_url, images } = req.body;
  if (!name || price === undefined) {
    return res.status(400).json({ error: 'Məhsul adı və qiyməti tələb olunur.' });
  }
  if (images !== undefined && Array.isArray(images) && images.length > MAX_IMAGES) {
    return res.status(400).json({ error: `Maksimum ${MAX_IMAGES} şəkil əlavə edilə bilər.` });
  }
  const stock = Number(stock_quantity) || 0;
  const imageList = normalizeImages(images, image_url);
  const product = await store.insert('products', {
    category_id: category_id || null,
    name,
    description: description || '',
    price: Number(price),
    stock_quantity: stock,
    discount_percent: Number(discount_percent) || 0,
    status: computeStatus(stock, 'active'),
    image_url: (imageList[0] && imageList[0].url) || image_url || '',
    images: imageList,
    created_at: new Date().toISOString()
  });
  res.status(201).json(withFinalPrice(product));
}));

// PUT /api/products/:id - yalnız admin (tam redaktə)
router.put('/:id', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const existing = await store.find('products', req.params.id);
  if (!existing) return res.status(404).json({ error: 'Məhsul tapılmadı.' });

  const patch = { ...req.body };
  if (patch.images !== undefined) {
    if (Array.isArray(patch.images) && patch.images.length > MAX_IMAGES) {
      return res.status(400).json({ error: `Maksimum ${MAX_IMAGES} şəkil əlavə edilə bilər.` });
    }
    patch.images = normalizeImages(patch.images, patch.image_url);
    patch.image_url = (patch.images[0] && patch.images[0].url) || patch.image_url || '';
  }
  if (patch.stock_quantity !== undefined) {
    patch.stock_quantity = Number(patch.stock_quantity);
    patch.status = computeStatus(patch.stock_quantity, existing.status);
  }
  if (patch.price !== undefined) patch.price = Number(patch.price);
  if (patch.discount_percent !== undefined) patch.discount_percent = Number(patch.discount_percent);

  const updated = await store.update('products', req.params.id, patch);
  res.json(withFinalPrice(updated));
}));

// PATCH /api/products/:id/stock - stok sayını dəyişmək üçün sürətli endpoint
router.patch('/:id/stock', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const { stock_quantity } = req.body;
  const existing = await store.find('products', req.params.id);
  if (!existing) return res.status(404).json({ error: 'Məhsul tapılmadı.' });
  if (stock_quantity === undefined) return res.status(400).json({ error: 'stock_quantity tələb olunur.' });

  const newStock = Number(stock_quantity);
  const status = computeStatus(newStock, existing.status);
  const updated = await store.update('products', req.params.id, { stock_quantity: newStock, status });
  res.json(withFinalPrice(updated));
}));

// PATCH /api/products/:id/discount - endirim faizini təyin etmək
router.patch('/:id/discount', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const { discount_percent } = req.body;
  const existing = await store.find('products', req.params.id);
  if (!existing) return res.status(404).json({ error: 'Məhsul tapılmadı.' });
  if (discount_percent === undefined || discount_percent < 0 || discount_percent > 100) {
    return res.status(400).json({ error: 'discount_percent 0-100 aralığında olmalıdır.' });
  }
  const updated = await store.update('products', req.params.id, { discount_percent: Number(discount_percent) });
  res.json(withFinalPrice(updated));
}));

// DELETE /api/products/:id - yalnız admin (soft delete -> archived)
router.delete('/:id', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const existing = await store.find('products', req.params.id);
  if (!existing) return res.status(404).json({ error: 'Məhsul tapılmadı.' });
  const updated = await store.update('products', req.params.id, { status: 'archived' });
  res.json({ success: true, product: updated });
}));

module.exports = router;
