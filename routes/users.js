const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db/database');
const { authenticate, requirePermission } = require('../middleware/auth');

const router = express.Router();

router.get('/', authenticate, requirePermission('users.read'), (req, res) => {
  const rows = db.prepare(`
    SELECT u.id, u.username, u.email, u.full_name, u.is_active, u.created_at,
           r.id AS role_id, r.name AS role_name, r.display_name AS role_display
    FROM users u JOIN roles r ON r.id = u.role_id
    ORDER BY u.id
  `).all();
  res.json(rows);
});

router.post('/', authenticate, requirePermission('users.create'), (req, res) => {
  const { username, email, password, full_name, role_id } = req.body || {};
  if (!username || !password || !role_id) {
    return res.status(400).json({ error: 'Логин, пароль и роль обязательны' });
  }
  const role = db.prepare('SELECT id FROM roles WHERE id = ?').get(role_id);
  if (!role) return res.status(400).json({ error: 'Роль не найдена' });
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (exists) return res.status(409).json({ error: 'Пользователь уже существует' });
  const hash = bcrypt.hashSync(password, 10);
  const r = db.prepare(`
    INSERT INTO users (username, email, full_name, password_hash, role_id)
    VALUES (?, ?, ?, ?, ?)
  `).run(username, email || null, full_name || '', hash, role_id);
  res.json({ id: r.lastInsertRowid });
});

router.put('/:id', authenticate, requirePermission('users.update'), (req, res) => {
  const id = Number(req.params.id);
  const { email, full_name, role_id, is_active, password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) return res.status(404).json({ error: 'Не найдено' });

  const fields = [];
  const params = [];
  if (email !== undefined) { fields.push('email = ?'); params.push(email); }
  if (full_name !== undefined) { fields.push('full_name = ?'); params.push(full_name); }
  if (role_id !== undefined) { fields.push('role_id = ?'); params.push(role_id); }
  if (is_active !== undefined) { fields.push('is_active = ?'); params.push(is_active ? 1 : 0); }
  if (password) { fields.push('password_hash = ?'); params.push(bcrypt.hashSync(password, 10)); }
  if (!fields.length) return res.json({ ok: true });
  params.push(id);
  db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  res.json({ ok: true });
});

router.delete('/:id', authenticate, requirePermission('users.delete'), (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) return res.status(400).json({ error: 'Нельзя удалить самого себя' });
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.json({ ok: true });
});

module.exports = router;
