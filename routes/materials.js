const express = require('express');
const { db } = require('../db/database');
const { authenticate, requirePermission } = require('../middleware/auth');

const router = express.Router();

router.get('/', authenticate, requirePermission('materials.read'), (req, res) => {
  res.json(db.prepare('SELECT * FROM materials ORDER BY category, grade').all());
});

router.post('/', authenticate, requirePermission('materials.write'), (req, res) => {
  const { grade, category, hardness_hb, tensile_mpa, density, machinability_k, notes } = req.body || {};
  if (!grade || !category) return res.status(400).json({ error: 'Марка и категория обязательны' });
  const r = db.prepare(`
    INSERT INTO materials (grade, category, hardness_hb, tensile_mpa, density, machinability_k, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(grade, category, hardness_hb || null, tensile_mpa || null, density || null,
         machinability_k || 1.0, notes || '');
  res.json({ id: r.lastInsertRowid });
});

router.put('/:id', authenticate, requirePermission('materials.write'), (req, res) => {
  const id = Number(req.params.id);
  const m = db.prepare('SELECT * FROM materials WHERE id = ?').get(id);
  if (!m) return res.status(404).json({ error: 'Не найдено' });
  const { grade, category, hardness_hb, tensile_mpa, density, machinability_k, notes } = req.body || {};
  db.prepare(`
    UPDATE materials SET grade=?, category=?, hardness_hb=?, tensile_mpa=?, density=?, machinability_k=?, notes=?
    WHERE id = ?
  `).run(grade ?? m.grade, category ?? m.category, hardness_hb ?? m.hardness_hb,
         tensile_mpa ?? m.tensile_mpa, density ?? m.density,
         machinability_k ?? m.machinability_k, notes ?? m.notes, id);
  res.json({ ok: true });
});

router.delete('/:id', authenticate, requirePermission('materials.write'), (req, res) => {
  db.prepare('DELETE FROM materials WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

module.exports = router;
