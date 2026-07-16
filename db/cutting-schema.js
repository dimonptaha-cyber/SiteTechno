// Схема и предзаполнение справочников модуля «Режимы резания»:
// станки, инструментальные материалы, коэффициенты Cv/Cp (Косилова, т.2),
// нормативы времени, настройки предприятия.
// Все числовые значения — редактируемые значения по умолчанию: точные
// паспортные данные станков и нормативы уточняются пользователем в интерфейсе.

module.exports = function initCuttingSchema(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS machines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  machine_group TEXT NOT NULL,          -- turning | milling | drilling | grinding
  subtype TEXT DEFAULT '',
  cnc_system TEXT DEFAULT '',
  n_min REAL DEFAULT 0,
  n_max REAL DEFAULT 0,
  power_kw REAL DEFAULT 0,
  torque_nm REAL,
  feed_min REAL,
  feed_max REAL,
  feed_unit TEXT DEFAULT 'mm_rev',      -- mm_rev | mm_min
  travel_x REAL, travel_y REAL, travel_z REAL,
  travels_note TEXT DEFAULT '',
  max_diameter REAL,
  max_size_note TEXT DEFAULT '',
  tool_positions INTEGER,
  accuracy_um REAL,
  ops_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT DEFAULT '',
  passport_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tool_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  class TEXT NOT NULL,                  -- hss | carbide | ceramic | cbn | pcd
  kuv REAL NOT NULL DEFAULT 1.0,
  notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS cutting_coefficients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  op_family TEXT NOT NULL,              -- turning | milling | drilling | tapping | thread_turn
  op_code TEXT DEFAULT '',              -- уточнение по виду операции ('' = вся группа)
  material_family TEXT NOT NULL,        -- steel | stainless | cast_iron | aluminum | copper | titanium
  tool_class TEXT NOT NULL,             -- hss | carbide | ceramic | cbn | pcd
  cv REAL NOT NULL,
  qv REAL NOT NULL DEFAULT 0,
  xv REAL NOT NULL DEFAULT 0,
  yv REAL NOT NULL DEFAULT 0,
  uv REAL NOT NULL DEFAULT 0,
  pv REAL NOT NULL DEFAULT 0,
  m  REAL NOT NULL DEFAULT 0.2,
  t_default REAL NOT NULL DEFAULT 60,   -- стойкость T, мин
  cp REAL, xp REAL, yp REAL, np REAL,   -- сила Pz (точение/фрезерование) или осевая сила Po (сверление)
  up REAL DEFAULT 0, qp REAL DEFAULT 0, wp REAL DEFAULT 0, -- доп. показатели силы (фрезерование)
  cm REAL, qm REAL, ym REAL,            -- крутящий момент (сверление)
  notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS time_norms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  op_family TEXT UNIQUE NOT NULL,
  tv_install REAL NOT NULL DEFAULT 0.5,     -- установка/снятие детали, мин
  tv_transition REAL NOT NULL DEFAULT 0.3,  -- подвод/отвод, смена инструмента, мин
  tv_measure REAL NOT NULL DEFAULT 0.2,     -- измерения, мин
  a_obs REAL NOT NULL DEFAULT 4,            -- обслуживание рабочего места, %
  a_otl REAL NOT NULL DEFAULT 4,            -- отдых и личные надобности, %
  t_pz REAL NOT NULL DEFAULT 15,            -- подготовительно-заключительное, мин на партию
  notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
`);

  // Дедупликация материалов: сидинг в database.js использует INSERT OR IGNORE,
  // но без уникального индекса по марке записи дублировались на каждом старте.
  db.exec(`
    DELETE FROM materials WHERE id NOT IN (SELECT MIN(id) FROM materials GROUP BY grade);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_materials_grade ON materials(grade);
  `);

  // --- миграции существующих таблиц ---
  const ensureColumn = (table, col, ddl) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  };
  ensureColumn('processes', 'batch_size', "batch_size INTEGER NOT NULL DEFAULT 1");
  ensureColumn('processes', 'drawing_no', "drawing_no TEXT DEFAULT ''");
  ensureColumn('processes', 'hardness', "hardness TEXT DEFAULT ''");
  ensureColumn('processes', 'mass_kg', 'mass_kg REAL');
  ensureColumn('operations', 'machine_id', 'machine_id INTEGER');
  ensureColumn('operations', 'op_code', "op_code TEXT DEFAULT ''");
  ensureColumn('operations', 't_pz', 't_pz REAL DEFAULT 0');

  // --- станки предприятия (паспорта-заготовки, редактируются пользователем) ---
  const TURN_OPS = ['turn_rough', 'turn_finish', 'facing', 'boring', 'parting', 'grooving',
    'thread_turn', 'center_drill', 'countersink', 'reaming'];
  const TURN_LIVE_OPS = TURN_OPS.concat(['drilling', 'tapping', 'mill_end']);
  const MILL_OPS = ['mill_face', 'mill_end', 'mill_slot', 'drilling', 'countersink',
    'reaming', 'boring', 'tapping', 'thread_mill', 'engraving'];
  const DRILL_OPS = ['drilling', 'countersink', 'reaming', 'tapping', 'boring'];

  const NOTE = 'Значения по умолчанию — сверьте и заполните по паспорту станка.';
  const MACHINES = [
    // [name, group, subtype, cnc, n_min, n_max, power, torque, f_min, f_max, f_unit, x, y, z, maxD, pos, ops, notes]
    ['NEWAY NL636T', 'turning', 'Токарный станок с ЧПУ', 'Fanuc', 20, 2200, 22, null, 0.01, 2.0, 'mm_rev', 600, null, 1000, 630, 12, TURN_OPS, NOTE],
    ['NEWAY NL404T', 'turning', 'Токарный станок с ЧПУ', 'Fanuc', 30, 3500, 15, null, 0.01, 2.0, 'mm_rev', 300, null, 600, 400, 12, TURN_OPS, NOTE],
    ['TAKISAWA NEX-108M', 'turning', 'Токарный с приводным инструментом', 'Fanuc', 40, 5000, 11, null, 0.01, 2.0, 'mm_rev', 200, null, 400, 250, 12, TURN_LIVE_OPS, NOTE + ' Приводной инструмент, ось C.'],
    ['MAZAK QT-6G', 'turning', 'Токарный станок с ЧПУ', 'Mazatrol', 40, 4000, 11, null, 0.01, 2.0, 'mm_rev', 250, null, 500, 300, 12, TURN_OPS, NOTE],
    ['MAZAK QTN-200IMS', 'turning', 'Токарный с приводным инструментом', 'Mazatrol', 35, 5000, 18.5, null, 0.01, 2.0, 'mm_rev', 300, null, 600, 350, 12, TURN_LIVE_OPS, NOTE + ' Приводной инструмент, оси C/Y.'],
    ['NEWAY HE63D', 'milling', 'Горизонтальный обрабатывающий центр', 'Fanuc', 20, 6000, 26, null, 1, 10000, 'mm_min', 1000, 900, 900, null, 60, MILL_OPS, NOTE],
    ['NEWAY HM100VD', 'milling', 'Горизонтальный обрабатывающий центр', 'Fanuc', 20, 4000, 30, null, 1, 8000, 'mm_min', 1600, 1200, 1200, null, 60, MILL_OPS, NOTE],
    ['NEWAY PM2560HZ', 'milling', 'Портальный фрезерно-расточной (гантри)', 'Siemens', 10, 3000, 37, null, 1, 6000, 'mm_min', 6000, 2500, 1000, null, 24, MILL_OPS, NOTE],
    ['NEWAY PM2580HZ', 'milling', 'Портальный фрезерно-расточной (гантри)', 'Siemens', 10, 3000, 37, null, 1, 6000, 'mm_min', 8000, 2500, 1000, null, 24, MILL_OPS, NOTE],
    ['NEWAY VH1260S', 'milling', 'Вертикальный обрабатывающий центр', 'Fanuc', 20, 8000, 15, null, 1, 10000, 'mm_min', 1200, 600, 600, null, 24, MILL_OPS, NOTE],
    ['NEWAY VM1780H', 'milling', 'Вертикальный обрабатывающий центр', 'Fanuc', 20, 6000, 22, null, 1, 10000, 'mm_min', 1700, 800, 800, null, 24, MILL_OPS, NOTE],
    ['MICRON WF-61C', 'milling', 'Координатно-фрезерный/расточной', 'Heidenhain', 20, 4000, 11, null, 1, 4000, 'mm_min', 600, 400, 400, null, 1, MILL_OPS, NOTE],
    ['MICRON WF3DCM', 'milling', 'Координатно-фрезерный/расточной', 'Heidenhain', 20, 4000, 11, null, 1, 4000, 'mm_min', 500, 400, 400, null, 1, MILL_OPS, NOTE],
    ['ВМ-127', 'drilling', 'Вертикально-сверлильный/расточной', '—', 31.5, 1400, 4.5, null, 0.05, 1.6, 'mm_rev', null, null, 250, 50, 1, DRILL_OPS, NOTE],
    ['CHANGYI MK1332×1000', 'grinding', 'Круглошлифовальный', 'CNC', 30, 400, 7.5, null, null, null, 'mm_rev', 1000, null, null, 320, 1, ['grind_ext_long', 'grind_ext_plunge'], NOTE],
    ['CHANGYI MK2130', 'grinding', 'Внутришлифовальный / плоскошлифовальный', 'CNC', 50, 600, 7.5, null, null, null, 'mm_rev', null, null, null, 300, 1, ['grind_int', 'grind_flat'], NOTE + ' Уточните точный тип станка (внутришлифовальный или плоскошлифовальный) и оставьте нужные операции.'],
    ['KAITY KGS610 CNC-3', 'grinding', 'Плоскошлифовальный', 'CNC', 20, 50, 5.5, null, null, null, 'mm_min', 600, 300, null, null, 1, ['grind_flat'], NOTE]
  ];

  const machinesCount = db.prepare('SELECT COUNT(*) c FROM machines').get().c;
  if (machinesCount === 0) {
    const ins = db.prepare(`
      INSERT INTO machines (name, machine_group, subtype, cnc_system, n_min, n_max, power_kw, torque_nm,
        feed_min, feed_max, feed_unit, travel_x, travel_y, travel_z, max_diameter, tool_positions, ops_json, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    MACHINES.forEach(m => ins.run(
      m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10],
      m[11], m[12], m[13], m[14], m[15], JSON.stringify(m[16]), m[17]
    ));
  }

  // --- инструментальные материалы (Kuv — коэффициент инструмента внутри класса) ---
  const TOOLS = [
    ['R6M5', 'Р6М5 (быстрорез)', 'hss', 1.0, 'Базовый быстрорежущий'],
    ['R18', 'Р18 (быстрорез)', 'hss', 1.0, ''],
    ['T15K6', 'Т15К6 (тв. сплав)', 'carbide', 1.0, 'База для сталей'],
    ['T5K10', 'Т5К10 (тв. сплав)', 'carbide', 0.65, 'Черновая по стали'],
    ['VK8', 'ВК8 (тв. сплав)', 'carbide', 0.83, 'Чугун, цветные, титан'],
    ['VK6', 'ВК6 (тв. сплав)', 'carbide', 1.0, 'База для чугуна'],
    ['CER', 'Керамика ВОК-60', 'ceramic', 1.4, 'Чистовая по закалённым'],
    ['CBN', 'Эльбор (CBN)', 'cbn', 2.0, 'Закалённые стали'],
    ['PCD', 'Алмаз (PCD)', 'pcd', 2.5, 'Цветные сплавы']
  ];
  const insTool = db.prepare('INSERT OR IGNORE INTO tool_materials (code, name, class, kuv, notes) VALUES (?, ?, ?, ?, ?)');
  TOOLS.forEach(t => insTool.run(...t));

  // --- коэффициенты режимов (Косилова т.2, представительные значения, редактируются) ---
  // [family, op_code, mat, tool, cv,qv,xv,yv,uv,pv,m, T, cp,xp,yp,np, up,qp,wp, cm,qm,ym, notes]
  const COEF = [
    // Точение
    ['turning', '', 'steel', 'carbide', 350, 0, 0.15, 0.35, 0, 0, 0.20, 60, 300, 1.0, 0.75, -0.15, 0, 0, 0, null, null, null, 'Наружное точение, Т15К6, сталь'],
    ['turning', '', 'steel', 'hss', 56, 0, 0.25, 0.66, 0, 0, 0.125, 60, 300, 1.0, 0.75, -0.15, 0, 0, 0, null, null, null, 'Р18, сталь, s>0.25'],
    ['turning', '', 'stainless', 'carbide', 240, 0, 0.15, 0.45, 0, 0, 0.20, 60, 300, 1.0, 0.75, -0.15, 0, 0, 0, null, null, null, 'Нержавеющие стали'],
    ['turning', '', 'cast_iron', 'carbide', 243, 0, 0.15, 0.40, 0, 0, 0.20, 60, 92, 1.0, 0.75, 0, 0, 0, 0, null, null, null, 'ВК6, серый чугун'],
    ['turning', '', 'cast_iron', 'hss', 24, 0, 0.15, 0.40, 0, 0, 0.15, 60, 92, 1.0, 0.75, 0, 0, 0, 0, null, null, null, ''],
    ['turning', '', 'aluminum', 'carbide', 485, 0, 0.12, 0.25, 0, 0, 0.28, 60, 40, 1.0, 0.75, 0, 0, 0, 0, null, null, null, 'Алюминиевые сплавы'],
    ['turning', '', 'aluminum', 'hss', 300, 0, 0.12, 0.25, 0, 0, 0.28, 60, 40, 1.0, 0.75, 0, 0, 0, 0, null, null, null, ''],
    ['turning', '', 'copper', 'carbide', 420, 0, 0.12, 0.30, 0, 0, 0.23, 60, 55, 1.0, 0.66, 0, 0, 0, 0, null, null, null, 'Медные сплавы'],
    ['turning', '', 'titanium', 'carbide', 140, 0, 0.15, 0.45, 0, 0, 0.20, 60, 300, 1.0, 0.75, -0.15, 0, 0, 0, null, null, null, 'Титановые сплавы'],
    // Отрезка/канавки (пониженные скорости, сила по стали)
    ['turning', 'parting', 'steel', 'carbide', 47, 0, 0, 0.80, 0, 0, 0.20, 60, 408, 0.72, 0.8, 0, 0, 0, 0, null, null, null, 'Отрезка/канавки, t = ширина резца'],
    ['turning', 'parting', 'steel', 'hss', 23.7, 0, 0, 0.66, 0, 0, 0.25, 60, 408, 0.72, 0.8, 0, 0, 0, 0, null, null, null, ''],
    // Нарезание резьбы резцом
    ['thread_turn', '', 'steel', 'carbide', 244, 0, 0.23, 0.30, 0, 0, 0.20, 70, 300, 1.0, 0.75, -0.15, 0, 0, 0, null, null, null, 'Резьбовые резцы, s = шаг P'],
    ['thread_turn', '', 'steel', 'hss', 32.7, 0, 0, 0.50, 0, 0, 0.11, 70, 300, 1.0, 0.75, -0.15, 0, 0, 0, null, null, null, ''],
    // Фрезерование: V = Cv·D^q / (T^m · t^x · sz^y · B^u · z^p); Pz = 10·Cp·t^x·sz^y·B^u·z / (D^q·n^w)
    ['milling', 'mill_face', 'steel', 'carbide', 332, 0.2, 0.1, 0.4, 0.2, 0, 0.20, 180, 825, 1.0, 0.75, 0, 1.1, 1.3, 0.2, null, null, null, 'Торцевое, Т15К6'],
    ['milling', 'mill_face', 'steel', 'hss', 64.7, 0.25, 0.1, 0.4, 0.15, 0, 0.20, 120, 82.5, 0.95, 0.8, 0, 1.1, 1.1, 0, null, null, null, 'Торцевое, Р6М5'],
    ['milling', 'mill_face', 'cast_iron', 'carbide', 445, 0.2, 0.15, 0.35, 0.2, 0, 0.32, 180, 54.5, 0.9, 0.74, 0, 1.0, 1.0, 0, null, null, null, 'Торцевое, ВК6, чугун'],
    ['milling', '', 'steel', 'carbide', 234, 0.44, 0.24, 0.26, 0.1, 0.13, 0.37, 80, 12.5, 0.85, 0.75, 0, 1.0, 0.73, -0.13, null, null, null, 'Концевое/пазовое, тв. сплав'],
    ['milling', '', 'steel', 'hss', 46.7, 0.45, 0.5, 0.5, 0.1, 0.1, 0.33, 80, 68.2, 0.86, 0.72, 0, 1.0, 0.86, 0, null, null, null, 'Концевое/пазовое, Р6М5'],
    ['milling', '', 'cast_iron', 'hss', 72, 0.7, 0.5, 0.2, 0.3, 0.3, 0.25, 80, 30, 0.83, 0.65, 0, 1.0, 0.83, 0, null, null, null, 'Концевое, чугун'],
    ['milling', '', 'aluminum', 'carbide', 580, 0.44, 0.24, 0.26, 0.1, 0.13, 0.37, 80, 6, 0.85, 0.75, 0, 1.0, 0.73, -0.13, null, null, null, 'Концевое, алюминий'],
    // Сверление: V = Cv·D^q/(T^m·s^y); M = 10·Cм·D^qm·s^ym; Po = 10·Cp·D^xp·s^yp
    ['drilling', 'drilling', 'steel', 'hss', 9.8, 0.40, 0, 0.50, 0, 0, 0.20, 25, 68, 1.0, 0.7, 0, 0, 0, 0, 0.0345, 2.0, 0.8, 'Сверление, Р6М5, сталь'],
    ['drilling', 'drilling', 'steel', 'carbide', 17, 0.25, 0, 0.40, 0, 0, 0.125, 45, 68, 1.0, 0.7, 0, 0, 0, 0, 0.0345, 2.0, 0.8, 'Сверление, тв. сплав'],
    ['drilling', 'drilling', 'cast_iron', 'hss', 14.7, 0.25, 0, 0.55, 0, 0, 0.125, 35, 42.7, 1.0, 0.8, 0, 0, 0, 0, 0.021, 2.0, 0.8, 'Сверление, чугун'],
    ['drilling', 'drilling', 'aluminum', 'hss', 36.3, 0.25, 0, 0.55, 0, 0, 0.125, 35, 25, 1.0, 0.7, 0, 0, 0, 0, 0.012, 2.0, 0.8, 'Сверление, алюминий'],
    ['drilling', 'countersink', 'steel', 'hss', 16.3, 0.3, 0.2, 0.5, 0, 0, 0.30, 40, 67, 1.2, 0.65, 0, 0, 0, 0, 0.09, 1.0, 0.8, 'Зенкерование (t=(D-D0)/2)'],
    ['drilling', 'countersink', 'cast_iron', 'hss', 18.8, 0.2, 0.1, 0.4, 0, 0, 0.125, 40, 38, 1.2, 0.65, 0, 0, 0, 0, 0.085, 1.0, 0.8, ''],
    ['drilling', 'reaming', 'steel', 'hss', 10.5, 0.3, 0.2, 0.65, 0, 0, 0.40, 60, null, null, null, null, 0, 0, 0, null, null, null, 'Развёртывание'],
    ['drilling', 'reaming', 'cast_iron', 'hss', 15.6, 0.2, 0.1, 0.5, 0, 0, 0.30, 60, null, null, null, null, 0, 0, 0, null, null, null, ''],
    // Метчики / резьбофрезы: cv = скорость напрямую (все показатели 0)
    ['tapping', '', 'steel', 'hss', 10, 0, 0, 0, 0, 0, 0, 30, null, null, null, null, 0, 0, 0, null, null, null, 'Метчик по стали: V ≈ 10 м/мин'],
    ['tapping', '', 'stainless', 'hss', 5, 0, 0, 0, 0, 0, 0, 30, null, null, null, null, 0, 0, 0, null, null, null, ''],
    ['tapping', '', 'cast_iron', 'hss', 7, 0, 0, 0, 0, 0, 0, 30, null, null, null, null, 0, 0, 0, null, null, null, ''],
    ['tapping', '', 'aluminum', 'hss', 18, 0, 0, 0, 0, 0, 0, 30, null, null, null, null, 0, 0, 0, null, null, null, ''],
    ['tapping', '', 'titanium', 'hss', 4, 0, 0, 0, 0, 0, 0, 30, null, null, null, null, 0, 0, 0, null, null, null, ''],
    ['tapping', 'thread_mill', 'steel', 'carbide', 120, 0, 0, 0, 0, 0, 0, 80, null, null, null, null, 0, 0, 0, null, null, null, 'Резьбофреза, тв. сплав']
  ];
  const coefCount = db.prepare('SELECT COUNT(*) c FROM cutting_coefficients').get().c;
  if (coefCount === 0) {
    const insCoef = db.prepare(`
      INSERT INTO cutting_coefficients (op_family, op_code, material_family, tool_class,
        cv, qv, xv, yv, uv, pv, m, t_default, cp, xp, yp, np, up, qp, wp, cm, qm, ym, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    COEF.forEach(c => insCoef.run(...c));
  }

  // --- нормативы времени (ОМН для станков с ЧПУ, представительные значения) ---
  const NORMS = [
    // [family, install, transition, measure, a_obs, a_otl, t_pz, notes]
    ['turning', 0.45, 0.25, 0.20, 4, 4, 18, 'Токарные с ЧПУ, патрон, деталь до 5 кг'],
    ['milling', 0.70, 0.35, 0.25, 5, 4, 24, 'Фрезерные/ОЦ, крепление в тисках/прихватами'],
    ['drilling', 0.30, 0.15, 0.12, 4, 4, 10, 'Сверлильные, кондуктор/тиски'],
    ['tapping', 0.30, 0.20, 0.15, 4, 4, 10, 'Резьбонарезание метчиком'],
    ['thread_turn', 0.45, 0.30, 0.25, 4, 4, 18, 'Резьба резцом на токарном'],
    ['grinding', 0.60, 0.40, 0.35, 7, 4, 20, 'Шлифовальные (в aобс включена правка круга)']
  ];
  const insNorm = db.prepare(`
    INSERT OR IGNORE INTO time_norms (op_family, tv_install, tv_transition, tv_measure, a_obs, a_otl, t_pz, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  NORMS.forEach(n => insNorm.run(...n));

  // --- настройки предприятия (шапка отчёта) ---
  const SETTINGS = [
    ['company_name', 'Наименование предприятия'],
    ['company_dept', 'Технологическое бюро'],
    ['developer_name', ''],
    ['rater_name', ''],
    ['approver_name', '']
  ];
  const insSetting = db.prepare('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)');
  SETTINGS.forEach(s => insSetting.run(...s));
};
