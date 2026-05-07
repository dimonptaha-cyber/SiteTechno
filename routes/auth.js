const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db/database');
const { signToken, authenticate } = require('../middleware/auth');

const router = express.Router();

router.post('/register', (req, res) => {
  const { username, email, password, full_name } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Логин и пароль обязательны' });
  if (password.length < 6) return res.status(400).json({ error: 'Пароль не короче 6 символов' });

  const exists = db.prepare('SELECT id FROM users WHERE username = ? OR email = ?').get(username, email || '');
  if (exists) return res.status(409).json({ error: 'Пользователь уже существует' });

  const guestRole = db.prepare("SELECT id FROM roles WHERE name = 'technologist'").get();
  const hash = bcrypt.hashSync(password, 10);
  const result = db.prepare(`
    INSERT INTO users (username, email, full_name, password_hash, role_id)
    VALUES (?, ?, ?, ?, ?)
  `).run(username, email || null, full_name || '', hash, guestRole.id);

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid);
  const token = signToken(user);
  res.cookie('token', token, { httpOnly: true, sameSite: 'lax' });
  res.json({ token, user: { id: user.id, username: user.username } });
});

router.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Логин и пароль обязательны' });

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !user.is_active) return res.status(401).json({ error: 'Неверный логин или пароль' });
  if (!bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }
  const token = signToken(user);
  res.cookie('token', token, { httpOnly: true, sameSite: 'lax' });
  res.json({ token, user: { id: user.id, username: user.username } });
});

router.post('/logout', (req, res) => {
  res.clearCookie('token');
  res.json({ ok: true });
});

router.get('/me', authenticate, (req, res) => {
  res.json({
    id: req.user.id,
    username: req.user.username,
    email: req.user.email,
    full_name: req.user.full_name,
    role: { id: req.user.role_id, name: req.user.role_name, display: req.user.role_display },
    permissions: req.user.permissions
  });
});

module.exports = router;
