require('dotenv').config();
const db   = require('../config/database');
const path = require('path');
const fs   = require('fs');
const multer = require('multer');

// multer storage — simpan ke public/uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '../../public/uploads');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const name = file.fieldname + '-' + Date.now() + ext;
    cb(null, name);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 }, // 2MB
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

exports.upload = upload;

exports.show = async (req, res, next) => {
  try {
    const s = await getSettings();
    res.render('settings/index', { title: 'Pengaturan Aplikasi', s, query: req.query });
  } catch (e) { next(e); }
};

exports.saveGeneral = async (req, res, next) => {
  try {
    const fields = ['app_name','app_short','school_name','school_address',
                    'school_phone','school_email','school_website',
                    'app_color','whatsapp_number','footer_text'];
    for (const f of fields) {
      if (req.body[f] !== undefined) await setSetting(f, req.body[f]);
    }

    // Update app.locals langsung agar efek langsung tanpa restart
    const app = req.app;
    app.locals.appName    = req.body.app_name        !== undefined ? req.body.app_name    : app.locals.appName;
    app.locals.appShort   = req.body.app_short       !== undefined ? req.body.app_short   : app.locals.appShort;
    app.locals.schoolName = req.body.school_name     !== undefined ? req.body.school_name : app.locals.schoolName;
    app.locals.appColor   = req.body.app_color       !== undefined ? req.body.app_color   : app.locals.appColor;
    app.locals.footerText = req.body.footer_text     !== undefined ? req.body.footer_text : app.locals.footerText;
    app.locals.waNumber   = req.body.whatsapp_number || '';
    app.locals.schoolAddr = req.body.school_address  !== undefined ? req.body.school_address : app.locals.schoolAddr;
    app.locals.schoolPhone= req.body.school_phone    !== undefined ? req.body.school_phone   : app.locals.schoolPhone;
    app.locals.schoolEmail= req.body.school_email    !== undefined ? req.body.school_email   : app.locals.schoolEmail;

    // Reload ulang dari DB untuk memastikan konsisten
    await exports.loadToLocals(req.app);

    res.redirect('/settings?ok=general');
  } catch (e) { next(e); }
};

// Reload semua settings dari DB ke app.locals
exports.reload = async (req, res, next) => {
  try {
    await exports.loadToLocals(req.app);
    res.redirect('/settings?ok=general');
  } catch (e) { next(e); }
};
};

exports.saveLogo = async (req, res, next) => {
  try {
    if (req.files?.logo?.[0]) {
      const filename = req.files.logo[0].filename;
      // hapus logo lama
      const [old] = await db.query("SELECT setting_value FROM system_settings WHERE setting_key='logo_path'");
      if (old?.setting_value) {
        const oldPath = path.join(__dirname, '../../public', old.setting_value);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      }
      await setSetting('logo_path', '/uploads/' + filename);
      req.app.locals.logoPath = '/uploads/' + filename;
    }
    if (req.files?.favicon?.[0]) {
      const filename = req.files.favicon[0].filename;
      await setSetting('logo_favicon', '/uploads/' + filename);
      req.app.locals.faviconPath = '/uploads/' + filename;
    }
    res.redirect('/settings?ok=logo');
  } catch (e) { next(e); }
};

exports.deleteLogo = async (req, res, next) => {
  try {
    const key = req.params.type === 'favicon' ? 'logo_favicon' : 'logo_path';
    const [row] = await db.query('SELECT setting_value FROM system_settings WHERE setting_key=?', [key]);
    if (row?.setting_value) {
      const p = path.join(__dirname, '../../public', row.setting_value);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    await setSetting(key, '');
    if (key === 'logo_path') req.app.locals.logoPath = '';
    else req.app.locals.faviconPath = '';
    res.redirect('/settings?ok=deleted');
  } catch (e) { next(e); }
};

// Muat settings ke app.locals saat startup
exports.loadToLocals = async (app) => {
  try {
    const s = await getSettings();
    app.locals.appName    = s.app_name    || 'SIM-PKL SMKN 1 KRAS';
    app.locals.appShort   = s.app_short   || 'SIM-PKL';
    app.locals.schoolName = s.school_name || 'SMK Negeri 1 Kras';
    app.locals.appColor   = s.app_color   || '#0ea5e9';
    app.locals.footerText = s.footer_text || 'Sistem Informasi Manajemen PKL';
    app.locals.logoPath   = s.logo_path   || '';
    app.locals.faviconPath= s.logo_favicon|| '';
    app.locals.waNumber   = s.whatsapp_number || '';
    app.locals.schoolAddr = s.school_address || '';
    app.locals.schoolPhone= s.school_phone || '';
    app.locals.schoolEmail= s.school_email || '';
  } catch (e) {
    console.error('loadToLocals:', e.message);
  }
};
