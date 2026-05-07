const express = require('express');
const { authenticate, requirePermission } = require('../middleware/auth');

const router = express.Router();
router.use(authenticate, requirePermission('calculators.use'));

const num = (v, def = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
};
const round = (v, p = 4) => Math.round(v * 10 ** p) / 10 ** p;

// === МЕХАНИЧЕСКАЯ ОБРАБОТКА ===

// Точение (наружное/торцевое/растачивание): T_o = (L + y + Δ) * i / (n * S)
router.post('/turning', (req, res) => {
  const L = num(req.body.L);          // длина обработки, мм
  const y = num(req.body.y, 2);       // врезание, мм
  const delta = num(req.body.delta, 1); // перебег, мм
  const i = num(req.body.i, 1);       // число проходов
  const D = num(req.body.D);          // диаметр, мм
  const Vc = num(req.body.Vc);        // скорость резания, м/мин
  const n_in = num(req.body.n);       // обороты (если заданы напрямую)
  const S = num(req.body.S);          // подача, мм/об

  if (!L || !S) return res.status(400).json({ error: 'L и S обязательны' });

  let n = n_in;
  if (!n && D && Vc) n = (1000 * Vc) / (Math.PI * D);
  if (!n) return res.status(400).json({ error: 'Задайте n или D и Vc' });

  const Lcalc = L + y + delta;
  const t_o = (Lcalc * i) / (n * S);
  const removed_per_min = S * n; // мм/мин
  res.json({
    inputs: req.body,
    n: round(n, 1),
    Lcalc: round(Lcalc, 2),
    feed_per_min: round(removed_per_min, 2),
    t_main_min: round(t_o, 4),
    t_main_sec: round(t_o * 60, 2),
    formula: 'T_o = (L + y + Δ) · i / (n · S);   n = 1000·Vc / (π·D)'
  });
});

// Сверление: T_o = (L + L1 + L2) / (n * S),  L1 = (D/2) * cot(φ), φ ≈ 59°
router.post('/drilling', (req, res) => {
  const L = num(req.body.L);
  const D = num(req.body.D);
  const Vc = num(req.body.Vc);
  const n_in = num(req.body.n);
  const S = num(req.body.S);
  const L2 = num(req.body.L2, 2);
  const phi_deg = num(req.body.phi, 59);
  if (!L || !D || !S) return res.status(400).json({ error: 'L, D и S обязательны' });
  let n = n_in;
  if (!n && Vc) n = (1000 * Vc) / (Math.PI * D);
  if (!n) return res.status(400).json({ error: 'Задайте n или Vc' });

  const L1 = (D / 2) / Math.tan((phi_deg * Math.PI) / 180);
  const Lcalc = L + L1 + L2;
  const t_o = Lcalc / (n * S);
  res.json({
    inputs: req.body,
    n: round(n, 1),
    L1: round(L1, 2),
    Lcalc: round(Lcalc, 2),
    t_main_min: round(t_o, 4),
    t_main_sec: round(t_o * 60, 2),
    formula: 'T_o = (L + L1 + L2) / (n · S);   L1 = (D/2)·ctg(φ)'
  });
});

// Фрезерование: T_o = (L + L1 + L2) / S_min;  S_min = S_z * z * n
router.post('/milling', (req, res) => {
  const L = num(req.body.L);
  const D = num(req.body.D);
  const z = num(req.body.z);
  const Sz = num(req.body.Sz);
  const Vc = num(req.body.Vc);
  const n_in = num(req.body.n);
  const t = num(req.body.t, 0);
  const i = num(req.body.i, 1);
  const L2 = num(req.body.L2, 2);
  const mode = (req.body.mode || 'face').toLowerCase(); // 'face' | 'end' | 'slot'
  if (!L || !D || !z || !Sz) return res.status(400).json({ error: 'L, D, z, Sz обязательны' });
  let n = n_in;
  if (!n && Vc) n = (1000 * Vc) / (Math.PI * D);
  if (!n) return res.status(400).json({ error: 'Задайте n или Vc' });
  const Smin = Sz * z * n;

  let L1;
  if (mode === 'slot' || mode === 'end') {
    L1 = t > 0 ? Math.sqrt(t * (D - t)) : D / 2;
  } else {
    L1 = D / 2 + 2;
  }
  const Lcalc = L + L1 + L2;
  const t_o = (Lcalc * i) / Smin;
  res.json({
    inputs: req.body,
    n: round(n, 1),
    Smin: round(Smin, 2),
    L1: round(L1, 2),
    Lcalc: round(Lcalc, 2),
    t_main_min: round(t_o, 4),
    t_main_sec: round(t_o * 60, 2),
    formula: 'T_o = (L + L1 + L2)·i / S_min;   S_min = Sz · z · n'
  });
});

// Шлифование круглое наружное (продольное): T_o = (L · h) / (n_d · S_pr · t · K)
// Шлифование плоское (периферией круга): T_o = (L · B) / (1000 · Vs · S · t)
router.post('/grinding', (req, res) => {
  const type = (req.body.type || 'cylindrical').toLowerCase();
  const L = num(req.body.L);
  const h = num(req.body.h);          // припуск на сторону, мм
  const t = num(req.body.t);           // глубина за проход, мм
  const Spr = num(req.body.Spr);       // продольная подача, мм/об детали
  const nd = num(req.body.n_detail);   // обороты детали, об/мин
  const K = num(req.body.K, 1.2);      // коэффициент выхаживания
  const B = num(req.body.B);
  const Vs_m_min = num(req.body.Vs);
  const S = num(req.body.S);

  if (type === 'cylindrical') {
    if (!L || !h || !t || !Spr || !nd) return res.status(400).json({ error: 'L, h, t, Spr, n_detail обязательны' });
    const t_o = (L * h) / (nd * Spr * t) * K;
    res.json({
      inputs: req.body,
      t_main_min: round(t_o, 4),
      t_main_sec: round(t_o * 60, 2),
      formula: 'T_o = (L · h) · K / (n_д · S_пр · t)'
    });
  } else if (type === 'surface') {
    if (!L || !B || !Vs_m_min || !S || !t || !h) return res.status(400).json({ error: 'L, B, Vs, S, t, h обязательны' });
    const passes = Math.ceil(h / t);
    const t_o = (L * B * passes) / (1000 * Vs_m_min * S) * K;
    res.json({
      inputs: req.body,
      passes,
      t_main_min: round(t_o, 4),
      t_main_sec: round(t_o * 60, 2),
      formula: 'T_o = (L · B · i)·K / (1000 · Vs · S);   i = ⌈h / t⌉'
    });
  } else {
    res.status(400).json({ error: 'type: cylindrical | surface' });
  }
});

// Зенкерование/Развёртывание (как сверление, формула та же)
router.post('/reaming', (req, res) => {
  const L = num(req.body.L);
  const D = num(req.body.D);
  const Vc = num(req.body.Vc);
  const n_in = num(req.body.n);
  const S = num(req.body.S);
  const L1 = num(req.body.L1, 3);
  const L2 = num(req.body.L2, 2);
  if (!L || !D || !S) return res.status(400).json({ error: 'L, D, S обязательны' });
  let n = n_in;
  if (!n && Vc) n = (1000 * Vc) / (Math.PI * D);
  if (!n) return res.status(400).json({ error: 'Задайте n или Vc' });
  const t_o = (L + L1 + L2) / (n * S);
  res.json({
    inputs: req.body,
    n: round(n, 1),
    t_main_min: round(t_o, 4),
    t_main_sec: round(t_o * 60, 2),
    formula: 'T_o = (L + L1 + L2) / (n · S)'
  });
});

// Резьбонарезание метчиком/плашкой: T_o = L/(n·P) + L/(n_o·P)
router.post('/threading', (req, res) => {
  const L = num(req.body.L);
  const P = num(req.body.P);          // шаг резьбы
  const n = num(req.body.n);          // прямой ход
  const n_back = num(req.body.n_back, n);
  const i = num(req.body.i, 1);
  if (!L || !P || !n) return res.status(400).json({ error: 'L, P, n обязательны' });
  const t_o = (L / (n * P) + L / (n_back * P)) * i;
  res.json({
    inputs: req.body,
    t_main_min: round(t_o, 4),
    t_main_sec: round(t_o * 60, 2),
    formula: 'T_o = ( L/(n·P) + L/(n_обр·P) ) · i'
  });
});

// Протягивание: T_o = (L_p · q) / (1000 · Vp · K)
router.post('/broaching', (req, res) => {
  const Lp = num(req.body.Lp);
  const q = num(req.body.q, 1);
  const Vp = num(req.body.Vp);
  const K = num(req.body.K, 0.7);
  if (!Lp || !Vp) return res.status(400).json({ error: 'Lp и Vp обязательны' });
  const t_o = (Lp * q) / (1000 * Vp * K);
  res.json({
    inputs: req.body,
    t_main_min: round(t_o, 4),
    t_main_sec: round(t_o * 60, 2),
    formula: 'T_o = (L_p · q) / (1000 · V_p · K)'
  });
});

// Зубонарезание (червячной фрезой): T_o = (B + L1) · z / (S_o · n_фр · k)
router.post('/gear-hobbing', (req, res) => {
  const B = num(req.body.B);          // ширина венца
  const L1 = num(req.body.L1, 5);
  const z = num(req.body.z);
  const So = num(req.body.So);        // осевая подача мм/об
  const n_fr = num(req.body.n_fr);
  const k = num(req.body.k, 1);       // число заходов фрезы
  if (!B || !z || !So || !n_fr) return res.status(400).json({ error: 'B, z, So, n_fr обязательны' });
  const t_o = ((B + L1) * z) / (So * n_fr * k);
  res.json({
    inputs: req.body,
    t_main_min: round(t_o, 4),
    t_main_sec: round(t_o * 60, 2),
    formula: 'T_o = (B + L1)·z / (S_o · n_фр · k)'
  });
});

// Универсальный расчёт режимов: Vc → n; n → Vc; мощность резания
router.post('/cutting-modes', (req, res) => {
  const D = num(req.body.D);
  const Vc = num(req.body.Vc);
  const n_in = num(req.body.n);
  const S = num(req.body.S);
  const t = num(req.body.t);
  const Kp = num(req.body.Kp, 1);
  if (!D) return res.status(400).json({ error: 'D обязателен' });
  const n = n_in || (Vc ? (1000 * Vc) / (Math.PI * D) : null);
  const Vc_calc = Vc || (n_in ? (Math.PI * D * n_in) / 1000 : null);
  // Тангенциальная сила (упрощённо для стали 45): Pz = 10 * Cp * t^x * S^y * V^n_v * Kp
  // Cp=300, x=1.0, y=0.75, n=-0.15
  let Pz = null, Ne = null, Mk = null;
  if (t && S && Vc_calc) {
    Pz = 10 * 300 * Math.pow(t, 1.0) * Math.pow(S, 0.75) * Math.pow(Vc_calc, -0.15) * Kp;
    Ne = (Pz * Vc_calc) / (1020 * 60); // кВт
    Mk = (Pz * D) / (2 * 1000); // Н·м
  }
  res.json({
    n: n ? round(n, 1) : null,
    Vc: Vc_calc ? round(Vc_calc, 2) : null,
    Pz_N: Pz ? round(Pz, 1) : null,
    N_kW: Ne ? round(Ne, 3) : null,
    Mk_Nm: Mk ? round(Mk, 2) : null,
    formula: 'n = 1000·Vc/(π·D);   Vc = π·D·n/1000;   Pz = 10·Cp·t^x·S^y·V^n·Kp'
  });
});

// === СВАРКА ===

// Дуговая сварка (РДС / MIG-MAG): T_o = (F · L · γ) / (α_n · I)  [час]
// перевод: T_o_min = 60 * F[см²] * L[см] * γ[г/см³] / (α_n[г/А·ч] · I[A])
router.post('/welding-arc', (req, res) => {
  const F = num(req.body.F);          // площадь поперечного сечения шва, мм²
  const L = num(req.body.L);          // длина шва, мм
  const gamma = num(req.body.gamma, 7.85); // г/см³
  const alpha = num(req.body.alpha);  // коэффициент наплавки, г/(А·ч)
  const I = num(req.body.I);          // ток, А
  const k_pos = num(req.body.k_pos, 1); // коэф. сложности шва (позиция)
  if (!F || !L || !alpha || !I) return res.status(400).json({ error: 'F, L, α, I обязательны' });
  const F_cm2 = F / 100;
  const L_cm = L / 10;
  const G_g = F_cm2 * L_cm * gamma;          // масса наплавленного металла, г
  const t_h = G_g / (alpha * I);             // часы
  const t_min = t_h * 60 * k_pos;
  res.json({
    inputs: req.body,
    deposited_g: round(G_g, 2),
    t_main_min: round(t_min, 3),
    t_main_sec: round(t_min * 60, 1),
    formula: 'T_o = 60 · F · L · γ · k_pos / (α_н · I)'
  });
});

// Сварка по скорости: T_o = L / V_св
router.post('/welding-speed', (req, res) => {
  const L = num(req.body.L);
  const V = num(req.body.V); // м/ч
  const seams = num(req.body.seams, 1);
  if (!L || !V) return res.status(400).json({ error: 'L и V обязательны' });
  const L_m = L / 1000;
  const t_h = (L_m / V) * seams;
  const t_min = t_h * 60;
  res.json({
    inputs: req.body,
    t_main_min: round(t_min, 3),
    t_main_sec: round(t_min * 60, 1),
    formula: 'T_o = L / V_св · n_швов'
  });
});

// Точечная сварка: T_o = N * (t_цикл / 60) сек
router.post('/welding-spot', (req, res) => {
  const N = num(req.body.N);
  const cycle_s = num(req.body.cycle, 1.5);
  if (!N) return res.status(400).json({ error: 'N обязателен' });
  const t_sec = N * cycle_s;
  res.json({
    inputs: req.body,
    t_main_sec: round(t_sec, 2),
    t_main_min: round(t_sec / 60, 4),
    formula: 'T_o = N · t_цикла'
  });
});

// === СБОРКА ===
// Микроэлементное нормирование (упрощённо): сумма норм по операциям
router.post('/assembly', (req, res) => {
  const ops = Array.isArray(req.body.operations) ? req.body.operations : [];
  if (!ops.length) return res.status(400).json({ error: 'operations[] обязателен' });
  // карта норм времени, мин
  const NORMS = {
    'установка_детали_до_5кг': 0.15,
    'установка_детали_5_15кг': 0.3,
    'установка_детали_свыше_15кг': 0.6,
    'болт_М6_М10_закрутить': 0.08,
    'болт_М12_М16_закрутить': 0.15,
    'болт_М18_М24_закрутить': 0.25,
    'гайка_закрутить_от_руки': 0.05,
    'гайка_динамометрический_ключ': 0.2,
    'штифт_запрессовать': 0.25,
    'подшипник_напрессовать': 0.5,
    'регулировка_зазора': 1.0,
    'смазка_узла': 0.3,
    'контроль_замером': 0.4
  };
  let total = 0;
  const detail = ops.map(o => {
    const norm = NORMS[o.code] || num(o.norm_min, 0);
    const qty = num(o.qty, 1);
    const t = norm * qty;
    total += t;
    return { ...o, norm_min: round(norm, 3), t_min: round(t, 3) };
  });
  res.json({
    operations: detail,
    t_main_min: round(total, 3),
    t_main_sec: round(total * 60, 1),
    norms_dictionary: NORMS
  });
});

// === ЗАГОТОВИТЕЛЬНОЕ ПРОИЗВОДСТВО ===

// Резка ленточной/дисковой пилой: T_o = F / (S_min)
router.post('/cutting-saw', (req, res) => {
  const D = num(req.body.D);          // диаметр / толщина, мм
  const Sm = num(req.body.Sm);         // подача, мм/мин
  const cuts = num(req.body.cuts, 1);
  const F = num(req.body.F);           // площадь сечения (если задана)
  if (!Sm) return res.status(400).json({ error: 'Sm обязательна' });
  const len = F ? Math.sqrt(F) : D;
  if (!len) return res.status(400).json({ error: 'D или F обязательны' });
  const t_o = (len / Sm) * cuts;
  res.json({
    inputs: req.body,
    t_main_min: round(t_o, 4),
    t_main_sec: round(t_o * 60, 2),
    formula: 'T_o = L / S_min · n_резов'
  });
});

// Газовая / плазменная / лазерная резка: T_o = L / V_рез
router.post('/cutting-thermal', (req, res) => {
  const L = num(req.body.L);          // мм
  const V = num(req.body.V);          // мм/мин
  const pierces = num(req.body.pierces, 0);
  const t_pierce = num(req.body.t_pierce, 1.5); // сек на прокол
  if (!L || !V) return res.status(400).json({ error: 'L и V обязательны' });
  const t_cut_min = L / V;
  const t_pierce_min = (pierces * t_pierce) / 60;
  const t_o = t_cut_min + t_pierce_min;
  res.json({
    inputs: req.body,
    t_main_min: round(t_o, 4),
    t_main_sec: round(t_o * 60, 2),
    formula: 'T_o = L / V_рез + n_проколов · t_прокола'
  });
});

// Гибка / штамповка: T_o = N · t_удара
router.post('/stamping', (req, res) => {
  const N = num(req.body.N);
  const cycle_s = num(req.body.cycle, 3);
  if (!N) return res.status(400).json({ error: 'N обязателен' });
  const t_sec = N * cycle_s;
  res.json({
    inputs: req.body,
    t_main_sec: round(t_sec, 2),
    t_main_min: round(t_sec / 60, 4),
    formula: 'T_o = N · t_цикла'
  });
});

// Расчёт массы заготовки: m = ρ · V (ρ г/см³, V в см³)
router.post('/blank-mass', (req, res) => {
  const shape = (req.body.shape || 'cylinder').toLowerCase();
  const rho = num(req.body.rho, 7.85);
  let V_cm3 = 0;
  if (shape === 'cylinder') {
    const D = num(req.body.D);
    const L = num(req.body.L);
    V_cm3 = ((Math.PI * (D / 10) ** 2) / 4) * (L / 10);
  } else if (shape === 'tube') {
    const D = num(req.body.D);
    const d = num(req.body.d);
    const L = num(req.body.L);
    V_cm3 = ((Math.PI * ((D / 10) ** 2 - (d / 10) ** 2)) / 4) * (L / 10);
  } else if (shape === 'box') {
    const a = num(req.body.a);
    const b = num(req.body.b);
    const L = num(req.body.L);
    V_cm3 = (a / 10) * (b / 10) * (L / 10);
  } else if (shape === 'sheet') {
    const a = num(req.body.a);
    const b = num(req.body.b);
    const s = num(req.body.s);
    V_cm3 = (a / 10) * (b / 10) * (s / 10);
  } else {
    return res.status(400).json({ error: 'shape: cylinder | tube | box | sheet' });
  }
  const m_kg = (V_cm3 * rho) / 1000;
  res.json({
    V_cm3: round(V_cm3, 2),
    mass_kg: round(m_kg, 3),
    mass_g: round(m_kg * 1000, 1),
    formula: 'm = ρ · V'
  });
});

// === ВСПОМОГАТЕЛЬНОЕ ВРЕМЯ И НОРМИРОВАНИЕ ===

// Штучное время: T_шт = T_о + T_всп + T_обсл + T_отд
router.post('/piece-time', (req, res) => {
  const To = num(req.body.t_main);
  const Tv = num(req.body.t_aux);
  const k_obs = num(req.body.k_obs, 0.04);  // обслуживание
  const k_otd = num(req.body.k_otd, 0.05);  // отдых и личные надобности
  const Top = To + Tv;
  const T_obs = Top * k_obs;
  const T_otd = Top * k_otd;
  const T_pcs = Top + T_obs + T_otd;
  // Штучно-калькуляционное:
  const T_pz = num(req.body.t_pz, 0);
  const N = num(req.body.N, 1);
  const T_pcsk = T_pcs + T_pz / N;
  res.json({
    t_op: round(Top, 4),
    t_obs: round(T_obs, 4),
    t_otd: round(T_otd, 4),
    t_pcs: round(T_pcs, 4),
    t_pcs_calc: round(T_pcsk, 4),
    formula: 'T_шт = T_оп + T_обсл + T_отд;   T_шк = T_шт + T_пз / N'
  });
});

module.exports = router;
