const express = require('express');
const { db, getRolePermissions } = require('../db/database');
const { authenticate, requirePermission } = require('../middleware/auth');

const router = express.Router();

router.get('/', authenticate, requirePermission('roles.read'), (req, res) => {
  const roles = db.prepare('SELECT * FROM roles ORDER BY id').all();
  const result = roles.map(r => ({
    ...r,
    permissions: getRolePermissions(r.id)
  }));
  res.json(result);
});

router.get('/permissions', authenticate, requirePermission('roles.read'), (req, res) => {
  const perms = db.prepare('SELECT * FROM permissions ORDER BY code').all();
  res.json(perms);
});

router.post('/', authenticate, requirePermission('roles.create'), (req, res) => {
  const { name, display_name, description, permission_codes } = req.body || {};
  if (!name || !display_name) return res.status(400).json({ error: 'Имя и название обязательны' });
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
    return res.status(400).json({ error: 'Имя роли — только латиница, цифры и _' });
  }
  const exists = db.prepare('SELECT id FROM roles WHERE name = ?').get(name);
  if (exists) return res.status(409).json({ error: 'Роль уже существует' });
  const r = db.prepare(`
    INSERT INTO roles (name, display_name, description, is_system) VALUES (?, ?, ?, 0)
  `).run(name, display_name, description || '');
  const roleId = r.lastInsertRowid;
  if (Array.isArray(permission_codes)) {
    const link = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)');
    for (const code of permission_codes) {
      const p = db.prepare('SELECT id FROM permissions WHERE code = ?').get(code);
      if (p) link.run(roleId, p.id);
    }
  }
  res.json({ id: roleId });
});

router.put('/:id', authenticate, requirePermission('roles.update'), (req, res) => {
  const id = Number(req.params.id);
  const role = db.prepare('SELECT * FROM roles WHERE id = ?').get(id);
  if (!role) return res.status(404).json({ error: 'Не найдено' });
  const { display_name, description, permission_codes } = req.body || {};

  const fields = [];
  const params = [];
  if (display_name !== undefined) { fields.push('display_name = ?'); params.push(display_name); }
  if (description !== undefined) { fields.push('description = ?'); params.push(description); }
  if (fields.length) {
    params.push(id);
    db.prepare(`UPDATE roles SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  }

  if (Array.isArray(permission_codes)) {
    if (role.name === 'admin') {
      return res.status(400).json({ error: 'Права роли admin изменять нельзя' });
    }
    db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(id);
    const link = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)');
    for (const code of permission_codes) {
      const p = db.prepare('SELECT id FROM permissions WHERE code = ?').get(code);
      if (p) link.run(id, p.id);
    }
  }
  res.json({ ok: true });
});

router.delete('/:id', authenticate, requirePermission('roles.delete'), (req, res) => {
  const id = Number(req.params.id);
  const role = db.prepare('SELECT * FROM roles WHERE id = ?').get(id);
  if (!role) return res.status(404).json({ error: 'Не найдено' });
  if (role.is_system) return res.status(400).json({ error: 'Системную роль удалить нельзя' });
  const inUse = db.prepare('SELECT COUNT(*) AS c FROM users WHERE role_id = ?').get(id).c;
  if (inUse > 0) return res.status(400).json({ error: 'Роль назначена пользователям' });
  db.prepare('DELETE FROM roles WHERE id = ?').run(id);
  res.json({ ok: true });
});

module.exports = router;
