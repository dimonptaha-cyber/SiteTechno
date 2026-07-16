const express = require('express');
const { db } = require('../db/database');
const { authenticate, requirePermission } = require('../middleware/auth');

const router = express.Router();
router.use(authenticate);

const NUM_FIELDS = ['n_min', 'n_max', 'power_kw', 'torque_nm', 'feed_min', 'feed_max',
  'travel_x', 'travel_y', 'travel_z', 'max_diameter', 'tool_positions', 'accuracy_um'];
const TEXT_FIELDS = ['name', 'machine_group', 'subtype', 'cnc_system', 'feed_unit',
  'travels_note', 'max_size_note', 'notes'];

function parseMachine(body, current = {}) {
  const m = {};
  TEXT_FIELDS.forEach(f => { m[f] = body[f] !== undefined ? String(body[f]) : (current[f] ?? ''); });
  NUM_FIELDS.forEach(f => {
    if (body[f] !== undefined) {
      const v = Number(body[f]);
      m[f] = body[f] === '' || body[f] === null || !Number.isFinite(v) ? null : v;
    } else m[f] = current[f] ?? null;
  });
  m.ops_json = body.ops !== undefined
    ? JSON.stringify(Array.isArray(body.ops) ? body.ops : [])
    : (current.ops_json ?? '[]');
  m.passport_verified = body.passport_verified !== undefined
    ? (body.passport_verified ? 1 : 0)
    : (current.passport_verified ?? 0);
  return m;
}

function withOps(row) {
  let ops = [];
  try { ops = JSON.parse(row.ops_json); } catch { /* повреждённый JSON — пустой список */ }
  return { ...row, ops };
}

router.get('/', requirePermission('machines.read', 'calculators.use'), (req, res) => {
  const rows = db.prepare('SELECT * FROM machines ORDER BY machine_group, name').all();
  res.json(rows.map(withOps));
});

router.get('/:id', requirePermission('machines.read', 'calculators.use'), (req, res) => {
  const row = db.prepare('SELECT * FROM machines WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Станок не найден' });
  res.json(withOps(row));
});

router.post('/', requirePermission('machines.write'), (req, res) => {
  if (!req.body || !req.body.name || !req.body.machine_group) {
    return res.status(400).json({ error: 'Наименование и группа станка обязательны' });
  }
  const m = parseMachine(req.body);
  const r = db.prepare(`
    INSERT INTO machines (name, machine_group, subtype, cnc_system, n_min, n_max, power_kw, torque_nm,
      feed_min, feed_max, feed_unit, travel_x, travel_y, travel_z, travels_note,
      max_diameter, max_size_note, tool_positions, accuracy_um, ops_json, notes, passport_verified)
    VALUES (@name, @machine_group, @subtype, @cnc_system, @n_min, @n_max, @power_kw, @torque_nm,
      @feed_min, @feed_max, @feed_unit, @travel_x, @travel_y, @travel_z, @travels_note,
      @max_diameter, @max_size_note, @tool_positions, @accuracy_um, @ops_json, @notes, @passport_verified)
  `).run(m);
  res.json({ id: r.lastInsertRowid });
});

router.put('/:id', requirePermission('machines.write'), (req, res) => {
  const id = Number(req.params.id);
  const cur = db.prepare('SELECT * FROM machines WHERE id = ?').get(id);
  if (!cur) return res.status(404).json({ error: 'Станок не найден' });
  const m = parseMachine(req.body || {}, cur);
  db.prepare(`
    UPDATE machines SET name=@name, machine_group=@machine_group, subtype=@subtype, cnc_system=@cnc_system,
      n_min=@n_min, n_max=@n_max, power_kw=@power_kw, torque_nm=@torque_nm,
      feed_min=@feed_min, feed_max=@feed_max, feed_unit=@feed_unit,
      travel_x=@travel_x, travel_y=@travel_y, travel_z=@travel_z, travels_note=@travels_note,
      max_diameter=@max_diameter, max_size_note=@max_size_note,
      tool_positions=@tool_positions, accuracy_um=@accuracy_um,
      ops_json=@ops_json, notes=@notes, passport_verified=@passport_verified
    WHERE id = ${id}
  `).run(m);
  res.json({ ok: true });
});

// Дублирование карточки станка как шаблона для похожего оборудования
router.post('/:id/duplicate', requirePermission('machines.write'), (req, res) => {
  const cur = db.prepare('SELECT * FROM machines WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'Станок не найден' });
  const r = db.prepare(`
    INSERT INTO machines (name, machine_group, subtype, cnc_system, n_min, n_max, power_kw, torque_nm,
      feed_min, feed_max, feed_unit, travel_x, travel_y, travel_z, travels_note,
      max_diameter, max_size_note, tool_positions, accuracy_um, ops_json, notes, passport_verified)
    SELECT name || ' (копия)', machine_group, subtype, cnc_system, n_min, n_max, power_kw, torque_nm,
      feed_min, feed_max, feed_unit, travel_x, travel_y, travel_z, travels_note,
      max_diameter, max_size_note, tool_positions, accuracy_um, ops_json, notes, 0
    FROM machines WHERE id = ?
  `).run(cur.id);
  res.json({ id: r.lastInsertRowid });
});

router.delete('/:id', requirePermission('machines.write'), (req, res) => {
  const id = Number(req.params.id);
  const used = db.prepare('SELECT COUNT(*) c FROM operations WHERE machine_id = ?').get(id).c;
  if (used > 0) return res.status(400).json({ error: `Станок используется в ${used} операциях техпроцессов` });
  db.prepare('DELETE FROM machines WHERE id = ?').run(id);
  res.json({ ok: true });
});

module.exports = router;
