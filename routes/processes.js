const express = require('express');
const { db } = require('../db/database');
const { authenticate, requirePermission } = require('../middleware/auth');

const router = express.Router();

function canSee(user, p) {
  if (user.permissions.includes('processes.read.all')) return true;
  if (user.permissions.includes('processes.read.own') && p.owner_id === user.id) return true;
  return false;
}
function canEdit(user, p) {
  if (user.permissions.includes('processes.update.all')) return true;
  if (user.permissions.includes('processes.update.own') && p.owner_id === user.id) return true;
  return false;
}
function canDelete(user, p) {
  if (user.permissions.includes('processes.delete.all')) return true;
  if (user.permissions.includes('processes.delete.own') && p.owner_id === user.id) return true;
  return false;
}

router.get('/', authenticate, (req, res) => {
  const all = req.user.permissions.includes('processes.read.all');
  const own = req.user.permissions.includes('processes.read.own');
  if (!all && !own) return res.status(403).json({ error: 'Нет прав' });
  const rows = all
    ? db.prepare(`
        SELECT p.*, u.username AS owner_name
        FROM processes p JOIN users u ON u.id = p.owner_id
        ORDER BY p.updated_at DESC
      `).all()
    : db.prepare(`
        SELECT p.*, u.username AS owner_name
        FROM processes p JOIN users u ON u.id = p.owner_id
        WHERE p.owner_id = ?
        ORDER BY p.updated_at DESC
      `).all(req.user.id);
  res.json(rows);
});

router.get('/:id', authenticate, (req, res) => {
  const id = Number(req.params.id);
  const p = db.prepare(`
    SELECT p.*, u.username AS owner_name FROM processes p
    JOIN users u ON u.id = p.owner_id WHERE p.id = ?
  `).get(id);
  if (!p) return res.status(404).json({ error: 'Не найдено' });
  if (!canSee(req.user, p)) return res.status(403).json({ error: 'Нет прав' });
  const ops = db.prepare('SELECT * FROM operations WHERE process_id = ? ORDER BY seq').all(id);
  ops.forEach(o => { try { o.params = JSON.parse(o.params_json); } catch { o.params = {}; } });
  const totals = ops.reduce((s, o) => ({
    t_main: s.t_main + (o.t_main || 0),
    t_aux: s.t_aux + (o.t_aux || 0),
    t_piece: s.t_piece + (o.t_piece || 0)
  }), { t_main: 0, t_aux: 0, t_piece: 0 });
  res.json({ ...p, operations: ops, totals });
});

router.post('/', authenticate, requirePermission('processes.create'), (req, res) => {
  const { title, part_name, part_number, material, blank_type, description } = req.body || {};
  if (!title) return res.status(400).json({ error: 'Заголовок обязателен' });
  const r = db.prepare(`
    INSERT INTO processes (title, part_name, part_number, material, blank_type, description, owner_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(title, part_name || '', part_number || '', material || '',
         blank_type || '', description || '', req.user.id);
  res.json({ id: r.lastInsertRowid });
});

router.put('/:id', authenticate, (req, res) => {
  const id = Number(req.params.id);
  const p = db.prepare('SELECT * FROM processes WHERE id = ?').get(id);
  if (!p) return res.status(404).json({ error: 'Не найдено' });
  if (!canEdit(req.user, p)) return res.status(403).json({ error: 'Нет прав' });
  const { title, part_name, part_number, material, blank_type, description, status } = req.body || {};
  if (status && status === 'approved' && !req.user.permissions.includes('processes.approve')) {
    return res.status(403).json({ error: 'Нет прав на утверждение' });
  }
  db.prepare(`
    UPDATE processes SET title=?, part_name=?, part_number=?, material=?, blank_type=?,
      description=?, status=?, updated_at=datetime('now')
    WHERE id = ?
  `).run(title ?? p.title, part_name ?? p.part_name, part_number ?? p.part_number,
         material ?? p.material, blank_type ?? p.blank_type, description ?? p.description,
         status ?? p.status, id);
  res.json({ ok: true });
});

router.delete('/:id', authenticate, (req, res) => {
  const id = Number(req.params.id);
  const p = db.prepare('SELECT * FROM processes WHERE id = ?').get(id);
  if (!p) return res.status(404).json({ error: 'Не найдено' });
  if (!canDelete(req.user, p)) return res.status(403).json({ error: 'Нет прав' });
  db.prepare('DELETE FROM processes WHERE id = ?').run(id);
  res.json({ ok: true });
});

router.post('/:id/operations', authenticate, (req, res) => {
  const pid = Number(req.params.id);
  const p = db.prepare('SELECT * FROM processes WHERE id = ?').get(pid);
  if (!p) return res.status(404).json({ error: 'Не найдено' });
  if (!canEdit(req.user, p)) return res.status(403).json({ error: 'Нет прав' });
  const { seq, op_type, name, equipment, tooling, params, t_main, t_aux, notes } = req.body || {};
  if (!op_type || !name) return res.status(400).json({ error: 'Тип и название обязательны' });
  const tm = Number(t_main) || 0;
  const ta = Number(t_aux) || 0;
  const r = db.prepare(`
    INSERT INTO operations (process_id, seq, op_type, name, equipment, tooling, params_json,
      t_main, t_aux, t_piece, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(pid, seq || 1, op_type, name, equipment || '', tooling || '',
         JSON.stringify(params || {}), tm, ta, tm + ta, notes || '');
  db.prepare("UPDATE processes SET updated_at = datetime('now') WHERE id = ?").run(pid);
  res.json({ id: r.lastInsertRowid });
});

router.put('/:id/operations/:opId', authenticate, (req, res) => {
  const pid = Number(req.params.id);
  const opId = Number(req.params.opId);
  const p = db.prepare('SELECT * FROM processes WHERE id = ?').get(pid);
  if (!p || !canEdit(req.user, p)) return res.status(403).json({ error: 'Нет прав' });
  const cur = db.prepare('SELECT * FROM operations WHERE id = ? AND process_id = ?').get(opId, pid);
  if (!cur) return res.status(404).json({ error: 'Не найдено' });
  const { seq, op_type, name, equipment, tooling, params, t_main, t_aux, notes } = req.body || {};
  const tm = t_main !== undefined ? Number(t_main) : cur.t_main;
  const ta = t_aux !== undefined ? Number(t_aux) : cur.t_aux;
  db.prepare(`
    UPDATE operations SET seq=?, op_type=?, name=?, equipment=?, tooling=?, params_json=?,
      t_main=?, t_aux=?, t_piece=?, notes=? WHERE id = ?
  `).run(seq ?? cur.seq, op_type ?? cur.op_type, name ?? cur.name,
         equipment ?? cur.equipment, tooling ?? cur.tooling,
         params ? JSON.stringify(params) : cur.params_json,
         tm, ta, tm + ta, notes ?? cur.notes, opId);
  db.prepare("UPDATE processes SET updated_at = datetime('now') WHERE id = ?").run(pid);
  res.json({ ok: true });
});

router.delete('/:id/operations/:opId', authenticate, (req, res) => {
  const pid = Number(req.params.id);
  const opId = Number(req.params.opId);
  const p = db.prepare('SELECT * FROM processes WHERE id = ?').get(pid);
  if (!p || !canEdit(req.user, p)) return res.status(403).json({ error: 'Нет прав' });
  db.prepare('DELETE FROM operations WHERE id = ? AND process_id = ?').run(opId, pid);
  res.json({ ok: true });
});

module.exports = router;
