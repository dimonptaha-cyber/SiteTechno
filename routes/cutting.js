// API модуля «Режимы резания»: определения операций, расчёт,
// справочники коэффициентов/инструмента/нормативов, настройки предприятия.
const express = require('express');
const { db } = require('../db/database');
const { authenticate, requirePermission } = require('../middleware/auth');
const engine = require('../services/cuttingEngine');

const router = express.Router();
router.use(authenticate);

const canRead = requirePermission('references.read', 'calculators.use');
const canWrite = requirePermission('references.write');

// --- определения для мастера операций ---
router.get('/defs', canRead, (req, res) => {
  res.json({
    op_defs: engine.OP_DEFS,
    op_fields: engine.OP_FIELDS,
    machine_groups: engine.MACHINE_GROUPS,
    material_families: engine.MATERIAL_FAMILIES
  });
});

// --- расчёт режимов (мастер операций и автономный калькулятор) ---
router.post('/calc', requirePermission('calculators.use'), (req, res) => {
  const result = engine.calculate(req.body || {});
  if (!result.ok) return res.status(400).json(result);
  res.json(result);
});

// --- инструментальные материалы ---
router.get('/tools', canRead, (req, res) => {
  res.json(db.prepare('SELECT * FROM tool_materials ORDER BY class, code').all());
});
router.post('/tools', canWrite, (req, res) => {
  const { code, name, class: cls, kuv, notes } = req.body || {};
  if (!code || !name || !cls) return res.status(400).json({ error: 'Код, название и класс обязательны' });
  const r = db.prepare('INSERT INTO tool_materials (code, name, class, kuv, notes) VALUES (?, ?, ?, ?, ?)')
    .run(code, name, cls, Number(kuv) || 1.0, notes || '');
  res.json({ id: r.lastInsertRowid });
});
router.put('/tools/:id', canWrite, (req, res) => {
  const cur = db.prepare('SELECT * FROM tool_materials WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'Не найдено' });
  const b = req.body || {};
  db.prepare('UPDATE tool_materials SET code=?, name=?, class=?, kuv=?, notes=? WHERE id=?')
    .run(b.code ?? cur.code, b.name ?? cur.name, b.class ?? cur.class,
         b.kuv !== undefined ? Number(b.kuv) : cur.kuv, b.notes ?? cur.notes, cur.id);
  res.json({ ok: true });
});
router.delete('/tools/:id', canWrite, (req, res) => {
  db.prepare('DELETE FROM tool_materials WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// --- коэффициенты Cv/Cp ---
const COEF_NUM = ['cv', 'qv', 'xv', 'yv', 'uv', 'pv', 'm', 't_default',
  'cp', 'xp', 'yp', 'np', 'up', 'qp', 'wp', 'cm', 'qm', 'ym'];
router.get('/coefficients', canRead, (req, res) => {
  res.json(db.prepare('SELECT * FROM cutting_coefficients ORDER BY op_family, material_family, tool_class').all());
});
router.post('/coefficients', canWrite, (req, res) => {
  const b = req.body || {};
  if (!b.op_family || !b.material_family || !b.tool_class || b.cv === undefined) {
    return res.status(400).json({ error: 'Группа операций, материал, инструмент и Cv обязательны' });
  }
  const vals = { op_family: b.op_family, op_code: b.op_code || '', material_family: b.material_family, tool_class: b.tool_class, notes: b.notes || '' };
  COEF_NUM.forEach(f => {
    const v = Number(b[f]);
    vals[f] = b[f] === '' || b[f] === undefined || b[f] === null || !Number.isFinite(v) ? null : v;
  });
  if (vals.cv === null) return res.status(400).json({ error: 'Cv должен быть числом' });
  ['qv', 'xv', 'yv', 'uv', 'pv', 'up', 'qp', 'wp'].forEach(f => { if (vals[f] === null) vals[f] = 0; });
  if (vals.m === null) vals.m = 0.2;
  if (vals.t_default === null) vals.t_default = 60;
  const r = db.prepare(`
    INSERT INTO cutting_coefficients (op_family, op_code, material_family, tool_class,
      cv, qv, xv, yv, uv, pv, m, t_default, cp, xp, yp, np, up, qp, wp, cm, qm, ym, notes)
    VALUES (@op_family, @op_code, @material_family, @tool_class,
      @cv, @qv, @xv, @yv, @uv, @pv, @m, @t_default, @cp, @xp, @yp, @np, @up, @qp, @wp, @cm, @qm, @ym, @notes)
  `).run(vals);
  res.json({ id: r.lastInsertRowid });
});
router.put('/coefficients/:id', canWrite, (req, res) => {
  const cur = db.prepare('SELECT * FROM cutting_coefficients WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'Не найдено' });
  const b = req.body || {};
  const vals = {
    id: cur.id,
    op_family: b.op_family ?? cur.op_family,
    op_code: b.op_code ?? cur.op_code,
    material_family: b.material_family ?? cur.material_family,
    tool_class: b.tool_class ?? cur.tool_class,
    notes: b.notes ?? cur.notes
  };
  COEF_NUM.forEach(f => {
    if (b[f] === undefined) { vals[f] = cur[f]; return; }
    const v = Number(b[f]);
    vals[f] = b[f] === '' || b[f] === null || !Number.isFinite(v) ? null : v;
  });
  db.prepare(`
    UPDATE cutting_coefficients SET op_family=@op_family, op_code=@op_code,
      material_family=@material_family, tool_class=@tool_class,
      cv=@cv, qv=@qv, xv=@xv, yv=@yv, uv=@uv, pv=@pv, m=@m, t_default=@t_default,
      cp=@cp, xp=@xp, yp=@yp, np=@np, up=@up, qp=@qp, wp=@wp, cm=@cm, qm=@qm, ym=@ym, notes=@notes
    WHERE id=@id
  `).run(vals);
  res.json({ ok: true });
});
router.delete('/coefficients/:id', canWrite, (req, res) => {
  db.prepare('DELETE FROM cutting_coefficients WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// --- нормативы времени ---
router.get('/norms', canRead, (req, res) => {
  res.json(db.prepare('SELECT * FROM time_norms ORDER BY op_family').all());
});
router.put('/norms/:id', canWrite, (req, res) => {
  const cur = db.prepare('SELECT * FROM time_norms WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'Не найдено' });
  const b = req.body || {};
  const n = f => b[f] !== undefined && Number.isFinite(Number(b[f])) ? Number(b[f]) : cur[f];
  db.prepare(`
    UPDATE time_norms SET tv_install=?, tv_transition=?, tv_measure=?, a_obs=?, a_otl=?, t_pz=?, notes=?
    WHERE id=?
  `).run(n('tv_install'), n('tv_transition'), n('tv_measure'), n('a_obs'), n('a_otl'), n('t_pz'),
         b.notes ?? cur.notes, cur.id);
  res.json({ ok: true });
});

// --- настройки предприятия (шапка отчёта) ---
router.get('/settings', canRead, (req, res) => {
  const rows = db.prepare('SELECT key, value FROM app_settings').all();
  res.json(Object.fromEntries(rows.map(r => [r.key, r.value])));
});
router.put('/settings', canWrite, (req, res) => {
  const b = req.body || {};
  const upsert = db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  const tx = db.transaction(() => {
    Object.entries(b).forEach(([k, v]) => {
      if (typeof k === 'string' && k.length <= 64) upsert.run(k, String(v ?? ''));
    });
  });
  tx();
  res.json({ ok: true });
});

module.exports = router;
