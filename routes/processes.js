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
  const ops = db.prepare(`
    SELECT o.*, m.name AS machine_name, m.machine_group
    FROM operations o LEFT JOIN machines m ON m.id = o.machine_id
    WHERE o.process_id = ? ORDER BY o.seq
  `).all(id);
  ops.forEach(o => { try { o.params = JSON.parse(o.params_json); } catch { o.params = {}; } });
  const batch = Math.max(1, p.batch_size || 1);
  const totals = ops.reduce((s, o) => ({
    t_main: s.t_main + (o.t_main || 0),
    t_aux: s.t_aux + (o.t_aux || 0),
    t_piece: s.t_piece + (o.t_piece || 0),
    t_pz: s.t_pz + (o.t_pz || 0)
  }), { t_main: 0, t_aux: 0, t_piece: 0, t_pz: 0 });
  // Тшт.к = Тшт + Тпз/n; время цикла — на деталь и на партию (ГОСТ 3.1109-82)
  totals.t_piece_calc = totals.t_piece + totals.t_pz / batch;
  totals.cycle_part = totals.t_piece_calc;
  totals.cycle_batch = totals.t_piece * batch + totals.t_pz;
  res.json({ ...p, operations: ops, totals });
});

router.post('/', authenticate, requirePermission('processes.create'), (req, res) => {
  const { title, part_name, part_number, material, blank_type, description,
          batch_size, drawing_no, hardness, mass_kg } = req.body || {};
  if (!title) return res.status(400).json({ error: 'Заголовок обязателен' });
  const r = db.prepare(`
    INSERT INTO processes (title, part_name, part_number, material, blank_type, description, owner_id,
                           batch_size, drawing_no, hardness, mass_kg)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(title, part_name || '', part_number || '', material || '',
         blank_type || '', description || '', req.user.id,
         Math.max(1, Number(batch_size) || 1), drawing_no || '', hardness || '',
         Number.isFinite(Number(mass_kg)) && mass_kg !== '' && mass_kg !== null ? Number(mass_kg) : null);
  res.json({ id: r.lastInsertRowid });
});

router.put('/:id', authenticate, (req, res) => {
  const id = Number(req.params.id);
  const p = db.prepare('SELECT * FROM processes WHERE id = ?').get(id);
  if (!p) return res.status(404).json({ error: 'Не найдено' });
  if (!canEdit(req.user, p)) return res.status(403).json({ error: 'Нет прав' });
  const { title, part_name, part_number, material, blank_type, description, status,
          batch_size, drawing_no, hardness, mass_kg } = req.body || {};
  if (status && status === 'approved' && !req.user.permissions.includes('processes.approve')) {
    return res.status(403).json({ error: 'Нет прав на утверждение' });
  }
  db.prepare(`
    UPDATE processes SET title=?, part_name=?, part_number=?, material=?, blank_type=?,
      description=?, status=?, batch_size=?, drawing_no=?, hardness=?, mass_kg=?,
      updated_at=datetime('now')
    WHERE id = ?
  `).run(title ?? p.title, part_name ?? p.part_name, part_number ?? p.part_number,
         material ?? p.material, blank_type ?? p.blank_type, description ?? p.description,
         status ?? p.status,
         batch_size !== undefined ? Math.max(1, Number(batch_size) || 1) : p.batch_size,
         drawing_no ?? p.drawing_no, hardness ?? p.hardness,
         mass_kg !== undefined ? (Number.isFinite(Number(mass_kg)) && mass_kg !== '' && mass_kg !== null ? Number(mass_kg) : null) : p.mass_kg,
         id);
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
  const { seq, op_type, name, equipment, tooling, params, t_main, t_aux, notes,
          machine_id, op_code, t_pz, t_piece } = req.body || {};
  if (!op_type || !name) return res.status(400).json({ error: 'Тип и название обязательны' });
  const tm = Number(t_main) || 0;
  const ta = Number(t_aux) || 0;
  // t_piece может включать Тобс.отл (расчёт мастера); иначе То+Тв
  const tp = Number(t_piece) || tm + ta;
  const r = db.prepare(`
    INSERT INTO operations (process_id, seq, op_type, name, equipment, tooling, params_json,
      t_main, t_aux, t_piece, notes, machine_id, op_code, t_pz)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(pid, seq || 1, op_type, name, equipment || '', tooling || '',
         JSON.stringify(params || {}), tm, ta, tp, notes || '',
         Number(machine_id) || null, op_code || '', Number(t_pz) || 0);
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
  const { seq, op_type, name, equipment, tooling, params, t_main, t_aux, notes,
          machine_id, op_code, t_pz, t_piece } = req.body || {};
  const tm = t_main !== undefined ? Number(t_main) : cur.t_main;
  const ta = t_aux !== undefined ? Number(t_aux) : cur.t_aux;
  const tp = t_piece !== undefined ? Number(t_piece) : (t_main !== undefined || t_aux !== undefined ? tm + ta : cur.t_piece);
  db.prepare(`
    UPDATE operations SET seq=?, op_type=?, name=?, equipment=?, tooling=?, params_json=?,
      t_main=?, t_aux=?, t_piece=?, notes=?, machine_id=?, op_code=?, t_pz=? WHERE id = ?
  `).run(seq ?? cur.seq, op_type ?? cur.op_type, name ?? cur.name,
         equipment ?? cur.equipment, tooling ?? cur.tooling,
         params ? JSON.stringify(params) : cur.params_json,
         tm, ta, tp, notes ?? cur.notes,
         machine_id !== undefined ? (Number(machine_id) || null) : cur.machine_id,
         op_code ?? cur.op_code,
         t_pz !== undefined ? (Number(t_pz) || 0) : cur.t_pz, opId);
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
