require('dotenv').config();
const express  = require('express');
const path     = require('path');
const session  = require('express-session');
const helmet   = require('helmet');
const rateLimit = require('express-rate-limit');
const { pool } = require('./config/database');
const { attachUser, attachNotifCount } = require('./middleware/auth');
const errors   = require('./middleware/errors');
const sc       = require('./controllers/settingsController');

const app = express();
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.urlencoded({ extended: false, limit: '5mb' }));
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, '../public'), { maxAge: '1d' }));
app.use(rateLimit({ windowMs: 15*60*1000, limit: 300, standardHeaders: true, legacyHeaders: false }));
app.use(session({
  name: 'sim_pkl.sid',
  secret: process.env.SESSION_SECRET || 'development-only-change-this-secret',
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 8*60*60*1000 }
}));

// Defaults
app.locals.appName    = process.env.APP_NAME || 'SIM-PKL SMKN 1 KRAS';
app.locals.appShort   = 'SIM-PKL';
app.locals.schoolName = 'SMK Negeri 1 Kras';
app.locals.appColor   = '#0ea5e9';
app.locals.footerText = 'Sistem Informasi Manajemen Praktik Kerja Lapangan';
app.locals.logoPath   = '';
app.locals.faviconPath= '';
app.locals.waNumber   = '';
app.locals.schoolAddr = 'Kras, Kabupaten Kediri';
app.locals.schoolPhone= '';
app.locals.schoolEmail= '';
app.locals.formatDate = d => d ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'Asia/Jakarta' }).format(new Date(d)) : '—';

// Middleware: inject settings dari DB ke app.locals setiap request (cached)
app.use(sc.settingsMiddleware(app));

// Middleware: inject navMenus ke res.locals
const nc = require('./controllers/navController');
app.use(nc.navMiddleware);

app.use(attachUser);
app.use(attachNotifCount);
app.use(require('./routes/sso'));
app.use(require('./routes'));
app.use((req, res) => res.status(404).render('error', { title: 'Halaman tidak ditemukan', message: 'Halaman yang Anda cari tidak tersedia.' }));
app.use(errors);

// Load settings dari DB (async, tidak block startup)
sc.loadToLocals(app);

module.exports = app;
