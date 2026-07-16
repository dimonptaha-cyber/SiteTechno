const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'sitetechno.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  description TEXT DEFAULT '',
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id INTEGER NOT NULL,
  permission_id INTEGER NOT NULL,
  PRIMARY KEY (role_id, permission_id),
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
  FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE,
  full_name TEXT DEFAULT '',
  password_hash TEXT NOT NULL,
  role_id INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grade TEXT NOT NULL,
  category TEXT NOT NULL,
  hardness_hb REAL,
  tensile_mpa REAL,
  density REAL,
  machinability_k REAL DEFAULT 1.0,
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS processes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  part_name TEXT DEFAULT '',
  part_number TEXT DEFAULT '',
  material TEXT DEFAULT '',
  blank_type TEXT DEFAULT '',
  description TEXT DEFAULT '',
  owner_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS operations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  process_id INTEGER NOT NULL,
  seq INTEGER NOT NULL DEFAULT 1,
  op_type TEXT NOT NULL,
  name TEXT NOT NULL,
  equipment TEXT DEFAULT '',
  tooling TEXT DEFAULT '',
  params_json TEXT DEFAULT '{}',
  t_main REAL DEFAULT 0,
  t_aux REAL DEFAULT 0,
  t_piece REAL DEFAULT 0,
  notes TEXT DEFAULT '',
  FOREIGN KEY (process_id) REFERENCES processes(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_operations_process ON operations(process_id);
CREATE INDEX IF NOT EXISTS idx_processes_owner ON processes(owner_id);
`);

const PERMISSIONS = [
  ['users.read', 'Просмотр пользователей'],
  ['users.create', 'Создание пользователей'],
  ['users.update', 'Изменение пользователей'],
  ['users.delete', 'Удаление пользователей'],
  ['roles.read', 'Просмотр ролей'],
  ['roles.create', 'Создание ролей'],
  ['roles.update', 'Изменение ролей и прав'],
  ['roles.delete', 'Удаление ролей'],
  ['processes.read.own', 'Просмотр своих ТП'],
  ['processes.read.all', 'Просмотр всех ТП'],
  ['processes.create', 'Создание ТП'],
  ['processes.update.own', 'Редактирование своих ТП'],
  ['processes.update.all', 'Редактирование любых ТП'],
  ['processes.delete.own', 'Удаление своих ТП'],
  ['processes.delete.all', 'Удаление любых ТП'],
  ['processes.approve', 'Утверждение ТП'],
  ['calculators.use', 'Использование калькуляторов'],
  ['materials.read', 'Просмотр справочника материалов'],
  ['materials.write', 'Изменение справочника материалов'],
  ['machines.read', 'Просмотр справочника станков'],
  ['machines.write', 'Изменение паспортов станков'],
  ['references.read', 'Просмотр нормативных справочников'],
  ['references.write', 'Изменение нормативных справочников'],
  ['reports.export', 'Экспорт отчётов'],
  ['admin.panel', 'Доступ к панели администратора']
];

const insertPerm = db.prepare('INSERT OR IGNORE INTO permissions (code, description) VALUES (?, ?)');
PERMISSIONS.forEach(p => insertPerm.run(p[0], p[1]));

const ROLES = [
  {
    name: 'admin',
    display_name: 'Администратор',
    description: 'Полный доступ ко всем функциям системы',
    is_system: 1,
    perms: PERMISSIONS.map(p => p[0])
  },
  {
    name: 'chief_technologist',
    display_name: 'Главный технолог',
    description: 'Управление техпроцессами и материалами, утверждение ТП',
    is_system: 1,
    perms: [
      'users.read', 'roles.read',
      'processes.read.all', 'processes.create', 'processes.update.all',
      'processes.delete.all', 'processes.approve',
      'calculators.use', 'materials.read', 'materials.write', 'reports.export',
      'machines.read', 'machines.write', 'references.read', 'references.write'
    ]
  },
  {
    name: 'technologist',
    display_name: 'Технолог',
    description: 'Разработка техпроцессов, расчёты времени обработки',
    is_system: 1,
    perms: [
      'processes.read.own', 'processes.read.all', 'processes.create',
      'processes.update.own', 'processes.delete.own',
      'calculators.use', 'materials.read', 'reports.export',
      'machines.read', 'machines.write', 'references.read'
    ]
  },
  {
    name: 'viewer',
    display_name: 'Наблюдатель',
    description: 'Только просмотр документации и калькуляторов',
    is_system: 1,
    perms: ['processes.read.all', 'calculators.use', 'materials.read',
            'machines.read', 'references.read']
  },
  {
    name: 'guest',
    display_name: 'Гость',
    description: 'Минимальный доступ — только калькуляторы',
    is_system: 1,
    perms: ['calculators.use']
  }
];

const insertRole = db.prepare(
  'INSERT OR IGNORE INTO roles (name, display_name, description, is_system) VALUES (?, ?, ?, ?)'
);
const getRoleByName = db.prepare('SELECT id FROM roles WHERE name = ?');
const getPermByCode = db.prepare('SELECT id FROM permissions WHERE code = ?');
const linkRolePerm = db.prepare(
  'INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)'
);

ROLES.forEach(r => {
  insertRole.run(r.name, r.display_name, r.description, r.is_system);
  const role = getRoleByName.get(r.name);
  r.perms.forEach(code => {
    const perm = getPermByCode.get(code);
    if (perm) linkRolePerm.run(role.id, perm.id);
  });
});

const adminUsername = process.env.ADMIN_USERNAME || 'admin';
const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
const existingAdmin = db.prepare('SELECT id FROM users WHERE username = ?').get(adminUsername);
if (!existingAdmin) {
  const adminRole = getRoleByName.get('admin');
  const hash = bcrypt.hashSync(adminPassword, 10);
  db.prepare(
    'INSERT INTO users (username, email, full_name, password_hash, role_id) VALUES (?, ?, ?, ?, ?)'
  ).run(adminUsername, 'admin@sitetechno.local', 'Системный администратор', hash, adminRole.id);
  console.log(`[db] Admin user created: ${adminUsername} / ${adminPassword}`);
}

const seedMaterial = db.prepare(`
  INSERT OR IGNORE INTO materials (grade, category, hardness_hb, tensile_mpa, density, machinability_k, notes)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);
const materialsSeed = [
  ['Сталь 45', 'Конструкционная сталь', 197, 600, 7.85, 1.0, 'ГОСТ 1050'],
  ['Сталь 40Х', 'Легированная сталь', 217, 980, 7.82, 0.85, 'ГОСТ 4543'],
  ['12Х18Н10Т', 'Нержавеющая сталь', 200, 540, 7.9, 0.55, 'ГОСТ 5632'],
  ['Сталь 20', 'Конструкционная сталь', 163, 410, 7.85, 1.1, 'ГОСТ 1050'],
  ['У8А', 'Инструментальная сталь', 187, 600, 7.83, 0.7, 'ГОСТ 1435'],
  ['Чугун СЧ20', 'Серый чугун', 200, 200, 7.1, 1.2, 'ГОСТ 1412'],
  ['АК6', 'Алюминиевый сплав', 95, 400, 2.75, 3.0, 'ГОСТ 4784'],
  ['Д16Т', 'Дюралюминий', 105, 440, 2.78, 2.8, 'ГОСТ 4784'],
  ['ЛС59-1', 'Латунь', 90, 360, 8.45, 4.0, 'ГОСТ 15527'],
  ['БрАЖ9-4', 'Бронза', 110, 600, 7.6, 1.6, 'ГОСТ 18175'],
  ['ВТ1-0', 'Титан', 131, 390, 4.5, 0.4, 'ГОСТ 19807'],
  ['ВТ6', 'Титановый сплав', 285, 950, 4.43, 0.25, 'ГОСТ 19807']
];
materialsSeed.forEach(m => seedMaterial.run(...m));

// Модуль «Режимы резания»: станки, коэффициенты, нормативы, настройки
require('./cutting-schema')(db);

function getUserPermissions(userId) {
  const rows = db.prepare(`
    SELECT p.code FROM permissions p
    JOIN role_permissions rp ON rp.permission_id = p.id
    JOIN users u ON u.role_id = rp.role_id
    WHERE u.id = ?
  `).all(userId);
  return rows.map(r => r.code);
}

function getRolePermissions(roleId) {
  const rows = db.prepare(`
    SELECT p.id, p.code, p.description FROM permissions p
    JOIN role_permissions rp ON rp.permission_id = p.id
    WHERE rp.role_id = ?
  `).all(roleId);
  return rows;
}

module.exports = { db, getUserPermissions, getRolePermissions };
