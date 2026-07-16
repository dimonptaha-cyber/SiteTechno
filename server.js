require('dotenv').config();
const express = require('express');
const cookieParser = require('cookie-parser');
const path = require('path');

require('./db/database'); // init schema + seed

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/roles', require('./routes/roles'));
app.use('/api/materials', require('./routes/materials'));
app.use('/api/processes', require('./routes/processes'));
app.use('/api/calc', require('./routes/calculators'));
app.use('/api/machines', require('./routes/machines'));
app.use('/api/cutting', require('./routes/cutting'));

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.get('/health', (req, res) => res.json({ ok: true, ts: Date.now() }));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Внутренняя ошибка сервера' });
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => {
  console.log(`╔══════════════════════════════════════════╗`);
  console.log(`║   SiteTechno  ::  http://localhost:${PORT}   ║`);
  console.log(`╚══════════════════════════════════════════╝`);
});
