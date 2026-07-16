// Расчётный движок режимов резания и нормирования времени (ЕСТД).
// Методика: Косилова А.Г., Мещеряков Р.К. «Справочник технолога-машиностроителя», т.2;
// нормирование — ГОСТ 3.1109-82 (То, Тв, Топ, Тшт, Тпз, Тшт.к).
// Все коэффициенты берутся из редактируемых справочников БД (cutting_coefficients,
// time_norms, tool_materials); здесь — только формулы и логика подбора.

const { db } = require('../db/database');

// ------------------------------------------------------------------
// Справочник видов операций
// ------------------------------------------------------------------
const OP_DEFS = {
  turn_rough:   { label: 'Точение наружное черновое',    family: 'turning',     norm: 'turning' },
  turn_finish:  { label: 'Точение наружное чистовое',    family: 'turning',     norm: 'turning' },
  facing:       { label: 'Подрезка торца',               family: 'turning',     norm: 'turning' },
  boring:       { label: 'Растачивание',                 family: 'turning',     norm: 'turning' },
  parting:      { label: 'Отрезка',                      family: 'turning',     norm: 'turning' },
  grooving:     { label: 'Проточка канавки',             family: 'turning',     norm: 'turning' },
  thread_turn:  { label: 'Нарезание резьбы резцом',      family: 'thread_turn', norm: 'thread_turn' },
  center_drill: { label: 'Сверление по оси (центровое)', family: 'drilling',    norm: 'drilling' },
  drilling:     { label: 'Сверление',                    family: 'drilling',    norm: 'drilling' },
  countersink:  { label: 'Зенкерование',                 family: 'drilling',    norm: 'drilling' },
  reaming:      { label: 'Развёртывание',                family: 'drilling',    norm: 'drilling' },
  tapping:      { label: 'Нарезание резьбы метчиком',    family: 'tapping',     norm: 'tapping' },
  thread_mill:  { label: 'Нарезание резьбы резьбофрезой', family: 'thread_mill', norm: 'tapping' },
  mill_face:    { label: 'Фрезерование торцевое',        family: 'milling',     norm: 'milling' },
  mill_end:     { label: 'Фрезерование концевое (контурное)', family: 'milling', norm: 'milling' },
  mill_slot:    { label: 'Фрезерование пазовое',         family: 'milling',     norm: 'milling' },
  engraving:    { label: 'Гравировка / маркировка',      family: 'milling',     norm: 'milling' },
  grind_ext_long:   { label: 'Круглое наружное шлифование (продольное)', family: 'grinding', norm: 'grinding' },
  grind_ext_plunge: { label: 'Круглое наружное шлифование (врезное)',    family: 'grinding', norm: 'grinding' },
  grind_int:    { label: 'Внутреннее шлифование',        family: 'grinding',    norm: 'grinding' },
  grind_flat:   { label: 'Плоское шлифование',           family: 'grinding',    norm: 'grinding' }
};

// Поля ввода мастера по видам операций (рендерятся на фронтенде)
const F = (key, label, def, opts = {}) => ({ key, label, def, ...opts });
const OP_FIELDS = {
  turn_rough:  [F('D', 'Диаметр обработки D, мм', 60, { req: 1 }), F('L', 'Длина обработки L, мм', 100, { req: 1 }),
                F('h', 'Припуск на сторону h, мм', 2.5, { req: 1 }), F('phi', 'Главный угол в плане φ, °', 90)],
  turn_finish: [F('D', 'Диаметр обработки D, мм', 60, { req: 1 }), F('L', 'Длина обработки L, мм', 100, { req: 1 }),
                F('h', 'Припуск на сторону h, мм', 0.8, { req: 1 }), F('Ra', 'Шероховатость Ra, мкм', 3.2),
                F('phi', 'Главный угол в плане φ, °', 90)],
  facing:      [F('D', 'Диаметр торца D, мм', 60, { req: 1 }), F('h', 'Припуск h, мм', 2, { req: 1 }),
                F('phi', 'Главный угол в плане φ, °', 90)],
  boring:      [F('D', 'Диаметр расточки D, мм', 50, { req: 1 }), F('L', 'Длина расточки L, мм', 60, { req: 1 }),
                F('h', 'Припуск на сторону h, мм', 1.5, { req: 1 }), F('phi', 'Главный угол в плане φ, °', 90)],
  parting:     [F('D', 'Диаметр заготовки D, мм', 60, { req: 1 }), F('b_width', 'Ширина резца b, мм', 4)],
  grooving:    [F('D', 'Диаметр обработки D, мм', 60, { req: 1 }), F('h', 'Глубина канавки, мм', 3, { req: 1 }),
                F('b_width', 'Ширина резца b, мм', 4)],
  thread_turn: [F('D', 'Диаметр резьбы D, мм', 30, { req: 1 }), F('P', 'Шаг резьбы P, мм', 1.5, { req: 1 }),
                F('L', 'Длина резьбы L, мм', 30, { req: 1 })],
  center_drill:[F('D', 'Диаметр сверла D, мм', 10, { req: 1 }), F('L', 'Глубина сверления L, мм', 25, { req: 1 }),
                F('qty', 'Число отверстий', 1)],
  drilling:    [F('D', 'Диаметр сверла D, мм', 10, { req: 1 }), F('L', 'Глубина сверления L, мм', 25, { req: 1 }),
                F('qty', 'Число отверстий', 1)],
  countersink: [F('D', 'Диаметр после зенкерования D, мм', 22, { req: 1 }), F('D0', 'Предварительный диаметр D0, мм', 20),
                F('L', 'Длина обработки L, мм', 25, { req: 1 }), F('qty', 'Число отверстий', 1)],
  reaming:     [F('D', 'Диаметр развёртки D, мм', 20, { req: 1 }), F('D0', 'Предварительный диаметр D0, мм', 19.7),
                F('L', 'Длина обработки L, мм', 25, { req: 1 }), F('qty', 'Число отверстий', 1)],
  tapping:     [F('D', 'Диаметр резьбы D, мм', 10, { req: 1 }), F('P', 'Шаг резьбы P, мм', 1.5, { req: 1 }),
                F('L', 'Длина резьбы L, мм', 20, { req: 1 }), F('qty', 'Число отверстий', 1)],
  thread_mill: [F('D', 'Диаметр резьбы D, мм', 24, { req: 1 }), F('P', 'Шаг резьбы P, мм', 2, { req: 1 }),
                F('L', 'Длина резьбы L, мм', 30, { req: 1 }), F('Dt', 'Диаметр резьбофрезы, мм', 16),
                F('z', 'Число зубьев z', 3), F('qty', 'Число отверстий', 1)],
  mill_face:   [F('B', 'Ширина обработки B, мм', 80, { req: 1 }), F('L', 'Длина обработки L, мм', 200, { req: 1 }),
                F('h', 'Общий припуск h, мм', 2, { req: 1 }), F('Dt', 'Диаметр фрезы D, мм', 100), F('z', 'Число зубьев z', 6)],
  mill_end:    [F('L', 'Длина контура L, мм', 150, { req: 1 }), F('h', 'Глубина обработки h, мм', 5, { req: 1 }),
                F('B', 'Радиальная глубина ae, мм', 10), F('Dt', 'Диаметр фрезы D, мм', 20), F('z', 'Число зубьев z', 4)],
  mill_slot:   [F('L', 'Длина паза L, мм', 80, { req: 1 }), F('B', 'Ширина паза B, мм', 12, { req: 1 }),
                F('h', 'Глубина паза h, мм', 6, { req: 1 }), F('Dt', 'Диаметр фрезы D, мм', 12), F('z', 'Число зубьев z', 3)],
  engraving:   [F('L', 'Длина траектории L, мм', 100, { req: 1 }), F('h', 'Глубина гравировки h, мм', 0.2),
                F('Dt', 'Диаметр гравёра D, мм', 6), F('z', 'Число зубьев z', 2)],
  grind_ext_long:   [F('D', 'Диаметр детали Dд, мм', 60, { req: 1 }), F('L', 'Длина шлифования L, мм', 120, { req: 1 }),
                F('h', 'Припуск на сторону h, мм', 0.2, { req: 1 }), F('t', 'Глубина за проход t, мм', 0.015),
                F('s_prod', 'Продольная подача Sпр, мм/об', 20), F('vd', 'Скорость детали Vд, м/мин', 25),
                F('k_vyh', 'Коэффициент выхаживания k', 1.25)],
  grind_ext_plunge: [F('D', 'Диаметр детали Dд, мм', 60, { req: 1 }), F('h', 'Припуск на сторону h, мм', 0.2, { req: 1 }),
                F('s_rad', 'Радиальная подача Sрад, мм/мин', 0.5), F('vd', 'Скорость детали Vд, м/мин', 30),
                F('k_vyh', 'Коэффициент выхаживания k', 1.25)],
  grind_int:   [F('D', 'Диаметр отверстия Dд, мм', 40, { req: 1 }), F('L', 'Длина шлифования L, мм', 50, { req: 1 }),
                F('h', 'Припуск на сторону h, мм', 0.15, { req: 1 }), F('t', 'Глубина за проход t, мм', 0.008),
                F('s_prod', 'Продольная подача Sпр, мм/об', 10), F('vd', 'Скорость детали Vд, м/мин', 20),
                F('k_vyh', 'Коэффициент выхаживания k', 1.3)],
  grind_flat:  [F('L', 'Длина обработки L, мм', 200, { req: 1 }), F('B', 'Ширина обработки B, мм', 80, { req: 1 }),
                F('h', 'Припуск h, мм', 0.15, { req: 1 }), F('t', 'Глубина за проход t, мм', 0.015),
                F('s_cross', 'Поперечная подача Sпоп, мм/ход', 5), F('v_table', 'Скорость стола Vст, м/мин', 15),
                F('k_vyh', 'Коэффициент выхаживания k', 1.2)]
};

const MACHINE_GROUPS = {
  turning:  { label: 'Токарная группа',           icon: 'ТОК' },
  milling:  { label: 'Фрезерно-расточная группа', icon: 'ФРЕЗ' },
  drilling: { label: 'Сверлильная группа',        icon: 'СВРЛ' },
  grinding: { label: 'Шлифовальная группа',       icon: 'ШЛИФ' }
};

const MATERIAL_FAMILIES = {
  steel: 'Конструкционные/легированные стали',
  stainless: 'Нержавеющие стали',
  cast_iron: 'Чугуны',
  aluminum: 'Алюминиевые сплавы',
  copper: 'Медные сплавы',
  titanium: 'Титановые сплавы'
};

function materialFamily(material) {
  const c = ((material.category || '') + ' ' + (material.grade || '')).toLowerCase();
  if (/нерж/.test(c)) return 'stainless';
  if (/чугун/.test(c)) return 'cast_iron';
  if (/алюм|дюрал|силумин/.test(c)) return 'aluminum';
  if (/латун|бронз|медь|медн/.test(c)) return 'copper';
  if (/титан/.test(c)) return 'titanium';
  return 'steel';
}

const num = (v, def = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
};
const r = (v, p = 3) => (v === null || v === undefined || !Number.isFinite(v)) ? null : Math.round(v * 10 ** p) / 10 ** p;

// ------------------------------------------------------------------
// Подбор строки коэффициентов с каскадом запасных вариантов
// ------------------------------------------------------------------
function findCoef(family, opCode, matFamily, toolClass, warnings) {
  const rows = db.prepare(
    'SELECT * FROM cutting_coefficients WHERE op_family = ?'
  ).all(family);
  const tools = [toolClass, 'carbide', 'hss'];
  const mats = [matFamily, 'steel'];
  for (const tc of tools) {
    for (const mf of mats) {
      const exact = rows.find(c => c.op_code === opCode && c.material_family === mf && c.tool_class === tc);
      if (exact) { noteFallback(exact, matFamily, toolClass, mf, tc, warnings); return exact; }
      const generic = rows.find(c => (c.op_code || '') === '' && c.material_family === mf && c.tool_class === tc);
      if (generic) { noteFallback(generic, matFamily, toolClass, mf, tc, warnings); return generic; }
    }
  }
  return null;
}
function noteFallback(row, wantMat, wantTool, gotMat, gotTool, warnings) {
  if (wantMat !== gotMat) {
    warnings.push(`Нет строки коэффициентов для группы «${MATERIAL_FAMILIES[wantMat] || wantMat}» — использована строка по стали с поправкой Kмv.`);
  }
  if (wantTool !== gotTool) {
    warnings.push(`Нет строки коэффициентов для инструмента класса «${wantTool}» — использована строка «${gotTool}» с поправкой Kиv.`);
  }
}

// ------------------------------------------------------------------
// Подачи по умолчанию (нормативные, упрощённые аппроксимации таблиц)
// ------------------------------------------------------------------
function feedMaterialFactor(matFamily) {
  return { stainless: 0.75, titanium: 0.6, aluminum: 1.2, cast_iron: 1.1, copper: 1.15 }[matFamily] || 1.0;
}
function defaultFeed(op, family, p, matFamily, toolClass) {
  const km = feedMaterialFactor(matFamily);
  if (family === 'turning') {
    if (op === 'parting' || op === 'grooving') return (toolClass === 'hss' ? 0.10 : 0.15) * km;
    if (op === 'turn_finish') {
      const ra = num(p.Ra, 3.2);
      const s = ra <= 0.8 ? 0.08 : ra <= 1.6 ? 0.12 : ra <= 3.2 ? 0.2 : 0.3;
      return s; // чистовая подача определяется шероховатостью, не материалом
    }
    if (op === 'boring') return 0.4 * km;
    return 0.5 * km; // черновое точение / подрезка
  }
  if (family === 'drilling') {
    const D = num(p.D, 10);
    if (op === 'reaming') return Math.min(2.0, 0.15 * Math.pow(D, 0.6)) * km;
    if (op === 'countersink') return Math.min(1.2, 0.05 * Math.pow(D, 0.6) * 1.6) * km;
    return Math.min(1.0, 0.033 * Math.pow(D, 0.75)) * km; // сверление
  }
  if (family === 'milling') {
    const D = num(p.Dt, 20);
    if (op === 'mill_face') return (toolClass === 'hss' ? 0.10 : 0.15) * km;
    if (op === 'engraving') return 0.03;
    const sz = Math.min(0.10, Math.max(0.02, 0.006 * Math.pow(D, 0.9)));
    return (op === 'mill_slot' ? 0.7 : 1.0) * sz * km;
  }
  if (family === 'thread_mill') return 0.05;
  return 0.2;
}

// Число проходов резьбовым резцом по шагу (нормативная таблица)
function threadPasses(P) {
  const table = [[0.5, 4], [0.75, 4], [1.0, 4], [1.25, 5], [1.5, 6], [2.0, 7], [2.5, 8], [3.0, 9], [4.0, 11]];
  for (const [step, passes] of table) if (P <= step + 1e-9) return passes;
  return 12;
}

// Максимальная глубина за проход
function maxDepth(op, toolClass, p) {
  switch (op) {
    case 'turn_rough': return toolClass === 'hss' ? 2.5 : 4;
    case 'turn_finish': return 1.0;
    case 'boring': return 2.5;
    case 'facing': return 3;
    case 'mill_face': return 4;
    case 'mill_end': return Math.max(1, 0.5 * num(p.Dt, 20));
    case 'mill_slot': return Math.max(0.5, 0.3 * num(p.Dt, 12));
    default: return 4;
  }
}

// ------------------------------------------------------------------
// Основной расчёт
// ------------------------------------------------------------------
// input: { op, machine_id?, material_id?, tool_code?, params: {...}, overrides: {...}, batch? }
function calculate(input) {
  const warnings = [];
  const limitedBy = [];
  const trace = [];

  const opCode = input.op;
  const def = OP_DEFS[opCode];
  if (!def) return { ok: false, error: `Неизвестный вид операции: ${opCode}` };
  const family = def.family;
  const p = input.params || {};
  const ov = input.overrides || {};
  const batch = Math.max(1, Math.round(num(input.batch, 1)));

  const machine = input.machine_id
    ? db.prepare('SELECT * FROM machines WHERE id = ?').get(input.machine_id)
    : null;
  if (input.machine_id && !machine) return { ok: false, error: 'Станок не найден' };
  if (machine && !machine.passport_verified) {
    warnings.push(`Паспорт станка «${machine.name}» не сверён — ограничения проверены по значениям по умолчанию.`);
  }
  if (!machine) warnings.push('Расчёт без привязки к станку — ограничения по мощности и кинематике не проверялись.');

  const material = input.material_id
    ? db.prepare('SELECT * FROM materials WHERE id = ?').get(input.material_id)
    : { grade: 'Сталь 45', category: 'Конструкционная сталь', tensile_mpa: 600, hardness_hb: 197, machinability_k: 1.0 };
  if (input.material_id && !material) return { ok: false, error: 'Материал не найден' };
  const matFamily = materialFamily(material);

  const toolMat = input.tool_code
    ? db.prepare('SELECT * FROM tool_materials WHERE code = ?').get(input.tool_code)
    : db.prepare('SELECT * FROM tool_materials WHERE class = ? ORDER BY kuv DESC LIMIT 1')
        .get(family === 'tapping' || family === 'drilling' ? 'hss' : 'carbide');
  if (!toolMat) return { ok: false, error: 'Инструментальный материал не найден' };
  const toolClass = toolMat.class;

  // --- шлифование считается по своей ветке ---
  if (family === 'grinding') {
    return grindingCalc({ opCode, def, p, ov, batch, machine, material, warnings, limitedBy, trace });
  }

  const coefFamily = family === 'thread_mill' ? 'tapping' : family;
  const coef = findCoef(coefFamily, opCode, matFamily, toolClass, warnings);
  if (!coef) return { ok: false, error: `Нет коэффициентов для «${def.label}» — добавьте строку в справочник` };

  // --- глубина резания и число проходов ---
  let t, i;
  const h = num(p.h, 0);
  if (opCode === 'parting' || opCode === 'grooving') {
    t = num(p.b_width, 4); // для отрезки глубина в формуле силы — ширина резца
    i = 1;
  } else if (family === 'drilling') {
    if (opCode === 'countersink' || opCode === 'reaming') {
      const D0 = num(p.D0, num(p.D, 20) - (opCode === 'reaming' ? 0.3 : 2));
      t = Math.max(0.05, (num(p.D, 20) - D0) / 2);
    } else {
      t = num(p.D, 10) / 2; // сверление в сплошном
    }
    i = 1;
  } else if (family === 'milling') {
    const tmax = maxDepth(opCode, toolClass, p);
    i = ov.i ? Math.max(1, Math.round(num(ov.i))) : Math.max(1, Math.ceil(h / tmax - 1e-9));
    t = ov.t ? num(ov.t) : (h > 0 ? h / i : 1);
  } else if (family === 'thread_turn') {
    i = ov.i ? Math.max(1, Math.round(num(ov.i))) : threadPasses(num(p.P, 1.5));
    t = num(p.P, 1.5) * 0.65 / i; // средняя глубина за проход по профилю
  } else if (family === 'tapping' || family === 'thread_mill') {
    t = num(p.P, 1.5);
    i = 1;
  } else { // turning
    const tmax = maxDepth(opCode, toolClass, p);
    i = ov.i ? Math.max(1, Math.round(num(ov.i))) : Math.max(1, Math.ceil(h / tmax - 1e-9));
    t = ov.t ? num(ov.t) : (h > 0 ? h / i : 1);
  }
  if (ov.i && !ov.t && h > 0 && family !== 'thread_turn') t = h / i;

  // --- подача ---
  const szMode = family === 'milling'; // подача на зуб
  let s;
  if (family === 'thread_turn' || family === 'tapping') {
    s = num(p.P, 1.5); // подача = шаг резьбы
  } else if (ov.s) {
    s = num(ov.s);
  } else {
    s = defaultFeed(opCode, family === 'thread_mill' ? 'thread_mill' : family, p, matFamily, toolClass);
  }
  const s0 = s;

  // ограничение подачи по паспорту станка (для подач в мм/об)
  if (machine && machine.feed_unit === 'mm_rev' && !szMode && machine.feed_min != null && machine.feed_max != null) {
    if (s < machine.feed_min) { s = machine.feed_min; }
    if (s > machine.feed_max) { s = machine.feed_max; limitedBy.push('подача ограничена диапазоном станка'); }
  }

  // --- стойкость и поправочные коэффициенты ---
  const T = num(ov.T, num(p.T, coef.t_default || 60));
  const Kmv = num(material.machinability_k, 1.0);
  const Knv = p.korka ? 0.85 : 1.0;
  const Kuv = num(toolMat.kuv, 1.0);
  const Kv = Kmv * Knv * Kuv;

  // диаметр для расчёта оборотов
  const Dref = family === 'milling' || family === 'thread_mill'
    ? num(p.Dt, 20)
    : num(p.D, 50);
  if (Dref <= 0) return { ok: false, error: 'Не задан диаметр обработки/инструмента' };

  const z = num(p.z, 4);
  const B = num(p.B, opCode === 'mill_face' ? 0.6 * Dref : Math.min(num(p.h, 5), Dref));

  // --- скорость резания ---
  const speedByCv = (sCur) => {
    const denom = Math.pow(T, coef.m)
      * (coef.xv ? Math.pow(Math.max(t, 0.01), coef.xv) : 1)
      * (coef.yv ? Math.pow(Math.max(sCur, 0.005), coef.yv) : 1)
      * (coef.uv ? Math.pow(Math.max(B, 0.1), coef.uv) : 1)
      * (coef.pv ? Math.pow(z, coef.pv) : 1);
    return coef.cv * (coef.qv ? Math.pow(Dref, coef.qv) : 1) / denom * Kv;
  };

  const computeState = (sCur, vForce) => {
    let V = vForce !== undefined ? vForce : speedByCv(sCur);
    let n = 1000 * V / (Math.PI * Dref);
    let nLimited = null;
    if (ov.n) { n = num(ov.n); V = Math.PI * Dref * n / 1000; }
    if (machine && machine.n_max > 0) {
      if (n > machine.n_max) { n = machine.n_max; nLimited = 'n_max'; }
      if (n < machine.n_min) { n = machine.n_min; nLimited = 'n_min'; }
      V = Math.PI * Dref * n / 1000;
    }
    return { V, n, nLimited };
  };

  const vOverride = ov.V ? num(ov.V) : undefined;
  let st = computeState(s, vOverride);
  if (st.nLimited === 'n_max') limitedBy.push('обороты ограничены n_max станка');
  if (st.nLimited === 'n_min') limitedBy.push('обороты подняты до n_min станка');

  // --- сила, момент, мощность ---
  const sigma = num(material.tensile_mpa, 600);
  const hb = num(material.hardness_hb, 190);
  const Kp = (matFamily === 'cast_iron')
    ? Math.pow(hb / 190, 0.4)
    : (matFamily === 'aluminum' || matFamily === 'copper') ? 1.0
    : Math.pow(sigma / 750, 0.75);

  const forces = (sCur, state) => {
    let Pz = null, M = null, N = null, Po = null;
    if (family === 'turning' || family === 'thread_turn') {
      if (coef.cp != null) {
        Pz = 10 * coef.cp * Math.pow(Math.max(t, 0.01), coef.xp) * Math.pow(sCur, coef.yp)
          * (coef.np ? Math.pow(state.V, coef.np) : 1) * Kp;
        N = Pz * state.V / 61200;
        M = Pz * Dref / 2000;
      }
    } else if (family === 'milling') {
      if (coef.cp != null) {
        Pz = 10 * coef.cp * Math.pow(Math.max(t, 0.01), coef.xp) * Math.pow(sCur, coef.yp)
          * (coef.up ? Math.pow(B, coef.up) : 1) * z
          / ((coef.qp ? Math.pow(Dref, coef.qp) : 1) * (coef.wp ? Math.pow(state.n, coef.wp) : 1)) * Kp;
        N = Pz * state.V / 61200;
        M = Pz * Dref / 2000;
      }
    } else if (family === 'drilling') {
      if (coef.cm != null) {
        M = 10 * coef.cm * Math.pow(Dref, coef.qm) * Math.pow(sCur, coef.ym) * Kp;
        N = M * state.n / 9550;
      }
      if (coef.cp != null) {
        Po = 10 * coef.cp * Math.pow(Dref, coef.xp) * Math.pow(sCur, coef.yp) * Kp;
      }
    }
    return { Pz, M, N, Po };
  };
  let fr = forces(s, st);

  // --- итеративный подбор под ограничения станка ---
  const Nallow = machine && machine.power_kw > 0 ? 0.85 * machine.power_kw : null;
  const Mallow = machine && machine.torque_nm > 0 ? machine.torque_nm : null;
  if (machine && fr.N != null && (Nallow || Mallow)) {
    let guard = 80;
    let reducedFeed = false, reducedSpeed = false;
    let vCur = st.V;
    while (guard-- > 0 && ((Nallow && fr.N > Nallow) || (Mallow && fr.M != null && fr.M > Mallow))) {
      if (!ov.s && s > Math.max(0.02, 0.4 * s0)) {
        s = s * 0.92;
        st = computeState(s, vOverride);
        reducedFeed = true;
      } else if (!ov.V && !ov.n) {
        vCur = (vCur || st.V) * 0.92;
        st = computeState(s, vCur);
        reducedSpeed = true;
      } else {
        warnings.push('Режим задан вручную и превышает ограничения станка — требуется корректировка.');
        break;
      }
      fr = forces(s, st);
    }
    if (reducedFeed) limitedBy.push('режим ограничен мощностью привода — снижена подача');
    if (reducedSpeed) limitedBy.push('режим ограничен мощностью привода — снижена скорость');
    if ((Nallow && fr.N > Nallow + 1e-6) || (Mallow && fr.M != null && fr.M > Mallow + 1e-6)) {
      warnings.push('Не удалось вписать режим в ограничения станка — проверьте исходные данные.');
    }
  }

  const powerPct = (machine && machine.power_kw > 0 && fr.N != null)
    ? fr.N / machine.power_kw * 100
    : null;

  // --- основное время ---
  const qty = Math.max(1, Math.round(num(p.qty, 1)));
  let To, Lcalc, Sm = null;
  const phi = num(p.phi, 90);
  if (family === 'turning') {
    if (opCode === 'parting') {
      Lcalc = num(p.D, 50) / 2 + 2;
    } else if (opCode === 'grooving') {
      Lcalc = num(p.h, 3) + 1;
    } else if (opCode === 'facing') {
      const y = phi > 0 && phi < 90 ? t / Math.tan(phi * Math.PI / 180) : (phi === 90 ? 0.5 : t);
      Lcalc = num(p.D, 50) / 2 + y + 2;
    } else {
      const y = phi > 0 && phi < 90 ? t / Math.tan(phi * Math.PI / 180) : (phi === 90 ? 0.5 : t);
      Lcalc = num(p.L, 100) + y + 2;
    }
    To = Lcalc * i / (st.n * s);
    trace.push(`То = L·i/(n·s) = ${r(Lcalc, 1)}·${i}/(${r(st.n, 0)}·${r(s, 3)}) = ${r(To, 3)} мин`);
  } else if (family === 'drilling') {
    const D = num(p.D, 10);
    const vrez = (opCode === 'drilling' || opCode === 'center_drill') ? 0.3 * D : Math.max(1, t);
    Lcalc = num(p.L, 25) + vrez + 2;
    To = Lcalc * i / (st.n * s) * qty;
    trace.push(`То = L·i/(n·s)·k = ${r(Lcalc, 1)}·${i}/(${r(st.n, 0)}·${r(s, 3)})·${qty} = ${r(To, 3)} мин`);
  } else if (family === 'milling') {
    let L1;
    if (opCode === 'mill_face') {
      L1 = B < Dref ? 0.5 * (Dref - Math.sqrt(Math.max(Dref * Dref - B * B, 0))) + 3 : Dref / 2 + 3;
    } else {
      L1 = Dref / 2 + 2;
    }
    Lcalc = num(p.L, 100) + L1 + 2;
    Sm = s * z * st.n;
    if (machine && machine.feed_unit === 'mm_min' && machine.feed_max > 0 && Sm > machine.feed_max) {
      Sm = machine.feed_max;
      limitedBy.push('минутная подача ограничена диапазоном станка');
    }
    To = Lcalc * i / Sm;
    trace.push(`Sм = sz·z·n = ${r(s, 3)}·${z}·${r(st.n, 0)} = ${r(Sm, 0)} мм/мин; То = L·i/Sм = ${r(Lcalc, 1)}·${i}/${r(Sm, 0)} = ${r(To, 3)} мин`);
  } else if (family === 'tapping') {
    const P = num(p.P, 1.5);
    Lcalc = num(p.L, 20) + 3 * P;
    To = 2 * Lcalc / (st.n * P) * qty; // прямой + обратный ход
    trace.push(`То = 2·L/(n·P)·k = 2·${r(Lcalc, 1)}/(${r(st.n, 0)}·${P})·${qty} = ${r(To, 3)} мин`);
  } else if (family === 'thread_mill') {
    const P = num(p.P, 2);
    const Dthread = num(p.D, 24);
    Sm = s * z * st.n;
    const helix = Math.PI * Dthread * (num(p.L, 30) / P + 1);
    Lcalc = helix;
    To = helix / Sm * qty;
    trace.push(`То = π·D·(L/P+1)/Sм·k = ${r(helix, 0)}/${r(Sm, 0)}·${qty} = ${r(To, 3)} мин`);
  } else if (family === 'thread_turn') {
    const P = num(p.P, 1.5);
    Lcalc = num(p.L, 30) + 3 * P;
    To = Lcalc * i / (st.n * P);
    trace.push(`То = L·i/(n·P) = ${r(Lcalc, 1)}·${i}/(${r(st.n, 0)}·${P}) = ${r(To, 3)} мин`);
  }

  trace.unshift(
    `V = ${ov.V ? 'задано вручную' : ov.n ? 'из заданных оборотов' : `Cv·Kv/(T^m·t^x·s^y) → ${r(speedByCv(s), 1)} м/мин`}, принято ${r(st.V, 1)} м/мин`,
    `n = 1000·V/(π·D) = 1000·${r(st.V, 1)}/(π·${r(Dref, 1)}) = ${r(st.n, 0)} об/мин`
  );

  return finalize({
    opCode, def, family, machine, material, toolMat, coef,
    t, i, s, szMode, Sm, st, fr, powerPct, To, batch,
    ov, p, T, warnings, limitedBy, trace, qty
  });
}

// ------------------------------------------------------------------
// Шлифование (п.4.5 ТЗ)
// ------------------------------------------------------------------
function grindingCalc(ctx) {
  const { opCode, def, p, ov, batch, machine, material, warnings, limitedBy, trace } = ctx;
  const h = num(p.h, 0.2);
  const k = num(p.k_vyh, 1.25);
  let To, nD = null, V = null, s = null, i = 1, t = null, Sm = null;

  if (opCode === 'grind_ext_plunge') {
    s = num(ov.s, num(p.s_rad, 0.5)); // мм/мин радиальная
    To = h / s * k;
    const D = num(p.D, 60);
    V = num(p.vd, 30);
    nD = 1000 * V / (Math.PI * D);
    trace.push(`То = h/Sрад·k = ${r(h, 3)}/${r(s, 3)}·${k} = ${r(To, 3)} мин`);
  } else if (opCode === 'grind_flat') {
    const L = num(p.L, 200), B = num(p.B, 80);
    t = num(ov.t, num(p.t, 0.015));
    s = num(ov.s, num(p.s_cross, 5));
    V = num(p.v_table, 15);
    i = ov.i ? Math.max(1, Math.round(num(ov.i))) : Math.max(1, Math.ceil(h / t));
    const strokes = Math.max(1, Math.ceil(B / s));
    const Lstroke = L + 50;
    To = (Lstroke * strokes * i) / (1000 * V) * k;
    trace.push(`i = ⌈h/t⌉ = ${i}; ходов по ширине = ⌈B/Sпоп⌉ = ${strokes}`);
    trace.push(`То = Lх·nх·i·k/(1000·Vст) = ${Lstroke}·${strokes}·${i}·${k}/(1000·${V}) = ${r(To, 3)} мин`);
  } else { // круглое наружное продольное / внутреннее
    const D = num(p.D, 60), L = num(p.L, 100);
    t = num(ov.t, num(p.t, opCode === 'grind_int' ? 0.008 : 0.015));
    s = num(ov.s, num(p.s_prod, opCode === 'grind_int' ? 10 : 20)); // мм/об детали
    V = num(p.vd, opCode === 'grind_int' ? 20 : 25); // м/мин
    nD = ov.n ? num(ov.n) : 1000 * V / (Math.PI * D);
    if (machine && machine.n_max > 0) {
      if (nD > machine.n_max) { nD = machine.n_max; limitedBy.push('обороты детали ограничены n_max станка'); }
      if (nD < machine.n_min) { nD = machine.n_min; limitedBy.push('обороты детали подняты до n_min станка'); }
      V = Math.PI * D * nD / 1000;
    }
    i = ov.i ? Math.max(1, Math.round(num(ov.i))) : Math.max(1, Math.ceil(h / t));
    To = (L * i) / (nD * s) * k;
    trace.push(`nд = 1000·Vд/(π·Dд) = ${r(nD, 0)} об/мин; i = ⌈h/t⌉ = ${i}`);
    trace.push(`То = L·i·k/(nд·Sпр) = ${L}·${i}·${k}/(${r(nD, 0)}·${r(s, 2)}) = ${r(To, 3)} мин`);
  }
  warnings.push('Проверка мощности для шлифования не выполняется — контролируйте допустимую скорость круга по паспорту.');

  return finalize({
    opCode, def, family: 'grinding', machine, material, toolMat: null, coef: null,
    t, i, s, szMode: false, Sm, st: { V, n: nD }, fr: { Pz: null, M: null, N: null },
    powerPct: null, To, batch, ov, p, T: null, warnings, limitedBy, trace, qty: 1
  });
}

// ------------------------------------------------------------------
// Нормирование времени и сборка результата
// ------------------------------------------------------------------
function finalize(c) {
  const norms = db.prepare('SELECT * FROM time_norms WHERE op_family = ?').get(c.def.norm)
    || { tv_install: 0.5, tv_transition: 0.3, tv_measure: 0.2, a_obs: 4, a_otl: 4, t_pz: 15 };

  const Tv = c.ov.tv !== undefined && c.ov.tv !== null && c.ov.tv !== ''
    ? num(c.ov.tv)
    : norms.tv_install + norms.tv_transition + norms.tv_measure;
  const aPct = c.ov.a_pct !== undefined && c.ov.a_pct !== null && c.ov.a_pct !== ''
    ? num(c.ov.a_pct)
    : norms.a_obs + norms.a_otl;
  const Tpz = c.ov.t_pz !== undefined && c.ov.t_pz !== null && c.ov.t_pz !== ''
    ? num(c.ov.t_pz)
    : norms.t_pz;

  const To = c.ov.To !== undefined && c.ov.To !== null && c.ov.To !== '' ? num(c.ov.To) : c.To;
  const Top = To + Tv;
  const Tobs = Top * aPct / 100;
  const Tsht = Top + Tobs;
  const Tshtk = Tsht + Tpz / c.batch;

  c.trace.push(`Тв = ${r(Tv, 2)} мин; Топ = То+Тв = ${r(Top, 3)} мин; Тобс.отл = Топ·${r(aPct, 1)}% = ${r(Tobs, 3)} мин`);
  c.trace.push(`Тшт = ${r(Tsht, 3)} мин; Тшт.к = Тшт + Тпз/n = ${r(Tsht, 3)} + ${r(Tpz, 1)}/${c.batch} = ${r(Tshtk, 3)} мин`);

  let status = 'ok';
  if (c.powerPct != null && c.powerPct > 85) status = 'over';
  else if (c.powerPct != null && c.powerPct > 70) status = 'near';
  if (c.limitedBy.length && status === 'ok') status = 'near';

  return {
    ok: true,
    op: c.opCode,
    op_label: c.def.label,
    family: c.family,
    machine: c.machine ? { id: c.machine.id, name: c.machine.name, power_kw: c.machine.power_kw, n_min: c.machine.n_min, n_max: c.machine.n_max } : null,
    material: { grade: c.material.grade, family: materialFamily(c.material) },
    tool: c.toolMat ? { code: c.toolMat.code, name: c.toolMat.name } : null,
    T_life: c.T,
    t: r(c.t, 3),
    i: c.i,
    s: r(c.s, 4),
    s_unit: c.family === 'milling' || c.family === 'thread_mill' ? 'мм/зуб'
      : c.opCode === 'grind_ext_plunge' ? 'мм/мин'
      : c.opCode === 'grind_flat' ? 'мм/ход'
      : 'мм/об',
    Sm: r(c.Sm, 1),
    V: r(c.st.V, 1),
    n: r(c.st.n, 0),
    Pz: r(c.fr.Pz, 0),
    M: r(c.fr.M, 1),
    Po: r(c.fr.Po, 0),
    N: r(c.fr.N, 2),
    power_pct: r(c.powerPct, 1),
    status,
    To: r(To, 3),
    Tv: r(Tv, 2),
    Top: r(Top, 3),
    a_pct: r(aPct, 1),
    Tsht: r(Tsht, 3),
    Tpz: r(Tpz, 1),
    Tshtk: r(Tshtk, 3),
    batch: c.batch,
    cycle_batch: r(Tsht * c.batch + Tpz, 1),
    limited_by: c.limitedBy,
    warnings: c.warnings,
    trace: c.trace
  };
}

module.exports = { OP_DEFS, OP_FIELDS, MACHINE_GROUPS, MATERIAL_FAMILIES, materialFamily, calculate };
