require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');

const { connectDB } = require('./db/mongoose');

const authRoutes = require('./routes/auth');
const categoryRoutes = require('./routes/categories');
const productRoutes = require('./routes/products');
const orderRoutes = require('./routes/orders');
const promoRoutes = require('./routes/promocodes');
const chatRoutes = require('./routes/chat');
const adminRoutes = require('./routes/admins');
const warehouseRoutes = require('./routes/warehouse');
const financeRoutes = require('./routes/finance');
const salesAnalyticsRoutes = require('./routes/salesAnalytics');
const customerAnalyticsRoutes = require('./routes/customerAnalytics');
const wheelRoutes = require('./routes/wheel');
const brandRoutes = require('./routes/brands');
const socialLinksRoutes = require('./routes/socialLinks');
const paymentSettingsRoutes = require('./routes/paymentSettings');
const deliverySettingsRoutes = require('./routes/deliverySettings');
const notificationRoutes = require('./routes/notifications');
const adminNotificationRoutes = require('./routes/adminNotifications');
const soundSettingsRoutes = require('./routes/soundSettings');
const companyInfoRoutes = require('./routes/companyInfo');

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors());
app.use(express.json({ limit: '10mb' }));

// API route-ları
app.use('/api/auth', authRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/promocodes', promoRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/admins', adminRoutes);
app.use('/api/warehouse', warehouseRoutes);
app.use('/api/finance', financeRoutes);
app.use('/api/sales-analytics', salesAnalyticsRoutes);
app.use('/api/customer-analytics', customerAnalyticsRoutes);
app.use('/api/wheel', wheelRoutes);
app.use('/api/brands', brandRoutes);
app.use('/api/social-links', socialLinksRoutes);
app.use('/api/payment-settings', paymentSettingsRoutes);
app.use('/api/delivery-settings', deliverySettingsRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/admin-notifications', adminNotificationRoutes);
app.use('/api/sound-settings', soundSettingsRoutes);
app.use('/api/company-info', companyInfoRoutes);

// Yüklənmiş məhsul şəkilləri
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Statik frontend faylları (admin və müştəri panelləri)
app.use('/admin', express.static(path.join(__dirname, '..', 'frontend', 'admin')));
app.use('/', express.static(path.join(__dirname, '..', 'frontend', 'customer')));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Trendora API işləyir 🚀' });
});

app.use((req, res) => {
  res.status(404).json({ error: 'Endpoint tapılmadı.' });
});

// Qlobal xəta emalı middleware-i (asyncHandler-dən keçən bütün route xətaları buraya düşür)
app.use((err, req, res, next) => {
  console.error('❌ Server xətası:', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Daxili server xətası baş verdi.' });
});

async function start() {
  try {
    await connectDB();
    console.log('✅ MongoDB Atlas-a uğurla qoşuldu');
  } catch (err) {
    console.error('❌ MongoDB-yə qoşulma zamanı xəta baş verdi:', err.message);
    console.error('   Zəhmət olmasa `.env` faylında MONGODB_URI-nin düzgün təyin olunduğunu yoxlayın.');
    process.exit(1);
  }

  app.listen(PORT, () => {
    console.log(`\n✅ Trendora backend http://localhost:${PORT} ünvanında işə düşdü`);
    console.log(`   Müştəri paneli: http://localhost:${PORT}/`);
    console.log(`   Admin paneli:   http://localhost:${PORT}/admin/\n`);
  });
}

start();
