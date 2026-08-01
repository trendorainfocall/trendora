// ==========================================================
// Trendora - Müştəri Paneli
// ==========================================================
const API = '/api';
const STATUS_STEPS = ['qəbul edildi', 'hazırlanır', 'qablaşdırılır', 'kuryerə verildi', 'yoldadır', 'çatdırıldı'];
const FINAL_STATUS = 'çatdırıldı';
const CANCELLED_STATUS = 'ləğv edildi';
// Kartdan-karta seçildikdə admin ödənişi təsdiqləyənə qədər sifarişin qaldığı status
const PENDING_TRANSFER_STATUS = 'ödəniş gözlənilir';
// Sifariş verildikdən sonra müştərinin özü ləğv edə biləcəyi müddət (backend ilə eyni)
const CUSTOMER_CANCEL_WINDOW_MS = 15 * 60 * 1000;

// Tam çatdırılma ünvanı forması sahələri (hamısı məcburidir)
const ADDRESS_FIELDS = [
  { id: 'first_name', label: 'Ad', required: true },
  { id: 'last_name', label: 'Soyad', required: true },
  { id: 'phone', label: 'Telefon nömrəsi', required: true },
  { id: 'city', label: 'Şəhər', required: true },
  { id: 'district', label: 'Rayon', required: true },
  { id: 'street_address', label: 'Küçə və ünvan', required: true },
  { id: 'postal_code', label: 'Poçt indeksi', required: true }
];

// Cins seçimləri
const GENDER_OPTIONS = [
  { value: '', label: 'Seçilməyib' },
  { value: 'kişi', label: 'Kişi' },
  { value: 'qadın', label: 'Qadın' },
  { value: 'bildirmək istəmirəm', label: 'Bildirmək istəmirəm' }
];

let state = {
  token: localStorage.getItem('trendora_token') || null,
  user: JSON.parse(localStorage.getItem('trendora_user') || 'null'),
  products: [],
  categories: [],
  cart: JSON.parse(localStorage.getItem('trendora_cart') || '[]'),
  orders: [],
  pollTimers: {},
  cancelTimers: {},
  chatPollTimer: null,
  chatUnreadTimer: null,
  notifUnreadTimer: null,
  notifListPollTimer: null,
  notifications: [],
  paymentSettingsCache: null,
  soundSettings: { enabled: true, volume: 70, sound_url: '/audio/cart-add-pop.mp3' },
  chatUnreadPrev: null,
  notifUnreadPrev: null
};

// Bildiriş növünə görə ikon
const NOTIFICATION_ICONS = {
  order_created: '🧾',
  payment_confirmed: '✅',
  order_ready: '📦',
  order_shipped: '🚚',
  order_delivered: '🏠',
  order_cancelled: '❌',
  promo_code_issued: '🎁',
  referral_reward: '🤝',
  admin_announcement: '📢',
  general: '🔔'
};

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ---------- Köməkçi funksiyalar ----------
function apiFetch(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
  return fetch(`${API}${path}`, { ...options, headers }).then(async (r) => {
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error(data.error || 'Xəta baş verdi.');
      Object.assign(err, data);
      throw err;
    }
    return data;
  });
}

function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  el.classList.toggle('error', isError);
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.add('hidden'), 3000);
}

function saveCart() {
  localStorage.setItem('trendora_cart', JSON.stringify(state.cart));
  renderCartBadge();
}

function renderCartBadge() {
  const count = state.cart.reduce((s, i) => s + i.quantity, 0);
  document.querySelectorAll('.cart-count-el').forEach((el) => { el.textContent = count; });
}

// ---------- Şifrə/PIN sahələri üçün Göstər/Gizlət düyməsi ----------
const PW_TOGGLE_ICONS =
  '<svg class="icon-eye" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>' +
  '<svg class="icon-eye-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.6 21.6 0 0 1 5.06-6.06M9.9 4.24A10.4 10.4 0 0 1 12 4c7 0 11 8 11 8a21.6 21.6 0 0 1-3.22 4.6M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

// Verilən konteynerdəki bütün type="password" inputlarına Göstər/Gizlət düyməsi əlavə edir.
// Dinamik yaradılan formalarda (məs. profil) yenidən çağırıla bilər; artıq təchiz olunmuş
// inputları (data-pw-enhanced) yenidən sarımır.
function enhancePasswordToggles(root) {
  const scope = root || document;
  scope.querySelectorAll('input[type="password"]').forEach((input) => {
    if (input.dataset.pwEnhanced) return;
    input.dataset.pwEnhanced = '1';

    const wrap = document.createElement('div');
    wrap.className = 'password-field-wrap';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pw-toggle-btn';
    btn.setAttribute('aria-label', 'Göstər');
    btn.innerHTML = PW_TOGGLE_ICONS;
    btn.addEventListener('click', () => {
      const nowVisible = input.type === 'password';
      input.type = nowVisible ? 'text' : 'password';
      btn.classList.toggle('is-visible', nowVisible);
      btn.setAttribute('aria-label', nowVisible ? 'Gizlət' : 'Göstər');
    });
    wrap.appendChild(btn);
  });
}

// ---------- Görünüş idarəsi ----------
function showView(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.add('hidden'));
  document.getElementById(`view-${name}`).classList.remove('hidden');
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
  document.querySelectorAll(`.nav-btn[data-view="${name}"]`).forEach((b) => b.classList.add('active'));

  if (name === 'auth') showAuthForm('login');
  if (name === 'shop') { loadProducts(); loadBrands(); }
  if (name === 'cart') renderCart();
  if (name === 'orders') loadOrders();
  if (name === 'wheel') { loadWheelView(); }
  if (name === 'chat') { loadChatMessages(); startChatPolling(); }
  else stopChatPolling();
  if (name === 'profile') renderProfile();
  if (name === 'notifications') { loadNotifications(); startNotifListPolling(); }
  else stopNotifListPolling();
}

function requireAuthOr(view) {
  if (!state.token) {
    showView('auth');
    return false;
  }
  showView(view);
  return true;
}

// ---------- Auth ----------
document.querySelectorAll('.auth-tab').forEach((tab) => {
  tab.addEventListener('click', () => showAuthForm(tab.dataset.tab));
});

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('login-email').value;
  const password = document.getElementById('login-password').value;
  try {
    const data = await apiFetch('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    onAuthSuccess(data);
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById('register-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const pin = document.getElementById('reg-pin').value.trim();
    const confirmPin = document.getElementById('reg-confirm-pin').value.trim();
    if (!/^\d{4}$/.test(pin)) {
      toast('PIN 4 rəqəmdən ibarət olmalıdır.', true);
      return;
    }
    if (pin !== confirmPin) {
      toast('PIN-lər uyğun gəlmir.', true);
      return;
    }
    const payload = {
      name: document.getElementById('reg-name').value,
      surname: document.getElementById('reg-surname').value,
      email: document.getElementById('reg-email').value,
      phone: document.getElementById('reg-phone').value,
      address: document.getElementById('reg-address').value,
      password: document.getElementById('reg-password').value,
      pin,
      confirm_pin: confirmPin
    };
    const data = await apiFetch('/auth/register', { method: 'POST', body: JSON.stringify(payload) });
    onAuthSuccess(data);
  } catch (err) {
    toast(err.message, true);
  }
});

function onAuthSuccess(data) {
  state.token = data.token;
  state.user = data.user;
  localStorage.setItem('trendora_token', data.token);
  localStorage.setItem('trendora_user', JSON.stringify(data.user));
  toast(`Xoş gəldiniz, ${data.user.name}!`);
  showView('shop');
  startChatUnreadPolling();
  startNotifUnreadPolling();
  checkWheelAvailability();
}

// ---------- Şifrəni unutdum ----------
let forgotEmail = '';

function showAuthForm(name) {
  document.getElementById('login-form').classList.toggle('hidden', name !== 'login');
  document.getElementById('register-form').classList.toggle('hidden', name !== 'register');
  document.getElementById('forgot-email-form').classList.toggle('hidden', name !== 'forgot-email');
  document.getElementById('forgot-reset-form').classList.toggle('hidden', name !== 'forgot-reset');
  document.querySelectorAll('.auth-tab').forEach((t) => t.classList.remove('active'));
  if (name === 'login' || name === 'register') {
    const tab = document.querySelector(`.auth-tab[data-tab="${name}"]`);
    if (tab) tab.classList.add('active');
  }
}

document.getElementById('forgot-password-link').addEventListener('click', () => {
  document.getElementById('forgot-email').value = '';
  showAuthForm('forgot-email');
});

document.getElementById('forgot-back-to-login').addEventListener('click', () => showAuthForm('login'));
document.getElementById('forgot-reset-back').addEventListener('click', () => showAuthForm('login'));

document.getElementById('forgot-email-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('forgot-email').value.trim();
  try {
    await apiFetch('/auth/forgot-password/check', { method: 'POST', body: JSON.stringify({ email }) });
    forgotEmail = email;
    document.getElementById('forgot-pin-hint').textContent =
      'Hesabınız üçün təyin etdiyiniz 4 rəqəmli PIN kodunu daxil edin.';
    document.getElementById('forgot-pin').value = '';
    document.getElementById('forgot-new-password').value = '';
    document.getElementById('forgot-confirm-password').value = '';
    showAuthForm('forgot-reset');
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById('forgot-reset-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pin = document.getElementById('forgot-pin').value.trim();
  const new_password = document.getElementById('forgot-new-password').value;
  const confirm_password = document.getElementById('forgot-confirm-password').value;
  if (new_password !== confirm_password) {
    toast('Şifrələr uyğun gəlmir.', true);
    return;
  }
  try {
    await apiFetch('/auth/forgot-password/reset', {
      method: 'POST',
      body: JSON.stringify({ email: forgotEmail, pin, new_password, confirm_password })
    });
    toast('Şifrəniz uğurla dəyişdirildi.');
    document.getElementById('login-email').value = forgotEmail;
    forgotEmail = '';
    showAuthForm('login');
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById('logout-btn').addEventListener('click', () => {
  state.token = null;
  state.user = null;
  localStorage.removeItem('trendora_token');
  localStorage.removeItem('trendora_user');
  stopChatPolling();
  stopChatUnreadPolling();
  stopNotifUnreadPolling();
  stopNotifListPolling();
  state.chatUnreadPrev = null;
  state.notifUnreadPrev = null;
  document.querySelectorAll('.chat-badge-el').forEach((el) => el.classList.add('hidden'));
  document.querySelectorAll('.notif-badge-el').forEach((el) => el.classList.add('hidden'));
  showView('auth');
});

// ---------- Naviqasiya ----------
document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const view = btn.dataset.view;
    if (view === 'shop') showView('shop');
    else requireAuthOr(view);
  });
});

// ---------- Mobil hamburger menyu ----------
(function () {
  const hamburgerBtn = document.getElementById('hamburger-btn');
  const navLinks = document.getElementById('nav-links');
  const navOverlay = document.getElementById('nav-overlay');
  if (!hamburgerBtn || !navLinks || !navOverlay) return;

  function openMenu() {
    document.body.classList.add('nav-open');
    hamburgerBtn.classList.add('active');
    hamburgerBtn.setAttribute('aria-expanded', 'true');
  }
  function closeMenu() {
    document.body.classList.remove('nav-open');
    hamburgerBtn.classList.remove('active');
    hamburgerBtn.setAttribute('aria-expanded', 'false');
  }

  hamburgerBtn.addEventListener('click', () => {
    document.body.classList.contains('nav-open') ? closeMenu() : openMenu();
  });
  navOverlay.addEventListener('click', closeMenu);
  navLinks.querySelectorAll('.nav-btn').forEach((btn) => btn.addEventListener('click', closeMenu));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenu();
  });
})();

// ---------- Footer naviqasiyası ----------
document.querySelectorAll('.footer-link[data-view]').forEach((link) => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    const view = link.dataset.view;
    if (view === 'shop') showView('shop');
    else requireAuthOr(view);

    if (link.dataset.focus === 'category') {
      setTimeout(() => {
        const select = document.getElementById('category-filter');
        if (select) select.focus();
      }, 50);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
});

// ---------- Bottom Navigation: "Kateqoriyalar" seçim sahəsinə fokuslanma ----------
const bottomNavCategoriesBtn = document.getElementById('bottom-nav-categories');
if (bottomNavCategoriesBtn) {
  bottomNavCategoriesBtn.addEventListener('click', () => {
    setTimeout(() => {
      const select = document.getElementById('category-filter');
      if (select) select.focus();
    }, 60);
  });
}

const footerYearEl = document.getElementById('footer-year');
if (footerYearEl) footerYearEl.textContent = new Date().getFullYear();

// ---------- Footer sosial şəbəkələri (admin paneldən idarə olunur) ----------
const SOCIAL_PLATFORM_ICONS = {
  instagram: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1"/></svg>',
  facebook: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M15 8h-2a2 2 0 0 0-2 2v10M9 13h4"/><path d="M15 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h9v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3V3Z"/></svg>',
  whatsapp: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20.5 12a8.5 8.5 0 1 1-3.8-7.1L20.5 4l-.9 4.1c.6 1.2.9 2.5.9 3.9Z"/><path d="M8.5 9.5c.2 2.6 2.4 4.8 5 5"/></svg>',
  tiktok: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 3v10.5a3.5 3.5 0 1 1-3-3.46"/><path d="M14 3c.4 2.2 2 4 5 4"/></svg>',
  telegram: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m21 4-9 17-3-8-8-3 20-6Z"/><path d="M9 13l9-8"/></svg>',
  youtube: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2.5" y="6" width="19" height="12" rx="4"/><path d="m10.5 9.5 5 2.5-5 2.5Z" fill="currentColor" stroke="none"/></svg>',
  twitter: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 4l16 16M20 4 4 20"/></svg>',
  linkedin: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7.5 10.5v6M7.5 7.5v.01M12 16.5v-3.7c0-1.5 1-2.3 2.2-2.3 1.2 0 1.8.8 1.8 2.3v3.7"/></svg>',
  pinterest: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M9.5 18c1-3 1.5-5 1.5-7a2.5 2.5 0 1 1 5 0c0 2-1 4-2.5 4s-1.5-1-1.2-2.2"/></svg>',
  snapchat: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3c2.5 0 4 1.8 4 4.2 0 1.4-.1 2.4 0 3 .1.5 1 1.3 2 1.3 0 1-1 1.5-2 1.8-.3 1.7-.6 2-1 2.2-.6.3-1.3-.2-2-.2s-1.6 1.2-3 1.2-2.3-1.2-3-1.2-1.4.5-2 .2c-.4-.2-.7-.5-1-2.2-1-.3-2-.8-2-1.8 1-.1 1.9-.8 2-1.3.1-.6 0-1.6 0-3C4 4.8 5.5 3 8 3h4Z"/></svg>',
  other: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M10 14a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"/></svg>'
};
const SOCIAL_PLATFORM_LABELS = {
  instagram: 'Instagram', facebook: 'Facebook', whatsapp: 'WhatsApp', tiktok: 'TikTok',
  telegram: 'Telegram', youtube: 'YouTube', twitter: 'X (Twitter)', linkedin: 'LinkedIn',
  pinterest: 'Pinterest', snapchat: 'Snapchat', other: 'Link'
};

async function loadFooterSocialLinks() {
  const wrap = document.getElementById('footer-social');
  if (!wrap) return;
  try {
    const links = await apiFetch('/social-links');
    const sorted = [...links].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.id - b.id);
    if (!sorted.length) { wrap.classList.add('hidden'); return; }
    wrap.classList.remove('hidden');
    wrap.innerHTML = sorted.map((l) => {
      const icon = SOCIAL_PLATFORM_ICONS[l.platform] || SOCIAL_PLATFORM_ICONS.other;
      const label = l.label || SOCIAL_PLATFORM_LABELS[l.platform] || 'Sosial şəbəkə';
      return `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener" class="footer-social-btn" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${icon}</a>`;
    }).join('');
  } catch (err) {
    wrap.classList.add('hidden');
  }
}
loadFooterSocialLinks();

// ---------- Brend Karuseli ----------
let brandsLoaded = false;
async function loadBrands() {
  try {
    const brands = await apiFetch('/brands');
    renderBrandMarquee(brands);
    brandsLoaded = true;
  } catch (err) {
    // Brendlər yüklənməsə belə mağaza görünüşü işləməyə davam etsin
    document.getElementById('brand-marquee').classList.add('hidden');
  }
}

function renderBrandMarquee(brands) {
  const wrap = document.getElementById('brand-marquee');
  const track = document.getElementById('brand-marquee-track');
  if (!brands || brands.length === 0) {
    wrap.classList.add('hidden');
    track.innerHTML = '';
    return;
  }
  const itemsHtml = brands.map((b) => `
    <div class="brand-logo-item">
      <img src="${b.logo_url}" alt="${escapeHtml(b.name || 'brend')}" loading="lazy" />
    </div>
  `).join('');
  // Fasiləsiz sürüşmə effekti üçün siyahını 2 dəfə təkrarlayırıq
  track.innerHTML = itemsHtml + itemsHtml;
  wrap.classList.remove('hidden');
}

// ---------- Mağaza ----------
async function loadCategories() {
  state.categories = await apiFetch('/categories');
  const select = document.getElementById('category-filter');
  select.innerHTML = '<option value="">Bütün kateqoriyalar</option>' +
    state.categories.map((c) => `<option value="${c.id}">${c.name}</option>`).join('');
}

async function loadProducts() {
  if (state.categories.length === 0) await loadCategories();
  const search = document.getElementById('search-input').value;
  const category = document.getElementById('category-filter').value;
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (category) params.set('category', category);
  const products = await apiFetch(`/products?${params.toString()}`);
  state.products = products.filter((p) => p.status !== 'archived');
  renderProducts();
}

function renderProducts() {
  const grid = document.getElementById('product-grid');
  if (state.products.length === 0) {
    grid.innerHTML = '<div class="empty-state">Məhsul tapılmadı.</div>';
    return;
  }
  grid.innerHTML = state.products.map((p) => {
    const outOfStock = p.status === 'out_of_stock';
    const hasDiscount = p.discount_percent > 0;
    const cardImgUrl = p.image_url || 'https://picsum.photos/seed/' + p.id + '/400/400';
    return `
      <div class="product-card">
        <img class="product-img" src="${cardImgUrl}" alt="${escapeHtml(p.name)}" style="cursor:pointer;" onclick="openProductDetail(${p.id})" />
        <button type="button" class="img-share-btn" title="Linki kopyala" onclick="shareProductCardImage(event, ${p.id})">🔗</button>
        <div class="product-body">
          ${hasDiscount ? `<span class="discount-tag">-${p.discount_percent}%</span>` : ''}
          <p class="product-name" style="cursor:pointer;" onclick="openProductDetail(${p.id})">${p.name}</p>
          <div class="product-price-row">
            <span class="price-final">${p.final_price.toFixed(2)} ₼</span>
            ${hasDiscount ? `<span class="price-original">${p.price.toFixed(2)} ₼</span>` : ''}
          </div>
          ${outOfStock
            ? '<span class="stock-out">Stokda yoxdur</span>'
            : `<button class="btn btn-primary btn-sm" onclick="addToCart(${p.id})" style="width:100%">Səbətə at</button>`
          }
        </div>
      </div>`;
  }).join('');
}

// Məhsulun üzərinə/adına klikləyəndə ətraflı məlumat modalını açır
function openProductDetail(productId) {
  const p = state.products.find((x) => x.id === productId);
  if (!p) return;

  // Şəkillər həm köhnə (tək URL sətri) həm də yeni (obyekt: {url, title, color_name, color_code, description,
  // features, composition, usage, notes}) formatda ola bilər
  const images = ((p.images && p.images.length) ? p.images : (p.image_url ? [p.image_url] : []))
    .map((img) => (typeof img === 'string' ? { url: img, title: '', color_name: '', color_code: '', description: '', features: '', composition: '', usage: '', notes: '' } : img));
  state.currentProductImages = images;
  const mainImg = images[0] ? images[0].url : `https://picsum.photos/seed/${p.id}/500/500`;
  const hasDiscount = p.discount_percent > 0;
  const outOfStock = p.status === 'out_of_stock';
  const cat = state.categories.find((c) => c.id === p.category_id);

  const thumbsHtml = images.length > 1 ? `
    <div class="product-modal-thumbs">
      ${images.map((img, idx) => `
        <div class="product-modal-thumb-wrap">
          <img src="${img.url}" class="thumb ${idx === 0 ? 'active' : ''}" onclick="switchProductModalImage(${idx}, this)" alt="" />
          <button type="button" class="img-share-btn" title="Linki kopyala" onclick="shareProductModalImage(event, ${idx})">🔗</button>
        </div>`).join('')}
    </div>` : '';

  state.currentModalImageIndex = 0;
  document.getElementById('product-modal-body').innerHTML = `
    <div class="product-modal-img-wrap">
      <img id="product-modal-main-img" src="${mainImg}" class="product-modal-main-img" alt="${escapeHtml(p.name)}" style="cursor:pointer;" onclick="openLightbox(state.currentModalImageIndex)" />
      <button type="button" class="img-share-btn" title="Linki kopyala" onclick="shareProductModalImage(event, state.currentModalImageIndex)">🔗</button>
    </div>
    <div id="product-modal-image-meta"></div>
    ${thumbsHtml}
    <div class="product-modal-info">
      ${cat ? `<span class="product-modal-cat">${escapeHtml(cat.name)}</span>` : ''}
      <h3>${escapeHtml(p.name)}</h3>
      <p class="product-modal-desc">${escapeHtml(p.description || 'Bu məhsul üçün təsvir əlavə olunmayıb.')}</p>
      <div class="product-price-row">
        <span class="price-final">${p.final_price.toFixed(2)} ₼</span>
        ${hasDiscount ? `<span class="price-original">${p.price.toFixed(2)} ₼</span>` : ''}
        ${hasDiscount ? `<span class="discount-tag">-${p.discount_percent}%</span>` : ''}
      </div>
      <div class="product-modal-stock">${outOfStock ? 'Stokda yoxdur' : `Stokda: ${p.stock_quantity} ədəd`}</div>
      ${outOfStock
        ? '<span class="stock-out">Stokda yoxdur</span>'
        : `<button class="btn btn-primary" style="width:100%" onclick="addToCart(${p.id}); closeProductModal();">Səbətə at</button>`}
    </div>
  `;
  renderProductModalImageMeta(0);
  document.getElementById('product-modal-overlay').classList.remove('hidden');
}

// Seçilmiş şəklin admin tərəfindən daxil edilmiş Başlıq/Rəng/Qısa təsvir/Xüsusiyyətlər/Tərkib/
// İstifadə qaydası/Qeydlər məlumatını göstərir. Şəkil dəyişdikdə (switchProductModalImage vasitəsilə)
// bu funksiya yenidən çağırılır və bütün sahələr avtomatik yenilənir.
function renderProductModalImageMeta(idx) {
  const el = document.getElementById('product-modal-image-meta');
  if (!el) return;
  const img = (state.currentProductImages || [])[idx];
  const hasAny = img && (img.title || img.color_name || img.description || img.features || img.composition || img.usage || img.notes);
  if (!hasAny) { el.innerHTML = ''; return; }

  const section = (label, value) => (value
    ? `<div class="product-image-meta-section">
         <div class="product-image-meta-label">${escapeHtml(label)}</div>
         <p class="product-image-meta-text">${escapeHtml(value)}</p>
       </div>`
    : '');

  el.innerHTML = `
    <div class="product-image-meta">
      ${img.title ? `<div class="product-image-meta-title">${escapeHtml(img.title)}</div>` : ''}
      ${img.color_name ? `
        <div class="product-image-meta-color">
          ${img.color_code ? `<span class="color-swatch" style="background:${escapeHtml(img.color_code)}"></span>` : ''}
          <span>${escapeHtml(img.color_name)}</span>
        </div>` : ''}
      ${img.description ? `<p class="product-image-meta-desc">${escapeHtml(img.description)}</p>` : ''}
      ${section('Xüsusiyyətlər', img.features)}
      ${section('Tərkib', img.composition)}
      ${section('İstifadə qaydası', img.usage)}
      ${section('Qeydlər', img.notes)}
    </div>`;
}

function switchProductModalImage(idx, el) {
  const img = (state.currentProductImages || [])[idx];
  if (!img) return;
  state.currentModalImageIndex = idx;
  const mainImgEl = document.getElementById('product-modal-main-img');
  mainImgEl.src = img.url;
  mainImgEl.setAttribute('onclick', `openLightbox(${idx})`);
  const shareBtn = document.querySelector('.product-modal-img-wrap .img-share-btn');
  if (shareBtn) shareBtn.setAttribute('onclick', `shareProductModalImage(event, ${idx})`);
  document.querySelectorAll('.product-modal-thumbs .thumb').forEach((t) => t.classList.remove('active'));
  el.classList.add('active');
  renderProductModalImageMeta(idx);
}

function closeProductModal() {
  document.getElementById('product-modal-overlay').classList.add('hidden');
}

// ==== Şəkil linkini paylaşma (kopyalama) ====
async function copyImageLink(url) {
  if (!url) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(url);
      toast('Şəkil linki kopyalandı!');
      return;
    }
    throw new Error('clipboard-api-unavailable');
  } catch (err) {
    try {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      toast('Şəkil linki kopyalandı!');
    } catch (err2) {
      if (navigator.share) {
        try {
          await navigator.share({ url });
          return;
        } catch (err3) { /* istifadəçi paylaşımı ləğv edib və ya dəstəklənmir */ }
      }
      toast('Linki kopyalamaq mümkün olmadı.', true);
    }
  }
}

function shareProductCardImage(e, productId) {
  if (e) e.stopPropagation();
  const p = state.products.find((x) => x.id === productId);
  if (!p) return;
  const url = p.image_url || `https://picsum.photos/seed/${p.id}/400/400`;
  copyImageLink(url);
}

function shareProductModalImage(e, idx) {
  if (e) e.stopPropagation();
  const img = (state.currentProductImages || [])[idx];
  if (!img) return;
  copyImageLink(img.url);
}

// ==== Lightbox (böyük ölçüdə şəkil baxışı) ====
function openLightbox(idx) {
  const images = state.currentProductImages || [];
  if (!images.length) return;
  state.lightboxImages = images;
  state.lightboxIndex = idx || 0;
  renderLightbox();
  document.getElementById('lightbox-overlay').classList.remove('hidden');
}

function renderLightbox() {
  const images = state.lightboxImages || [];
  const img = images[state.lightboxIndex];
  if (!img) return;
  document.getElementById('lightbox-img').src = img.url;
  document.getElementById('lightbox-counter').textContent = images.length > 1 ? `${state.lightboxIndex + 1} / ${images.length}` : '';
  const navDisplay = images.length > 1 ? 'flex' : 'none';
  document.querySelectorAll('.lightbox-nav').forEach((b) => { b.style.display = navDisplay; });
}

function lightboxNav(e, dir) {
  if (e) e.stopPropagation();
  const images = state.lightboxImages || [];
  if (!images.length) return;
  state.lightboxIndex = (state.lightboxIndex + dir + images.length) % images.length;
  renderLightbox();
}

function shareLightboxImage(e) {
  if (e) e.stopPropagation();
  const images = state.lightboxImages || [];
  const img = images[state.lightboxIndex];
  if (img) copyImageLink(img.url);
}

function closeLightbox() {
  document.getElementById('lightbox-overlay').classList.add('hidden');
}

function handleLightboxOverlayClick(e) {
  if (e.target && e.target.id === 'lightbox-overlay') closeLightbox();
}

document.addEventListener('keydown', (e) => {
  const overlay = document.getElementById('lightbox-overlay');
  if (!overlay || overlay.classList.contains('hidden')) return;
  if (e.key === 'Escape') closeLightbox();
  else if (e.key === 'ArrowLeft') lightboxNav(null, -1);
  else if (e.key === 'ArrowRight') lightboxNav(null, 1);
});

document.getElementById('search-input').addEventListener('input', debounce(() => {
  const shopView = document.getElementById('view-shop');
  if (shopView && shopView.classList.contains('hidden')) showView('shop');
  else loadProducts();
}, 300));
document.getElementById('category-filter').addEventListener('change', loadProducts);

function debounce(fn, delay) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), delay); };
}

// ---------- Səs bildirişləri (səbətə əlavə, yeni bildiriş, yeni dəstək mesajı) ----------
// Ayarlar admin panelindən idarə olunur: aktiv/deaktiv, səviyyə və səs faylı.
// Eyni ayar/səs 3 yerdə istifadə olunur: addToCart(), pollNotifUnread() və pollChatUnread().
async function loadSoundSettings() {
  try {
    const settings = await apiFetch('/sound-settings');
    state.soundSettings = settings;
  } catch (err) {
    // Ayarlar yüklənməsə belə standart səs sazlaması ilə davam edilir.
  }
}

function playAlertSound() {
  const s = state.soundSettings;
  if (!s || s.enabled === false || !s.sound_url) return;
  try {
    const audio = new Audio(s.sound_url);
    audio.volume = Math.min(Math.max(Number(s.volume ?? 70) / 100, 0), 1);
    audio.play().catch(() => {}); // brauzer avtoplay qadağası kimi hallarda səssiz uğursuz olur
  } catch (err) {
    /* səs oxudula bilmədi - müştəri təcrübəsini pozmasın deyə xəta göstərilmir */
  }
}

// ---------- Səbət ----------
function addToCart(productId) {
  if (!state.token) { toast('Zəhmət olmasa əvvəlcə daxil olun.', true); showView('auth'); return; }
  const existing = state.cart.find((i) => i.product_id === productId);
  if (existing) existing.quantity += 1;
  else state.cart.push({ product_id: productId, quantity: 1 });
  saveCart();
  playAlertSound();
  toast('Məhsul səbətə əlavə edildi.');
}

function changeQty(productId, delta) {
  const item = state.cart.find((i) => i.product_id === productId);
  if (!item) return;
  item.quantity += delta;
  if (item.quantity <= 0) state.cart = state.cart.filter((i) => i.product_id !== productId);
  saveCart();
  renderCart();
}

function renderCart() {
  const container = document.getElementById('cart-items');
  const summary = document.getElementById('cart-summary');

  // Artıq mövcud olmayan (silinmiş / bazası sıfırlanmış) məhsullara aid səbət
  // sətirlərini burda təmizləyirik - əks halda onlar UI-da görünmür, amma
  // sifariş göndəriləndə backend-ə yenə göndərilib "Məhsul tapılmadı" xətası verir.
  const validCart = state.cart.filter((item) => state.products.some((p) => p.id === item.product_id));
  if (validCart.length !== state.cart.length) {
    state.cart = validCart;
    saveCart();
  }

  if (state.cart.length === 0) {
    container.innerHTML = '<div class="empty-state">Səbətiniz boşdur.</div>';
    summary.innerHTML = '';
    return;
  }

  let subtotal = 0;
  container.innerHTML = state.cart.map((item) => {
    const product = state.products.find((p) => p.id === item.product_id);
    if (!product) return '';
    const lineTotal = product.final_price * item.quantity;
    subtotal += lineTotal;
    return `
      <div class="cart-item">
        <div class="cart-item-info">
          <img src="${product.image_url || ''}" alt="${product.name}" />
          <div>
            <p style="margin:0;font-weight:600;font-size:14px;">${product.name}</p>
            <p style="margin:0;color:var(--text-muted);font-size:13px;">${product.final_price.toFixed(2)} ₼ / ədəd</p>
          </div>
        </div>
        <div class="qty-controls">
          <button onclick="changeQty(${product.id}, -1)">−</button>
          <span>${item.quantity}</span>
          <button onclick="changeQty(${product.id}, 1)">+</button>
        </div>
        <div style="font-weight:700;">${lineTotal.toFixed(2)} ₼</div>
      </div>`;
  }).join('');

  summary.innerHTML = `
    <div class="promo-row">
      <input type="text" id="promo-input" placeholder="Promokod (məs. TRENDORA10)" />
      <button class="btn btn-secondary" onclick="applyPromo()">Tətbiq et</button>
    </div>
    <div id="promo-feedback" style="font-size:13px;margin-bottom:10px;"></div>
    <div class="summary-row"><span>Ara cəm</span><span id="subtotal-val">${subtotal.toFixed(2)} ₼</span></div>
    <div class="summary-row total"><span>Yekun</span><span id="total-val">${subtotal.toFixed(2)} ₼</span></div>
    <button class="btn btn-primary" style="width:100%;margin-top:10px;" onclick="checkout()">Sifarişi tamamla</button>
  `;
  window._cartSubtotal = subtotal;
  window._appliedPromo = null;
}

async function applyPromo() {
  const code = document.getElementById('promo-input').value.trim();
  if (!code) return;
  try {
    const res = await apiFetch('/promocodes/validate', { method: 'POST', body: JSON.stringify({ code }) });
    window._appliedPromo = code;
    const discounted = window._cartSubtotal - (window._cartSubtotal * res.discount_percent) / 100;
    document.getElementById('promo-feedback').innerHTML = `<span style="color:var(--success)">✓ ${res.discount_percent}% endirim tətbiq olundu</span>`;
    document.getElementById('total-val').textContent = `${discounted.toFixed(2)} ₼`;
  } catch (err) {
    document.getElementById('promo-feedback').innerHTML = `<span style="color:var(--danger)">${err.message}</span>`;
    window._appliedPromo = null;
  }
}

function checkout() {
  openPaymentModal();
}

// ---------- Çatdırılma ünvanı ----------
function loadSavedAddress() {
  try { return JSON.parse(localStorage.getItem('trendora_last_address') || 'null') || {}; }
  catch { return {}; }
}

function renderAddressFormHtml() {
  const saved = loadSavedAddress();
  const field = (f, extraAttrs = '') => `
    <div>
      <label for="addr-${f.id}">${f.label}${f.required ? ' *' : ''}</label>
      <input id="addr-${f.id}" type="text" value="${(saved[f.id] || '').replace(/"/g, '&quot;')}" ${extraAttrs} />
    </div>`;
  const byId = (id) => ADDRESS_FIELDS.find((f) => f.id === id);

  // Poçt indeksi sahəsi: "AZ" prefiksi sabit görünür, istifadəçi yalnız rəqəm daxil edir (məs: AZ1000)
  const savedPostalDigits = String(saved.postal_code || '').toUpperCase().replace(/^AZ/, '').replace(/\D/g, '').slice(0, 4);

  return `
    <div class="section-title-row">
      <p class="section-title">📍 Çatdırılma ünvanı</p>
      <a id="view-map-btn" class="view-map-btn hidden" href="#" target="_blank" rel="noopener noreferrer">🗺️ Xəritədə bax</a>
    </div>
    <div class="address-form">
      <div class="address-form-row">${field(byId('first_name'))}${field(byId('last_name'))}</div>
      <div class="address-form-row">${field(byId('phone'), 'type="tel" placeholder="+994 XX XXX XX XX"')}</div>
      <div class="address-form-row">${field(byId('city'))}${field(byId('district'))}</div>
      <div>${field(byId('street_address'), 'placeholder="Küçə adı, ev/bina, mənzil və s."')}</div>
      <div>
        <label for="addr-postal_code">Poçt indeksi *</label>
        <div class="postal-code-field">
          <span class="postal-code-prefix">AZ</span>
          <input id="addr-postal_code" type="text" inputmode="numeric" maxlength="4" placeholder="1000"
            value="${savedPostalDigits}"
            oninput="this.value=this.value.replace(/\\D/g,'').slice(0,4)" />
        </div>
      </div>
    </div>
    <div class="address-error" id="address-error"></div>
    <hr class="address-divider" />
  `;
}

function getAddressFormValues() {
  const values = {};
  ADDRESS_FIELDS.forEach((f) => {
    if (f.id === 'postal_code') return;
    const el = document.getElementById(`addr-${f.id}`);
    values[f.id] = el ? el.value.trim() : '';
  });
  const postalEl = document.getElementById('addr-postal_code');
  const postalDigits = postalEl ? postalEl.value.replace(/\D/g, '').slice(0, 4) : '';
  values.postal_code = postalDigits ? `AZ${postalDigits}` : '';
  return values;
}

function validateAddressValues(values) {
  const missing = ADDRESS_FIELDS.filter((f) => f.required && !values[f.id]);
  if (missing.length > 0) {
    return `Zəhmət olmasa doldurun: ${missing.map((f) => f.label).join(', ')}.`;
  }
  if (!/^AZ\d{4}$/.test(values.postal_code || '')) {
    return 'Poçt indeksini düzgün daxil edin (məsələn: AZ1000).';
  }
  return null;
}

function formatAddressLine(addr) {
  if (!addr) return '';
  const parts = [addr.street_address, addr.district, addr.city].filter(Boolean);
  return parts.join(', ');
}

// Müştərinin çatdırılma ünvanı üçün Google Maps axtarış linki qurur (koordinat yoxdur,
// ona görə ünvan mətni ilə axtarış edilir).
function orderDeliveryMapsUrl(order) {
  if (!order || !order.delivery_address) return null;
  const line = formatAddressLine(order.delivery_address);
  if (!line) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${line}, Azərbaycan`)}`;
}

// "Xəritədə bax" düyməsi yalnız sifariş "hazırlanır" mərhələsinə çatdıqdan sonra
// (və ləğv edilməyibsə, ödəniş gözlənilmirsə) göstərilir.
function canShowOrderMap(status) {
  if (status === CANCELLED_STATUS || status === PENDING_TRANSFER_STATUS) return false;
  const idx = STATUS_STEPS.indexOf(status);
  const readyIdx = STATUS_STEPS.indexOf('hazırlanır');
  return idx !== -1 && idx >= readyIdx;
}

// ---------- Ödəniş modalı ----------
function openPaymentModal() {
  const total = document.getElementById('total-val') ? document.getElementById('total-val').textContent : '';
  document.getElementById('payment-modal-body').innerHTML = `
    <p style="font-size:13px;color:var(--text-muted);margin-top:0;">Ödəniləcək məbləğ: <b style="color:var(--text);">${total}</b></p>
    ${renderAddressFormHtml()}
    <div class="pay-method-options">
      <label class="pay-method-card selected" id="opt-kartdan-karta">
        <input type="radio" name="pay-method" value="kartdan_karta" checked />
        <div>
          <div class="pay-method-title">🏦 Kartdan-karta</div>
          <div class="pay-method-desc">Bank kartından köçürmə — admin ödənişi təsdiqlədikdən sonra sifariş hazırlanmağa başlayır</div>
        </div>
      </label>
    </div>

    <div id="transfer-info-wrap"></div>

    <button class="btn btn-primary" id="payment-submit-btn" style="width:100%;margin-top:14px;" onclick="submitOrder()">Ödənişi Təsdiqlə</button>
  `;
  document.getElementById('payment-modal-overlay').classList.remove('hidden');
  loadDeliveryMapButton();
  loadTransferInfo();
}

// Admin tərəfindən idarə olunan təhvilalma ünvanının Google Maps linkini gətirib
// "Xəritədə bax" düyməsinə bağlayır. Link mövcud deyilsə düymə gizli qalır.
async function loadDeliveryMapButton() {
  const btn = document.getElementById('view-map-btn');
  if (!btn) return;
  try {
    const info = await apiFetch('/delivery-settings');
    if (info && info.maps_link) {
      btn.href = info.maps_link;
      btn.classList.remove('hidden');
    } else {
      btn.classList.add('hidden');
    }
  } catch (err) {
    btn.classList.add('hidden');
  }
}

function closePaymentModal() {
  document.getElementById('payment-modal-overlay').classList.add('hidden');
}

// Admin tərəfindən idarə olunan bank köçürmə məlumatlarını gətirir
async function loadTransferInfo() {
  const wrap = document.getElementById('transfer-info-wrap');
  wrap.innerHTML = '<p style="font-size:13px;color:var(--text-muted);">Yüklənir...</p>';
  try {
    const info = await apiFetch('/payment-settings');
    state.paymentSettingsCache = info;
    if (!info || !info.card_number) {
      wrap.innerHTML = '<p style="font-size:13px;color:var(--danger);">Kartdan-karta ödəniş məlumatları hələ əlavə olunmayıb. Zəhmət olmasa digər ödəniş üsulunu seçin.</p>';
      return;
    }
    wrap.innerHTML = `
      <div class="transfer-info-box">
        <p class="section-title">🏦 Bank köçürmə məlumatları</p>
        <div><span>Kart sahibi:</span> <b>${escapeHtml(info.holder_name || '')}</b></div>
        <div><span>Bank:</span> <b>${escapeHtml(info.bank_name || '')}</b></div>
        <div><span>Kart nömrəsi:</span> <b>${escapeHtml(info.card_number || '')}</b></div>
        <div><span>WhatsApp:</span> <b>${escapeHtml(info.whatsapp_number || '')}</b></div>
      </div>
      <p class="secure-note">💡 Məbləği yuxarıdakı kart nömrəsinə köçürün. Sifarişi yerləşdirdikdən sonra ödəniş çekini birbaşa WhatsApp ilə göndərə biləcəksiniz — admin çeki yoxlayıb təsdiqlədikdən sonra sifarişiniz hazırlanmağa başlayacaq.</p>
    `;
  } catch (err) {
    wrap.innerHTML = `<p style="font-size:13px;color:var(--danger);">${escapeHtml(err.message)}</p>`;
  }
}

// WhatsApp loqosu (sadə SVG işarə)
const WHATSAPP_ICON_SVG = `<svg viewBox="0 0 32 32" width="18" height="18" fill="currentColor" aria-hidden="true">
  <path d="M16.02 3C9.4 3 4.02 8.37 4.02 15c0 2.23.61 4.36 1.76 6.24L3 29l7.94-2.72A11.94 11.94 0 0 0 16.02 27C22.65 27 28 21.63 28 15S22.65 3 16.02 3Zm0 21.8a9.7 9.7 0 0 1-4.96-1.36l-.36-.21-4.71 1.61 1.58-4.6-.24-.38A9.72 9.72 0 0 1 6.26 15c0-5.37 4.4-9.77 9.76-9.77 5.37 0 9.77 4.4 9.77 9.77 0 5.37-4.4 9.8-9.77 9.8Zm5.36-7.32c-.29-.15-1.73-.85-2-.95-.27-.1-.46-.15-.66.15-.2.29-.75.95-.92 1.14-.17.2-.34.22-.63.07-.29-.15-1.23-.45-2.34-1.44-.87-.77-1.45-1.72-1.62-2.01-.17-.29-.02-.45.13-.6.13-.13.29-.34.44-.51.15-.17.2-.29.29-.49.1-.2.05-.37-.02-.51-.07-.15-.66-1.59-.9-2.17-.24-.57-.48-.5-.66-.5-.17 0-.37-.02-.56-.02-.2 0-.51.07-.78.37-.27.29-1.02 1-1.02 2.44 0 1.44 1.05 2.83 1.19 3.02.15.2 2.06 3.15 5 4.42.7.3 1.24.48 1.67.61.7.22 1.34.19 1.84.12.56-.08 1.73-.71 1.97-1.39.24-.68.24-1.27.17-1.39-.07-.12-.26-.2-.55-.34Z"/>
</svg>`;

// Sifariş nömrəsi ilə hazır mesaj yaradıb WhatsApp linkini qurur (https://wa.me/...)
function buildWhatsAppReceiptUrl(settings, order) {
  if (!settings || !settings.whatsapp_number) return null;
  const digits = String(settings.whatsapp_number).replace(/\D/g, '');
  if (!digits) return null;
  const orderRef = order.code || `#${order.id}`;
  const amount = Number(order.total_price || 0).toFixed(2);
  const message = `Salam! Sifariş nömrəm: ${orderRef}. Ödəniş məbləği: ${amount} ₼. Ödəniş çekini əlavə edirəm.`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

// Kartdan-karta sifarişləri üçün: kart məlumatları + "Çeki WhatsApp ilə Göndər" düyməsini birlikdə göstərir.
// Müştəri düyməyə basdıqda birbaşa şirkətin WhatsApp nömrəsinə yönləndirilir, söhbət sifariş
// nömrəsi hazır mesaj kimi açılır - müştəriyə yalnız ödəniş çekini əlavə edib göndərmək qalır.
function renderTransferBoxWithWhatsapp(settings, order) {
  const cardHtml = settings && settings.card_number
    ? `
      <div class="transfer-info-box">
        <p class="section-title">🏦 Bank köçürmə məlumatları</p>
        <div><span>Kart sahibi:</span> <b>${escapeHtml(settings.holder_name || '')}</b></div>
        <div><span>Bank:</span> <b>${escapeHtml(settings.bank_name || '')}</b></div>
        <div><span>Kart nömrəsi:</span> <b>${escapeHtml(settings.card_number || '')}</b></div>
      </div>`
    : '';

  const waUrl = buildWhatsAppReceiptUrl(settings, order);
  const waHtml = waUrl
    ? `<a class="whatsapp-send-btn" href="${waUrl}" target="_blank" rel="noopener noreferrer">${WHATSAPP_ICON_SVG}<span>Çeki WhatsApp ilə Göndər</span></a>`
    : `<p style="font-size:12px;color:var(--danger);margin:8px 0 0;">WhatsApp nömrəsi hələ təyin olunmayıb.</p>`;

  return `${cardHtml}${waHtml}`;
}

async function submitOrder() {
  const addressValues = getAddressFormValues();
  const addressError = validateAddressValues(addressValues);
  if (addressError) {
    document.getElementById('address-error').textContent = addressError;
    return;
  }
  document.getElementById('address-error').textContent = '';

  try {
    const payload = {
      items: state.cart.map((i) => ({ product_id: i.product_id, quantity: i.quantity })),
      promo_code: window._appliedPromo || undefined,
      payment_method: 'kartdan_karta',
      delivery_address: addressValues
    };
    const order = await apiFetch('/orders', { method: 'POST', body: JSON.stringify(payload) });
    localStorage.setItem('trendora_last_address', JSON.stringify(addressValues));
    state.cart = [];
    saveCart();
    closePaymentModal();
    toast(`Sifariş #${order.id} qeydə alındı! Ödəniş çekini "Sifarişlərim" bölməsindəki WhatsApp düyməsi ilə göndərin.`);
    showView('orders');
  } catch (err) {
    toast(err.message, true);
  }
}

// ---------- Sifarişlər / Tracking ----------
function statusToClass(status) {
  return status.replace(/\s+/g, '-');
}

function paymentMethodLabel(method) {
  return '🏦 Kartdan-karta';
}

async function loadOrders() {
  Object.values(state.pollTimers).forEach(clearInterval);
  state.pollTimers = {};
  Object.values(state.cancelTimers).forEach(clearTimeout);
  state.cancelTimers = {};

  const orders = await apiFetch('/orders');
  state.orders = orders;

  // Kartdan-karta ilə "ödəniş gözlənilir" statusunda sifariş varsa, kart məlumatları
  // və WhatsApp düyməsi üçün admin tərəfindən idarə olunan ayarları gətiririk.
  if (orders.some((o) => o.status === PENDING_TRANSFER_STATUS)) {
    try {
      state.paymentSettingsCache = await apiFetch('/payment-settings');
    } catch (err) {
      state.paymentSettingsCache = null;
    }
  }

  const container = document.getElementById('orders-list');
  if (orders.length === 0) {
    container.innerHTML = '<div class="empty-state">Hələ sifarişiniz yoxdur.</div>';
    return;
  }
  container.innerHTML = orders.map(renderOrderCard).join('');

  orders.forEach((o) => {
    // Hər aktiv sifariş üçün polling başlat (5 saniyədə bir status yoxlanır)
    if (o.status !== FINAL_STATUS && o.status !== CANCELLED_STATUS) {
      state.pollTimers[o.id] = setInterval(() => pollOrderStatus(o.id), 5000);
    }
    // "Sifarişi ləğv et" düyməsi 15 dəqiqəlik müddət bitəndə avtomatik yox olsun
    const remaining = CUSTOMER_CANCEL_WINDOW_MS - (Date.now() - new Date(o.created_at).getTime());
    if (remaining > 0 && o.status !== FINAL_STATUS && o.status !== CANCELLED_STATUS) {
      state.cancelTimers[o.id] = setTimeout(() => {
        const btn = document.getElementById(`cancel-btn-${o.id}`);
        if (btn) btn.remove();
      }, remaining);
    }
  });
}

function renderOrderCard(order) {
  const statusClass = statusToClass(order.status);
  const currentIdx = STATUS_STEPS.indexOf(order.status);
  const isCancelled = order.status === CANCELLED_STATUS;

  const tracker = STATUS_STEPS.map((step, idx) => {
    let cls = '';
    if (idx < currentIdx) cls = 'done';
    else if (idx === currentIdx) cls = 'current';
    return `
      <div class="track-step ${cls}">
        <div class="track-line"></div>
        <div class="track-dot">${idx < currentIdx ? '✓' : idx + 1}</div>
        <div class="track-label">${step}</div>
      </div>`;
  }).join('');

  const isPendingTransfer = order.status === PENDING_TRANSFER_STATUS;

  const trackerOrCancelledHtml = isCancelled
    ? `<div class="cancelled-banner" id="tracker-${order.id}">
        ❌ Sifariş ləğv edilib${order.cancelled_by === 'admin' ? ' (admin tərəfindən)' : ''}.
        ${order.cancellation_reason ? `<br/><b>Səbəb:</b> ${escapeHtml(order.cancellation_reason)}` : ''}
      </div>`
    : isPendingTransfer
    ? `<div class="pending-transfer-banner" id="tracker-${order.id}">
        ⏳ Ödəniş gözlənilir — admin kartdan-karta köçürməni təsdiqlədikdən sonra sifariş hazırlanmağa başlayacaq.
        ${renderTransferBoxWithWhatsapp(state.paymentSettingsCache, order)}
      </div>`
    : `<div class="tracker" id="tracker-${order.id}">${tracker}</div>`;

  const elapsedMs = Date.now() - new Date(order.created_at).getTime();
  const canCustomerCancel = !isCancelled && order.status !== FINAL_STATUS && elapsedMs < CUSTOMER_CANCEL_WINDOW_MS;

  const historyHtml = (order.history || []).map((h) => `
    <div class="history-item"><span class="dot">●</span> <b>${h.status}</b> — ${new Date(h.created_at).toLocaleString('az-AZ')} ${h.note ? `— ${h.note}` : ''}</div>
  `).join('');

  return `
    <div class="order-card" id="order-card-${order.id}">
      <div class="order-head">
        <div>
          <span class="order-id">Sifariş #${order.id}</span>
          ${order.code ? `<span class="order-code" style="color:var(--text-muted);font-size:12px;"> · Kod: ${order.code}</span>` : ''}
          <span class="order-date"> · ${new Date(order.created_at).toLocaleDateString('az-AZ')}</span>
        </div>
        <span class="status-pill status-${statusClass}" id="status-pill-${order.id}">${order.status}</span>
      </div>
      ${trackerOrCancelledHtml}
      <div style="font-size:14px;color:var(--text-muted);">${order.items.map((i) => `${i.product_name} × ${i.quantity}`).join(', ')}</div>
      <div style="margin-top:8px;display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <span style="font-weight:700;">Yekun: ${order.total_price.toFixed(2)} ₼</span>
        <span class="payment-badge ${order.payment_status === 'ödənildi' ? 'paid' : 'pending'}">
          ${paymentMethodLabel(order.payment_method)} · ${order.payment_status}
        </span>
      </div>
      ${order.delivery_address ? `
        <div class="order-address">
          <b>📍 Çatdırılma ünvanı:</b> ${formatAddressLine(order.delivery_address)}
          ${order.delivery_address.postal_code ? ` · Poçt indeksi: ${order.delivery_address.postal_code}` : ''}
          ${(order.delivery_address.first_name || order.delivery_address.last_name) ? `<br/>Alıcı: ${[order.delivery_address.first_name, order.delivery_address.last_name].filter(Boolean).join(' ')}` : ''}
          ${order.delivery_address.phone ? ` · Tel: ${order.delivery_address.phone}` : ''}
          <br/><a id="order-map-btn-${order.id}" class="view-map-btn ${canShowOrderMap(order.status) ? '' : 'hidden'}"
            href="${orderDeliveryMapsUrl(order) || '#'}" target="_blank" rel="noopener noreferrer">🗺️ Xəritədə bax</a>
        </div>` : ''}
      <div class="history-list" id="history-${order.id}">${historyHtml}</div>
      <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-secondary btn-sm" onclick="printOrderInvoice(${order.id})">🖨️ PDF çap et</button>
        ${canCustomerCancel ? `<button class="btn btn-danger btn-sm" id="cancel-btn-${order.id}" onclick="cancelOrderByCustomer(${order.id})">✖ Sifarişi ləğv et</button>` : ''}
      </div>
    </div>
  `;
}

// Müştəri öz sifarişini ləğv edir (yalnız sifariş verdikdən sonra 15 dəqiqə ərzində mümkündür)
async function cancelOrderByCustomer(orderId) {
  if (!confirm('Bu sifarişi ləğv etmək istədiyinizə əminsiniz?')) return;
  try {
    await apiFetch(`/orders/${orderId}/cancel`, { method: 'PATCH', body: JSON.stringify({}) });
    toast(`Sifariş #${orderId} ləğv edildi.`);
    loadOrders();
  } catch (err) {
    toast(err.message, true);
  }
}

// Sifariş qəbzini yeni pəncərədə açır və çap dialoqunu göstərir (istifadəçi "PDF olaraq saxla" seçə bilər)
function printOrderInvoice(orderId) {
  const order = (state.orders || []).find((o) => o.id === orderId);
  if (!order) { toast('Sifariş tapılmadı.', true); return; }

  const itemsRows = (order.items || []).map((i) => `
    <tr>
      <td>${i.product_name}</td>
      <td style="text-align:center;">${i.quantity}</td>
      <td style="text-align:right;">${Number(i.price_at_purchase).toFixed(2)} ₼</td>
      <td style="text-align:right;">${(Number(i.price_at_purchase) * i.quantity).toFixed(2)} ₼</td>
    </tr>`).join('');

  const addr = order.delivery_address ? formatAddressLine(order.delivery_address) : '';

  const win = window.open('', '_blank', 'width=800,height=900');
  if (!win) { toast('Pop-up bloklandı. Zəhmət olmasa bu sayt üçün pop-up-lara icazə verin.', true); return; }

  win.document.write(`
    <!DOCTYPE html>
    <html lang="az">
    <head>
      <meta charset="UTF-8" />
      <title>Sifariş ${order.code || '#' + order.id} — Trendora</title>
      <style>
        body { font-family: Arial, Helvetica, sans-serif; color: #222; padding: 32px; }
        h1 { margin: 0 0 4px; font-size: 22px; }
        .muted { color: #666; font-size: 13px; }
        .head-row { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 18px; border-bottom: 2px solid #222; padding-bottom: 14px; }
        .box { margin-top: 14px; font-size: 13px; line-height: 1.6; }
        table { width: 100%; border-collapse: collapse; margin-top: 20px; }
        th, td { border: 1px solid #ddd; padding: 8px 10px; font-size: 13px; }
        th { background: #f4f4f4; text-align: left; }
        .total-row td { font-weight: 700; }
        @media print { body { padding: 0; } }
      </style>
    </head>
    <body>
      <div class="head-row">
        <div>
          <h1>Trendora</h1>
          <div class="muted">Sifariş qəbzi</div>
        </div>
        <div style="text-align:right;">
          <div><b>Sifariş kodu:</b> ${order.code || '—'}</div>
          <div class="muted">ID: #${order.id}</div>
          <div class="muted">${new Date(order.created_at).toLocaleString('az-AZ')}</div>
        </div>
      </div>
      <div class="box">
        <div><b>Status:</b> ${order.status}</div>
        <div><b>Ödəniş:</b> ${paymentMethodLabel(order.payment_method)} · ${order.payment_status}</div>
        ${addr ? `<div><b>Çatdırılma ünvanı:</b> ${addr}</div>` : ''}
      </div>
      <table>
        <thead>
          <tr><th>Məhsul</th><th style="text-align:center;">Say</th><th style="text-align:right;">Qiymət</th><th style="text-align:right;">Cəm</th></tr>
        </thead>
        <tbody>
          ${itemsRows}
          <tr class="total-row"><td colspan="3" style="text-align:right;">Yekun məbləğ:</td><td style="text-align:right;">${order.total_price.toFixed(2)} ₼</td></tr>
        </tbody>
      </table>
    </body>
    </html>
  `);
  win.document.close();
  win.focus();
  setTimeout(() => { win.print(); }, 300);
}

// Polling: server-dən sifarişin cari statusunu yoxlayır və UI-ı yeniləyir
async function pollOrderStatus(orderId) {
  try {
    const data = await apiFetch(`/orders/${orderId}/status`);
    const pill = document.getElementById(`status-pill-${orderId}`);
    if (!pill) return;

    if (pill.textContent.trim() !== data.status) {
      toast(`Sifariş #${orderId} statusu yeniləndi: ${data.status}`);
      pill.textContent = data.status;
      pill.className = `status-pill status-${statusToClass(data.status)}`;

      const tracker = document.getElementById(`tracker-${orderId}`);
      if (data.status === CANCELLED_STATUS) {
        tracker.className = 'cancelled-banner';
        tracker.innerHTML = `
          ❌ Sifariş ləğv edilib${data.cancelled_by === 'admin' ? ' (admin tərəfindən)' : ''}.
          ${data.cancellation_reason ? `<br/><b>Səbəb:</b> ${escapeHtml(data.cancellation_reason)}` : ''}
        `;
        const cancelBtn = document.getElementById(`cancel-btn-${orderId}`);
        if (cancelBtn) cancelBtn.remove();
        if (state.cancelTimers[orderId]) {
          clearTimeout(state.cancelTimers[orderId]);
          delete state.cancelTimers[orderId];
        }
      } else if (data.status === PENDING_TRANSFER_STATUS) {
        const order = (state.orders || []).find((o) => o.id === orderId) || { id: orderId };
        tracker.className = 'pending-transfer-banner';
        tracker.innerHTML = `⏳ Ödəniş gözlənilir — admin kartdan-karta köçürməni təsdiqlədikdən sonra sifariş hazırlanmağa başlayacaq.
          ${renderTransferBoxWithWhatsapp(state.paymentSettingsCache, order)}`;
      } else {
        const currentIdx = STATUS_STEPS.indexOf(data.status);
        tracker.className = 'tracker';
        tracker.innerHTML = STATUS_STEPS.map((step, idx) => {
          let cls = '';
          if (idx < currentIdx) cls = 'done';
          else if (idx === currentIdx) cls = 'current';
          return `
            <div class="track-step ${cls}">
              <div class="track-line"></div>
              <div class="track-dot">${idx < currentIdx ? '✓' : idx + 1}</div>
              <div class="track-label">${step}</div>
            </div>`;
        }).join('');
      }

      const historyEl = document.getElementById(`history-${orderId}`);
      historyEl.innerHTML = data.history.map((h) => `
        <div class="history-item"><span class="dot">●</span> <b>${h.status}</b> — ${new Date(h.created_at).toLocaleString('az-AZ')} ${h.note ? `— ${h.note}` : ''}</div>
      `).join('');

      // Sifariş "hazırlanır" mərhələsinə çatanda "Xəritədə bax" düyməsini göstər/gizlət
      const mapBtn = document.getElementById(`order-map-btn-${orderId}`);
      if (mapBtn) {
        mapBtn.classList.toggle('hidden', !canShowOrderMap(data.status));
      }

      if ((data.status === FINAL_STATUS || data.status === CANCELLED_STATUS) && state.pollTimers[orderId]) {
        clearInterval(state.pollTimers[orderId]);
        delete state.pollTimers[orderId];
      }
    }
  } catch (err) {
    // sakit uğursuzluq - polling növbəti dövrədə yenidən cəhd edəcək
    console.warn('Polling xətası:', err.message);
  }
}

// ---------- Dəstək söhbəti ----------
function startChatPolling() {
  stopChatPolling();
  state.chatPollTimer = setInterval(loadChatMessages, 3000);
}

function stopChatPolling() {
  if (state.chatPollTimer) {
    clearInterval(state.chatPollTimer);
    state.chatPollTimer = null;
  }
}

function startChatUnreadPolling() {
  stopChatUnreadPolling();
  pollChatUnread();
  state.chatUnreadTimer = setInterval(pollChatUnread, 8000);
}

function stopChatUnreadPolling() {
  if (state.chatUnreadTimer) {
    clearInterval(state.chatUnreadTimer);
    state.chatUnreadTimer = null;
  }
}

async function pollChatUnread() {
  if (!state.token) return;
  try {
    const data = await apiFetch('/chat/unread-count');
    document.querySelectorAll('.chat-badge-el').forEach((badge) => {
      if (data.total > 0) {
        badge.textContent = data.total;
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    });
    // Yalnız say əvvəlki bilinən dəyərdən artıbsa səs çal - beləliklə səhifə
    // ilk açılanda mövcud oxunmamış say üçün deyil, YENİ mesaj gələndə səslənir.
    if (state.chatUnreadPrev !== null && data.total > state.chatUnreadPrev) {
      playAlertSound();
    }
    state.chatUnreadPrev = data.total;
  } catch (err) {
    console.warn('Söhbət bildiriş xətası:', err.message);
  }
}

// ---------- Bildirişlər ----------
function startNotifUnreadPolling() {
  stopNotifUnreadPolling();
  pollNotifUnread();
  state.notifUnreadTimer = setInterval(pollNotifUnread, 8000);
}

function stopNotifUnreadPolling() {
  if (state.notifUnreadTimer) {
    clearInterval(state.notifUnreadTimer);
    state.notifUnreadTimer = null;
  }
}

async function pollNotifUnread() {
  if (!state.token) return;
  try {
    const data = await apiFetch('/notifications/unread-count');
    document.querySelectorAll('.notif-badge-el').forEach((badge) => {
      if (data.total > 0) {
        badge.textContent = data.total;
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    });
    // Yalnız say əvvəlki bilinən dəyərdən artıbsa səs çal - beləliklə səhifə
    // ilk açılanda mövcud oxunmamış say üçün deyil, YENİ bildiriş gələndə səslənir.
    if (state.notifUnreadPrev !== null && data.total > state.notifUnreadPrev) {
      playAlertSound();
    }
    state.notifUnreadPrev = data.total;
  } catch (err) {
    console.warn('Bildiriş sayı xətası:', err.message);
  }
}

// Profil görünüşü açıq olduğu müddətdə siyahını tez-tez yeniləyir - beləliklə
// admin panelindən edilən redaktə/silmə/aktiv-deaktiv dəyişiklikləri avtomatik görünür.
function startNotifListPolling() {
  stopNotifListPolling();
  state.notifListPollTimer = setInterval(loadNotifications, 5000);
}

function stopNotifListPolling() {
  if (state.notifListPollTimer) {
    clearInterval(state.notifListPollTimer);
    state.notifListPollTimer = null;
  }
}

// Profil bölməsi açılanda çağırılır - bildirişləri yükləyir və avtomatik oxunmuş kimi işarələyir
async function loadNotifications() {
  try {
    const items = await apiFetch('/notifications');
    state.notifications = items;
    renderNotifications(items);

    const hadUnread = items.some((n) => !n.is_read);
    if (hadUnread) {
      await apiFetch('/notifications/read-all', { method: 'PATCH' });
      state.notifications = items.map((n) => ({ ...n, is_read: true }));
    }
    pollNotifUnread();
  } catch (err) {
    console.warn('Bildirişlər yüklənmə xətası:', err.message);
  }
}

function renderNotifications(items) {
  const list = document.getElementById('notifications-list');
  const label = document.getElementById('notifications-unread-label');
  const unreadCount = items.filter((n) => !n.is_read).length;
  label.textContent = unreadCount > 0 ? `${unreadCount} oxunmamış` : '';

  if (items.length === 0) {
    list.innerHTML = '<p class="hint">Hələ bildirişiniz yoxdur.</p>';
    return;
  }

  list.innerHTML = items.map((n) => `
    <div class="notification-item ${n.is_read ? '' : 'unread'}">
      <span class="notification-icon">${NOTIFICATION_ICONS[n.type] || '🔔'}</span>
      <div class="notification-body">
        <div class="notification-title">${escapeHtml(n.title)}</div>
        <div class="notification-message">${escapeHtml(n.message)}</div>
        <div class="notification-time">${new Date(n.created_at).toLocaleString('az-AZ')}</div>
      </div>
    </div>
  `).join('');
}

async function loadChatMessages() {
  try {
    const messages = await apiFetch('/chat/messages');
    renderChatMessages(messages);
    pollChatUnread();
  } catch (err) {
    console.warn('Söhbət yüklənmə xətası:', err.message);
  }
}

function renderChatMessages(messages) {
  const container = document.getElementById('chat-messages');
  if (!container) return;
  const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 80;

  if (messages.length === 0) {
    container.innerHTML = '<div class="empty-state">Hələ mesaj yoxdur. Sualınızı bura yazın, Trendora dəstək komandası tezliklə cavab verəcək.</div>';
    return;
  }

  container.innerHTML = messages.map((m) => `
    <div class="chat-msg ${m.sender === 'customer' ? 'mine' : 'theirs'}">
      <div class="chat-bubble">${escapeHtml(m.text)}</div>
      <div class="chat-time">${m.sender === 'admin' ? 'Trendora Dəstək · ' : ''}${new Date(m.created_at).toLocaleTimeString('az-AZ', { hour: '2-digit', minute: '2-digit' })}</div>
    </div>
  `).join('');

  if (nearBottom) container.scrollTop = container.scrollHeight;
}

document.getElementById('chat-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = document.getElementById('chat-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  try {
    await apiFetch('/chat/messages', { method: 'POST', body: JSON.stringify({ text }) });
    loadChatMessages();
  } catch (err) {
    toast(err.message, true);
    input.value = text;
  }
});

// ---------- Profil ----------
function initialsOf(u) {
  const a = (u.name || '').trim()[0] || '';
  const b = (u.surname || '').trim()[0] || '';
  return (a + b).toUpperCase() || '?';
}

function renderProfile() {
  const u = state.user;
  state.pendingAvatarDataUrl = null;

  document.getElementById('profile-info').innerHTML = `
    <div class="profile-avatar-row">
      ${u.avatar_url
        ? `<img id="avatar-preview" class="profile-avatar" src="${u.avatar_url}" alt="Profil şəkli" />`
        : `<div id="avatar-preview-placeholder" class="profile-avatar-placeholder">${initialsOf(u)}</div>`}
      <div class="profile-avatar-actions">
        <input id="avatar-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onchange="onAvatarSelected(event)" />
        <p class="profile-avatar-hint">JPG, PNG, WEBP və ya GIF · maks. 5MB</p>
      </div>
    </div>

    <div class="profile-form">
      <div>
        <label for="p-name">Ad *</label>
        <input id="p-name" type="text" value="${(u.name || '').replace(/"/g, '&quot;')}" />
      </div>
      <div>
        <label for="p-surname">Soyad</label>
        <input id="p-surname" type="text" value="${(u.surname || '').replace(/"/g, '&quot;')}" />
      </div>
      <div>
        <label for="p-email">Email *</label>
        <input id="p-email" type="email" value="${(u.email || '').replace(/"/g, '&quot;')}" />
      </div>
      <div>
        <label for="p-phone">Telefon</label>
        <input id="p-phone" type="tel" value="${(u.phone || '').replace(/"/g, '&quot;')}" />
      </div>
      <div class="profile-form-row">
        <div>
          <label for="p-birthdate">Doğum tarixi</label>
          <input id="p-birthdate" type="date" value="${u.birth_date || ''}" />
        </div>
        <div>
          <label for="p-gender">Cins</label>
          <select id="p-gender">
            ${GENDER_OPTIONS.map((g) => `<option value="${g.value}" ${u.gender === g.value ? 'selected' : ''}>${g.label}</option>`).join('')}
          </select>
        </div>
      </div>
    </div>
    <div class="address-error" id="profile-error"></div>
    <button class="btn btn-primary" style="width:100%" onclick="saveProfile()">Profili yadda saxla</button>

    <hr class="profile-section-divider" />

    <p class="section-title">🔒 Şifrəni dəyiş</p>
    <div class="profile-form">
      <div>
        <label for="p-current-password">Cari şifrə</label>
        <input id="p-current-password" type="password" />
      </div>
      <div class="profile-form-row">
        <div>
          <label for="p-new-password">Yeni şifrə</label>
          <input id="p-new-password" type="password" />
        </div>
        <div>
          <label for="p-new-password-confirm">Yeni şifrə (təkrar)</label>
          <input id="p-new-password-confirm" type="password" />
        </div>
      </div>
    </div>
    <div class="address-error" id="password-error"></div>
    <button class="btn btn-secondary" style="width:100%" onclick="changePassword()">Şifrəni yenilə</button>

    <hr class="profile-section-divider" />

    <p class="section-title">🔐 Təhlükəsizlik — PIN</p>
    <div class="profile-row">
      <span>Cari PIN</span>
      <span>${u.pin_set ? '****' : 'Təyin olunmayıb'}</span>
    </div>
    <div class="profile-form" style="margin-top:10px;">
      ${u.pin_set ? `
        <div>
          <label for="p-current-pin">Cari PIN</label>
          <input id="p-current-pin" type="password" maxlength="4" inputmode="numeric" placeholder="****" />
        </div>
      ` : ''}
      <div class="profile-form-row">
        <div>
          <label for="p-new-pin">${u.pin_set ? 'Yeni PIN' : 'PIN təyin et'}</label>
          <input id="p-new-pin" type="password" maxlength="4" inputmode="numeric" placeholder="4 rəqəm" />
        </div>
        <div>
          <label for="p-new-pin-confirm">Yeni PIN (təkrar)</label>
          <input id="p-new-pin-confirm" type="password" maxlength="4" inputmode="numeric" placeholder="4 rəqəm" />
        </div>
      </div>
    </div>
    <div class="address-error" id="pin-error"></div>
    <button class="btn btn-secondary" style="width:100%" onclick="submitPin()">${u.pin_set ? 'PIN-i yenilə' : 'PIN təyin et'}</button>
  `;

  enhancePasswordToggles(document.getElementById('profile-info'));
}

function onAvatarSelected(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    state.pendingAvatarDataUrl = reader.result;
    const img = document.getElementById('avatar-preview');
    const placeholder = document.getElementById('avatar-preview-placeholder');
    if (img) {
      img.src = reader.result;
    } else if (placeholder) {
      placeholder.outerHTML = `<img id="avatar-preview" class="profile-avatar" src="${reader.result}" alt="Profil şəkli" />`;
    }
  };
  reader.readAsDataURL(file);
}

async function saveProfile() {
  const errorEl = document.getElementById('profile-error');
  errorEl.textContent = '';

  const name = document.getElementById('p-name').value.trim();
  const email = document.getElementById('p-email').value.trim();
  if (!name || !email) {
    errorEl.textContent = 'Ad və email tələb olunur.';
    return;
  }

  const payload = {
    name,
    surname: document.getElementById('p-surname').value.trim(),
    email,
    phone: document.getElementById('p-phone').value.trim(),
    birth_date: document.getElementById('p-birthdate').value,
    gender: document.getElementById('p-gender').value
  };

  try {
    if (state.pendingAvatarDataUrl) {
      const uploaded = await apiFetch('/auth/upload-avatar', {
        method: 'POST',
        body: JSON.stringify({ image: state.pendingAvatarDataUrl })
      });
      payload.avatar_url = uploaded.avatar_url;
    }
    const updated = await apiFetch('/auth/me', { method: 'PUT', body: JSON.stringify(payload) });
    state.user = updated;
    state.pendingAvatarDataUrl = null;
    localStorage.setItem('trendora_user', JSON.stringify(updated));
    toast('Profil yadda saxlanıldı.');
    renderProfile();
  } catch (err) {
    errorEl.textContent = err.message;
  }
}

async function changePassword() {
  const errorEl = document.getElementById('password-error');
  errorEl.textContent = '';

  const current_password = document.getElementById('p-current-password').value;
  const new_password = document.getElementById('p-new-password').value;
  const confirm = document.getElementById('p-new-password-confirm').value;

  if (!current_password || !new_password) {
    errorEl.textContent = 'Cari və yeni şifrəni daxil edin.';
    return;
  }
  if (new_password.length < 6) {
    errorEl.textContent = 'Yeni şifrə ən azı 6 simvol olmalıdır.';
    return;
  }
  if (new_password !== confirm) {
    errorEl.textContent = 'Yeni şifrələr uyğun gəlmir.';
    return;
  }

  try {
    await apiFetch('/auth/me/password', { method: 'PATCH', body: JSON.stringify({ current_password, new_password }) });
    toast('Şifrə yeniləndi.');
    document.getElementById('p-current-password').value = '';
    document.getElementById('p-new-password').value = '';
    document.getElementById('p-new-password-confirm').value = '';
  } catch (err) {
    errorEl.textContent = err.message;
  }
}

async function submitPin() {
  const errorEl = document.getElementById('pin-error');
  errorEl.textContent = '';

  const pinSet = Boolean(state.user.pin_set);
  const currentPinInput = document.getElementById('p-current-pin');
  const current_pin = pinSet && currentPinInput ? currentPinInput.value.trim() : undefined;
  const new_pin = document.getElementById('p-new-pin').value.trim();
  const confirm_pin = document.getElementById('p-new-pin-confirm').value.trim();

  if (pinSet && !current_pin) {
    errorEl.textContent = 'Cari PIN-i daxil edin.';
    return;
  }
  if (!/^\d{4}$/.test(new_pin)) {
    errorEl.textContent = 'PIN 4 rəqəmdən ibarət olmalıdır.';
    return;
  }
  if (new_pin !== confirm_pin) {
    errorEl.textContent = 'Yeni PIN-lər uyğun gəlmir.';
    return;
  }

  try {
    const updated = await apiFetch('/auth/me/pin', {
      method: 'PATCH',
      body: JSON.stringify({ current_pin, new_pin, confirm_pin })
    });
    state.user = updated;
    localStorage.setItem('trendora_user', JSON.stringify(updated));
    toast(pinSet ? 'PIN yeniləndi.' : 'PIN təyin edildi.');
    renderProfile();
  } catch (err) {
    errorEl.textContent = err.message;
  }
}

// ---------- Endirim Çarxı ----------
let wheelData = null;

async function checkWheelAvailability() {
  const navBtn = document.getElementById('wheel-nav-btn');
  if (!state.token) { navBtn.classList.add('hidden'); return; }
  try {
    const data = await apiFetch('/wheel/active');
    navBtn.classList.toggle('hidden', !data.campaign);
  } catch (err) {
    navBtn.classList.add('hidden');
  }
}

async function loadWheelView() {
  const container = document.getElementById('wheel-container');
  container.innerHTML = '<div class="empty-state">Yüklənir...</div>';
  try {
    wheelData = await apiFetch('/wheel/active');
  } catch (err) {
    container.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    return;
  }
  renderWheelView();
}

function renderWheelView() {
  const container = document.getElementById('wheel-container');
  if (!wheelData.campaign) {
    container.innerHTML = '<div class="empty-state">🎡 Hazırda aktiv endirim çarxı kampaniyası yoxdur. Daha sonra yenidən yoxlayın!</div>';
    return;
  }

  if (wheelData.already_spun) {
    const spin = wheelData.my_spin;
    const won = spin.sector.type === 'discount'
      ? `${spin.sector.discount_percent}% endirim`
      : spin.sector.gift_label;
    container.innerHTML = `
      <div class="wheel-result-card">
        <p class="wheel-result-emoji">🎉</p>
        <h3>Siz artıq fırlatmısınız!</h3>
        <p>Qazandığınız: <b>${escapeHtml(won)}</b></p>
        <div class="wheel-code-box">
          <span id="wheel-won-code">${escapeHtml(spin.promo_code.code)}</span>
          <button class="btn btn-secondary btn-sm" onclick="copyWheelCode()">Kopyala</button>
        </div>
        <p class="hint">${spin.promo_code.valid_until ? 'Etibarlıdır: ' + new Date(spin.promo_code.valid_until).toLocaleDateString('az-AZ') + ' tarixinədək' : 'Müddət limiti yoxdur'}</p>
        <p class="hint">Kodu səbətdə "Promokod" xanasına daxil edərək istifadə edə bilərsiniz.</p>
      </div>`;
    return;
  }

  const sectors = wheelData.sectors;
  const n = sectors.length;
  const slice = 360 / n;
  const gradientParts = sectors.map((s, i) => `${s.color} ${i * slice}deg ${(i + 1) * slice}deg`).join(', ');
  const labels = sectors.map((s, i) => {
    const center = i * slice + slice / 2;
    const rawText = s.type === 'discount' ? `${s.discount_percent}%` : (s.gift_label || '');
    const text = rawText.length > 12 ? rawText.slice(0, 10) + '…' : rawText;
    return `<div class="wheel-label" style="transform: rotate(${center}deg) translate(0,-108px) rotate(${-center}deg);">${escapeHtml(text)}</div>`;
  }).join('');

  container.innerHTML = `
    <div class="wheel-wrap">
      <div class="wheel-pointer">▼</div>
      <div class="wheel-disc" id="wheel-disc" style="background: conic-gradient(${gradientParts});">
        ${labels}
      </div>
    </div>
    <button class="btn btn-primary wheel-spin-btn" id="wheel-spin-btn" onclick="spinWheel()">Çarxı Fırlat!</button>
    <p class="hint">Hər istifadəçi yalnız 1 dəfə fırlada bilər.</p>
  `;
}

async function spinWheel() {
  const btn = document.getElementById('wheel-spin-btn');
  if (!btn || btn.disabled) return;
  btn.disabled = true;

  let result;
  try {
    result = await apiFetch('/wheel/spin', { method: 'POST' });
  } catch (err) {
    toast(err.message, true);
    btn.disabled = false;
    return;
  }

  const sectors = wheelData.sectors;
  const n = sectors.length;
  const slice = 360 / n;
  const idx = sectors.findIndex((s) => s.id === result.sector.id);
  const center = idx * slice + slice / 2;
  const jitter = (Math.random() - 0.5) * slice * 0.6;
  const rotation = 360 * 6 + ((360 - (center + jitter)) % 360);

  const disc = document.getElementById('wheel-disc');
  disc.style.transition = 'transform 4.5s cubic-bezier(0.17, 0.67, 0.12, 0.99)';
  disc.style.transform = `rotate(${rotation}deg)`;

  setTimeout(() => {
    wheelData.already_spun = true;
    wheelData.my_spin = { sector: result.sector, promo_code: result.promo_code };
    renderWheelView();
    toast('Təbriklər! Kampaniyanı qazandınız 🎉');
  }, 4700);
}

function copyWheelCode() {
  const el = document.getElementById('wheel-won-code');
  if (!el) return;
  navigator.clipboard.writeText(el.textContent).then(() => toast('Promo kod kopyalandı.')).catch(() => {});
}

// ---------- Footer: Haqqımızda + Əlaqə məlumatları (admin panelindən idarə olunur) ----------
async function loadCompanyInfo() {
  try {
    const info = await apiFetch('/company-info');
    const aboutEl = document.getElementById('footer-about-text');
    if (aboutEl && info.about_text) aboutEl.textContent = info.about_text;

    const emailEl = document.getElementById('footer-email-link');
    if (emailEl && info.contact_email) {
      emailEl.textContent = info.contact_email;
      emailEl.href = `mailto:${info.contact_email}`;
    }

    const phoneEl = document.getElementById('footer-phone-link');
    if (phoneEl && info.contact_phone) {
      phoneEl.textContent = info.contact_phone;
      phoneEl.href = `tel:${info.contact_phone.replace(/[^\d+]/g, '')}`;
    }

    const addressEl = document.getElementById('footer-address-text');
    if (addressEl && info.contact_address) addressEl.textContent = info.contact_address;
  } catch (err) {
    // Yüklənməsə standart (statik) footer mətnləri qalır
  }
}

// ---------- Başlanğıc ----------
enhancePasswordToggles(document);
renderCartBadge();
loadSoundSettings();
loadCompanyInfo();
if (state.token && state.user) {
  showView('shop');
  startChatUnreadPolling();
  startNotifUnreadPolling();
  checkWheelAvailability();
} else {
  showView('auth');
}
