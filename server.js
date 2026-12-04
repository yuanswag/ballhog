require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const pool = require('./db');

if (!process.env.SESSION_SECRET) {
  console.error('SESSION_SECRET is missing. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

const isProd = process.env.NODE_ENV === 'production';
const app = express();
if (isProd) app.set('trust proxy', 1);
app.disable('x-powered-by');

// ---------- Security headers, body parsing, sessions ----------
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      'upgrade-insecure-requests': isProd ? [] : null, // allow plain http on localhost
    },
  },
}));
app.use(express.json({ limit: '10kb' }));

const mysqlCallback = require('mysql2');
const sessionPool = mysqlCallback.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || 'ballhog',
  ssl: process.env.DB_SSL === 'true' ? { minVersion: 'TLSv1.2', rejectUnauthorized: true } : undefined,
  connectionLimit: 3,
});

const store = new MySQLStore({
  createDatabaseTable: true,
  expiration: 2 * 60 * 60 * 1000,
}, sessionPool);

app.use(session({
  name: 'ballhog.sid',
  secret: process.env.SESSION_SECRET,
  store,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: { httpOnly: true, sameSite: 'lax', secure: isProd, maxAge: 2 * 60 * 60 * 1000 },
}));

// ---------- CSRF protection (token stored in the server-side session) ----------
app.use('/api', (req, res, next) => {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(32).toString('hex');
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const sent = Buffer.from(req.get('x-csrf-token') || '');
  const real = Buffer.from(req.session.csrf);
  if (sent.length !== real.length || !crypto.timingSafeEqual(sent, real)) {
    return res.status(403).json({ error: 'Session expired. Please refresh the page.' });
  }
  next();
});

// ---------- Helpers ----------
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 15, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many attempts. Try again in 15 minutes.' },
});

function manilaNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function isRealDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
}

// Booking window: today up to 30 days ahead
function checkDate(s) {
  const now = manilaNow();
  return isRealDate(s) && s >= now.date && s <= addDays(now.date, 30);
}

function startsInFuture(dateStr, hour) {
  const now = manilaNow();
  return dateStr > now.date || (dateStr === now.date && hour > now.hour);
}

function startSession(req, u) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => { // new session ID on login prevents session fixation
      if (err) return reject(err);
      req.session.user = { id: u.id, name: u.name, role: u.role };
      req.session.csrf = crypto.randomBytes(32).toString('hex');
      req.session.save((e) => (e ? reject(e) : resolve()));
    });
  });
}

const requireAuth = (req, res, next) =>
  req.session.user ? next() : res.status(401).json({ error: 'Please log in first.' });
const requireAdmin = (req, res, next) =>
  req.session.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Admins only.' });

// ---------- Auth ----------
app.get('/api/auth/me', (req, res) => {
  res.json({ user: req.session.user || null, csrf: req.session.csrf });
});

app.post('/api/auth/register', authLimiter, wrap(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const phone = String(req.body.phone || '').trim();
  const password = String(req.body.password || '');

  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: 'Enter your full name.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (!/^(09|\+639)\d{9}$/.test(phone)) return res.status(400).json({ error: 'Enter a PH mobile number like 09171234567.' });
  if (password.length < 8 || password.length > 72 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return res.status(400).json({ error: 'Password needs 8+ characters with at least one letter and one number.' });
  }

  const hash = await bcrypt.hash(password, 12);
  try {
    const [r] = await pool.execute(
      'INSERT INTO users (name,email,phone,password_hash) VALUES (?,?,?,?)', [name, email, phone, hash]);
    const user = { id: r.insertId, name, role: 'user' };
    await startSession(req, user);
    res.status(201).json({ user, csrf: req.session.csrf });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That email is already registered.' });
    throw e;
  }
}));

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12); // keeps timing similar for unknown emails

app.post('/api/auth/login', authLimiter, wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const [rows] = await pool.execute('SELECT id,name,role,password_hash FROM users WHERE email = ?', [email]);
  const u = rows[0];
  const ok = await bcrypt.compare(password, u ? u.password_hash : DUMMY_HASH);
  if (!u || !ok) return res.status(401).json({ error: 'Wrong email or password.' });
  const user = { id: u.id, name: u.name, role: u.role };
  await startSession(req, user);
  res.json({ user, csrf: req.session.csrf });
}));

app.post('/api/auth/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('ballhog.sid');
    res.json({ ok: true });
  });
});

// ---------- Courts ----------
app.get('/api/courts', wrap(async (req, res) => {
  const [rows] = await pool.execute(
    'SELECT id,name,location,description,price_per_hour,open_hour,close_hour FROM courts WHERE is_active = 1 ORDER BY name');
  res.json({ courts: rows });
}));

app.get('/api/courts/:id/availability', wrap(async (req, res) => {
  const date = String(req.query.date || '');
  if (!checkDate(date)) return res.status(400).json({ error: 'Pick a date within the next 30 days.' });
  const [courts] = await pool.execute('SELECT * FROM courts WHERE id = ? AND is_active = 1', [Number(req.params.id)]);
  const court = courts[0];
  if (!court) return res.status(404).json({ error: 'Court not found.' });

  const [taken] = await pool.execute(
    "SELECT start_hour FROM reservations WHERE court_id = ? AND reservation_date = ? AND status = 'confirmed'",
    [court.id, date]);
  const takenSet = new Set(taken.map((t) => t.start_hour));
  const slots = [];
  for (let hour = court.open_hour; hour < court.close_hour; hour++) {
    slots.push({ hour, taken: takenSet.has(hour) || !startsInFuture(date, hour) });
  }
  res.json({ price: court.price_per_hour, slots });
}));

// ---------- Reservations ----------
app.post('/api/reservations', requireAuth, wrap(async (req, res) => {
  const courtId = Number(req.body.court_id);
  const date = String(req.body.date || '');
  const hours = Array.isArray(req.body.hours) ? [...new Set(req.body.hours.map(Number))].sort((a, b) => a - b) : [];

  if (!Number.isInteger(courtId) || !checkDate(date)) return res.status(400).json({ error: 'Invalid court or date.' });
  if (hours.length < 1 || hours.length > 4 || !hours.every(Number.isInteger)) {
    return res.status(400).json({ error: 'Choose 1 to 4 hourly slots.' });
  }

  const [courts] = await pool.execute('SELECT * FROM courts WHERE id = ? AND is_active = 1', [courtId]);
  const court = courts[0];
  if (!court) return res.status(404).json({ error: 'Court not found.' });
  if (!hours.every((h) => h >= court.open_hour && h < court.close_hour && startsInFuture(date, h))) {
    return res.status(400).json({ error: 'One of the slots is outside opening hours or already past.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    for (const h of hours) {
      await conn.execute(
        'INSERT INTO reservations (user_id,court_id,reservation_date,start_hour,price) VALUES (?,?,?,?,?)',
        [req.session.user.id, court.id, date, h, court.price_per_hour]);
    }
    await conn.commit();
    res.status(201).json({ ok: true, total: court.price_per_hour * hours.length });
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Someone just booked one of those slots. Pick another.' });
    throw e;
  } finally {
    conn.release();
  }
}));

app.get('/api/reservations/mine', requireAuth, wrap(async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT r.id, r.reservation_date, r.start_hour, r.price, r.status, c.name AS court_name
       FROM reservations r JOIN courts c ON c.id = r.court_id
      WHERE r.user_id = ? ORDER BY r.reservation_date DESC, r.start_hour DESC`, [req.session.user.id]);
  res.json({ reservations: rows });
}));

app.delete('/api/reservations/:id', requireAuth, wrap(async (req, res) => {
  const isAdmin = req.session.user.role === 'admin';
  const [rows] = await pool.execute('SELECT * FROM reservations WHERE id = ?', [Number(req.params.id)]);
  const r = rows[0];
  // Users can only touch their own bookings (checked on the server, not just hidden in the UI)
  if (!r || (!isAdmin && r.user_id !== req.session.user.id)) return res.status(404).json({ error: 'Reservation not found.' });
  if (r.status === 'cancelled') return res.status(400).json({ error: 'Already cancelled.' });
  if (!isAdmin && !startsInFuture(r.reservation_date, r.start_hour)) {
    return res.status(400).json({ error: 'You can only cancel slots that have not started.' });
  }
  await pool.execute("UPDATE reservations SET status = 'cancelled' WHERE id = ?", [r.id]);
  res.json({ ok: true });
}));

// ---------- Admin ----------
app.get('/api/admin/reservations', requireAuth, requireAdmin, wrap(async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT r.id, r.reservation_date, r.start_hour, r.price, r.status,
            c.name AS court_name, u.name AS user_name, u.phone
       FROM reservations r JOIN courts c ON c.id = r.court_id JOIN users u ON u.id = r.user_id
      ORDER BY r.reservation_date DESC, r.start_hour DESC LIMIT 200`);
  res.json({ reservations: rows });
}));

app.get('/api/admin/courts', requireAuth, requireAdmin, wrap(async (req, res) => {
  const [rows] = await pool.execute('SELECT * FROM courts ORDER BY id');
  res.json({ courts: rows });
}));

app.post('/api/admin/courts', requireAuth, requireAdmin, wrap(async (req, res) => {
  const b = req.body;
  const name = String(b.name || '').trim(), location = String(b.location || '').trim();
  const description = String(b.description || '').trim().slice(0, 255);
  const price = Number(b.price_per_hour), open = Number(b.open_hour), close = Number(b.close_hour);
  if (!name || name.length > 80 || !location || location.length > 160) return res.status(400).json({ error: 'Name and location are required.' });
  if (!(price > 0 && price < 100000)) return res.status(400).json({ error: 'Enter a valid hourly price.' });
  if (!Number.isInteger(open) || !Number.isInteger(close) || open < 0 || close > 24 || open >= close) {
    return res.status(400).json({ error: 'Opening hour must be before closing hour (0-24).' });
  }
  await pool.execute(
    'INSERT INTO courts (name,location,description,price_per_hour,open_hour,close_hour) VALUES (?,?,?,?,?,?)',
    [name, location, description, price, open, close]);
  res.status(201).json({ ok: true });
}));

app.patch('/api/admin/courts/:id', requireAuth, requireAdmin, wrap(async (req, res) => {
  await pool.execute('UPDATE courts SET is_active = ? WHERE id = ?', [req.body.is_active ? 1 : 0, Number(req.params.id)]);
  res.json({ ok: true });
}));

// ---------- Static files + errors ----------
app.use(express.static(path.join(__dirname, 'public')));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  res.status(500).json({ error: 'Server error. Please try again.' });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`BALLHOG running at http://localhost:${port}`));
