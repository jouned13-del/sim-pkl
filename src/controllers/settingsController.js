require('dotenv').config();
const db   = require('../config/database');
const path = require('path');
const fs   = require('fs');
const multer = require('multer');

// multer storage
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '../../public/uploads');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, file.fieldname + '-' + Date.now() + ext);
  }
});
exports.upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (/^image\/(png|jpeg|jpg|gif|webp|svg\+xml)$/.test(file.mimetype)) cb(null, true);
    else cb(new Error('Hanya file gambar yang diizinkan'));
  }
});

// helper: ambil semua settings sebagai objek
async function getSettings() {
  const rows = await db.query('SELECT setting_key, setting_value FROM system_settings');
  const s = {};
  rows.forEach(r => { s[r.setting_key] = r.setting_value || ''; });
  return s;
}

// helper: simpan satu setting
async function setSetting(key, value) {
  await db.query(
    'INSERT INTO system_settings(setting_key,setting_value) VALUES(?,?) ON DUPLICATE KEY UPDATE setting_value=?',
    [key, value, value]
  );
}

// Apply settings ke app.locals
function applyToLocals(app, s) {
  app.locals.appName    = s.app_name    || 'SIM-PKL SMKN 1 KRAS';
  app.locals.appShort   = s.app_short   || 'SIM-PKL';
  app.locals.schoolName = s.school_name || 'SMK Negeri 1 Kras';
  app.locals.appColor   = s.app_color   || '#0ea5e9';
  app.locals.footerText = s.footer_text || 'Sistem Informasi Manajemen PKL';
  app.locals.logoPath   = s.logo_path   || '';
  app.locals.faviconPath= s.logo_favicon || '';
  app.locals.waNumber   = s.whatsapp_number || '';
  app.locals.schoolAddr = s.school_address || '';
  app.locals.schoolPhone= s.school_phone || '';
  app.locals.schoolEmail= s.school_email || '';
}

// Cache settings agar tidak query DB setiap request
let _cache = null;
let _cacheTime = 0;
const CACHE_TTL = 0; // selalu fresh dari DB

async function getCachedSettings() {
  const now = Date.now();
  if (_cache && (now - _cacheTime) < CACHE_TTL) return _cache;
  _cache = await getSettings();
  _cacheTime = now;
  return _cache;
}

// Middleware: inject settings ke res.locals setiap request
exports.settingsMiddleware = (app) => async (req, res, next) => {
  try {
    const s = await getCachedSettings();
    applyToLocals(app, s);
  } catch (e) {
    // diam-diam, pakai defaults
  }
  next();
};

// Halaman settings
exports.show = async (req, res, next) => {
  try {
    const s = await getSettings();
    res.render('settings/index', { title: 'Pengaturan Aplikasi', s, query: req.query });
  } catch (e) { next(e); }
};

// Simpan pengaturan umum
exports.saveGeneral = async (req, res, next) => {
  try {
    const fields = ['app_name','app_short','school_name','school_address',
                    'school_phone','school_email','school_website',
                    'app_color','whatsapp_number','footer_text'];
    for (const f of fields) {
      if (req.body[f] !== undefined) await setSetting(f, req.body[f]);
    }
    // Invalidate cache agar perubahan langsung terlihat
    _cache = null;
    _cacheTime = 0;
    // Reload ke app.locals
    const s = await getSettings();
    applyToLocals(req.app, s);
    res.redirect('/settings?ok=general');
  } catch (e) { next(e); }
};

// Reload manual
exports.reload = async (req, res, next) => {
  try {
    _cache = null;
    _cacheTime = 0;
    const s = await getSettings();
    applyToLocals(req.app, s);
    res.redirect('/settings?ok=general');
  } catch (e) { next(e); }
};

// Simpan logo
exports.saveLogo = async (req, res, next) => {
  try {
    if (req.files?.logo?.[0]) {
      const filename = req.files.logo[0].filename;
      const [old] = await db.query("SELECT setting_value FROM system_settings WHERE setting_key='logo_path'");
      if (old?.setting_value) {
        const oldPath = path.join(__dirname, '../../public', old.setting_value);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      }
      await setSetting('logo_path', '/uploads/' + filename);
    }
    if (req.files?.favicon?.[0]) {
      const filename = req.files.favicon[0].filename;
      await setSetting('logo_favicon', '/uploads/' + filename);
    }
    _cache = null; _cacheTime = 0;
    const s = await getSettings();
    applyToLocals(req.app, s);
    res.redirect('/settings?ok=logo');
  } catch (e) { next(e); }
};

// Hapus logo
exports.deleteLogo = async (req, res, next) => {
  try {
    const key = req.params.type === 'favicon' ? 'logo_favicon' : 'logo_path';
    const [row] = await db.query('SELECT setting_value FROM system_settings WHERE setting_key=?', [key]);
    if (row?.setting_value) {
      const p = path.join(__dirname, '../../public', row.setting_value);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    await setSetting(key, '');
    _cache = null; _cacheTime = 0;
    const s = await getSettings();
    applyToLocals(req.app, s);
    res.redirect('/settings?ok=deleted');
  } catch (e) { next(e); }
};

// Load ke app.locals saat startup (dipanggil dari app.js)
exports.loadToLocals = async (app) => {
  try {
    const s = await getSettings();
    applyToLocals(app, s);
    console.log('[settings] loaded:', s.app_short || '(default)', '|', s.school_name || '(default)');
  } catch (e) {
    console.error('[settings] loadToLocals error:', e.message);
  }
};
