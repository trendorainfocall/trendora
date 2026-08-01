const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'trendora-dev-secret-CHANGE-IN-PRODUCTION';

// Admin tərəfli rol iyerarxiyası (ən yüksəkdən ən aşağıya)
// - super_admin: hər şeyə icazəlidir, o cümlədən admin yaratmaq/silmək
// - admin: gündəlik idarəetmə (məhsul, sifariş və s.) + admin redaktəsi/aktivləşdirmə
// - operator: yalnız məhdud, gündəlik əməliyyat işləri (admin siyahısına baxa bilər, dəyişiklik edə bilməz)
const ADMIN_ROLES = ['super_admin', 'admin', 'operator'];

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Token tapılmadı. Zəhmət olmasa daxil olun.' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Token etibarsızdır və ya vaxtı bitib.' });
    req.user = user;
    next();
  });
}

// İstənilən admin tipli rol (super_admin | admin | operator) üçün açıq
function requireAdmin(req, res, next) {
  if (!req.user || !ADMIN_ROLES.includes(req.user.role)) {
    return res.status(403).json({ error: 'Bu əməliyyat üçün admin səlahiyyəti tələb olunur.' });
  }
  next();
}

// Yalnız super_admin və admin rollarına açıq (operator xaric)
function requireAdminManager(req, res, next) {
  if (!req.user || !['super_admin', 'admin'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Bu əməliyyat üçün Admin və ya Super Admin səlahiyyəti tələb olunur.' });
  }
  next();
}

// Yalnız super_admin roluna açıq (yeni admin yaratmaq/silmək kimi kritik əməliyyatlar)
function requireSuperAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'Bu əməliyyat üçün Super Admin səlahiyyəti tələb olunur.' });
  }
  next();
}

module.exports = {
  authenticateToken,
  requireAdmin,
  requireAdminManager,
  requireSuperAdmin,
  ADMIN_ROLES,
  JWT_SECRET
};
