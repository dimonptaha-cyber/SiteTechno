const jwt = require('jsonwebtoken');
const { db, getUserPermissions } = require('../db/database');

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

function signToken(user) {
  return jwt.sign(
    { id: user.id, username: user.username, role_id: user.role_id },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

function authenticate(req, res, next) {
  const auth = req.headers.authorization || '';
  let token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token && req.cookies) token = req.cookies.token;
  if (!token) return res.status(401).json({ error: 'Не авторизован' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.prepare(`
      SELECT u.id, u.username, u.email, u.full_name, u.role_id, u.is_active,
             r.name AS role_name, r.display_name AS role_display
      FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.id = ?
    `).get(payload.id);
    if (!user || !user.is_active) return res.status(401).json({ error: 'Учётная запись недоступна' });
    user.permissions = getUserPermissions(user.id);
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: 'Недействительный токен' });
  }
}

function requirePermission(...codes) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Не авторизован' });
    const has = codes.some(c => req.user.permissions.includes(c));
    if (!has) return res.status(403).json({ error: 'Недостаточно прав', required: codes });
    next();
  };
}

module.exports = { signToken, authenticate, requirePermission, JWT_SECRET };
