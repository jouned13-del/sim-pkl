const r = require('express').Router();
const auth = require('../middleware/auth');
const db   = require('../config/database');
const ac   = require('../controllers/authController');
const dc   = require('../controllers/dashboardController');
const app  = require('../controllers/applicationController');
const mc   = require('../controllers/masterController');
const uc   = require('../controllers/userController');
const jc   = require('../controllers/journalController');
const mon  = require('../controllers/monitoringController');
const cert = require('../controllers/certificateController');

// Public
const DEFAULT_STEPS = [
  { title: 'Buat Akun & Lengkapi Profil',  desc: 'Daftar dengan NIS/NISN dan lengkapi data diri serta program keahlian.' },
  { title: 'Ajukan Tempat PKL',             desc: 'Pilih perusahaan mitra atau usulkan tempat baru lengkap dengan alasan.' },
  { title: 'Verifikasi Bertahap',           desc: 'Kaprodi → Wakasek → Kepala Sekolah. Status terlacak realtime.' },
  { title: 'Pelaksanaan & Jurnal',          desc: 'Catat jurnal setiap hari. Pembimbing memvalidasi, guru memonitor dari dashboard.' },
  { title: 'Penilaian & Sertifikat',        desc: 'Nilai dihitung otomatis. Sertifikat digital langsung dapat diunduh.' },
];

r.get('/', async (req, res, next) => {
  try {
    const db = require('../config/database');
    const [students]       = await db.query('SELECT COUNT(*) total FROM students WHERE is_pkl_eligible=1');
    const [activePkl]      = await db.query("SELECT COUNT(*) total FROM student_placements WHERE status='aktif'");
    const [companies]      = await db.query('SELECT COUNT(*) total FROM companies WHERE is_active=1');
    const [apps]           = await db.query('SELECT COUNT(*) total FROM pkl_applications');
    const [approved]       = await db.query("SELECT COUNT(*) total FROM pkl_applications WHERE status='disetujui'");
    const [certs]          = await db.query('SELECT COUNT(*) total FROM certificates');
    const [depts]          = await db.query('SELECT COUNT(*) total FROM departments WHERE is_active=1');

    // Cast BigInt ke Number (MariaDB COUNT() returns BigInt)
    const toNum = v => Number(BigInt.asIntN(64, typeof v === 'bigint' ? v : BigInt(v||0)));
    const statusData  = await db.query("SELECT status, COUNT(*) cnt FROM pkl_applications GROUP BY status");
    const deptData    = await db.query(`
      SELECT d.name dept, COUNT(s.user_id) cnt
      FROM departments d
      LEFT JOIN classes c ON c.department_id=d.id
      LEFT JOIN students s ON s.class_id=c.id AND s.is_pkl_eligible=1
      WHERE d.is_active=1 GROUP BY d.id,d.name ORDER BY cnt DESC LIMIT 6
    `);

    // Landing CMS dari system_settings
    const settingsRows = await db.query('SELECT setting_key, setting_value FROM system_settings WHERE setting_key LIKE ?', ['landing_%']);
    const ls = {};
    settingsRows.forEach(r => { ls[r.setting_key] = r.setting_value || ''; });

    let landingSteps = DEFAULT_STEPS;
    if (ls.landing_steps) { try { landingSteps = JSON.parse(ls.landing_steps); } catch(e) {} }

    const landingAlur = {
      label:    ls.landing_alur_label    || 'Alur Proses',
      title:    ls.landing_alur_title    || 'Bagaimana cara kerjanya?',
      subtitle: ls.landing_alur_subtitle || 'Proses PKL yang sebelumnya manual kini selesai dalam hitungan klik — transparan dari awal hingga akhir.',
    };
    const landingCta = {
      title:    ls.landing_cta_title    || 'Siap memulai PKL digitalmu?',
      subtitle: ls.landing_cta_subtitle || 'Belum punya akun? Hubungi admin atau Tata Usaha SMKN 1 Kras untuk mendapatkan akses.',
      btnText:  ls.landing_cta_btn      || 'Login Sekarang',
    };

    res.render('landing', {
      title: 'Beranda',
      pubStats: {
        students: toNum(students.total),
        activePkl: toNum(activePkl.total),
        companies: toNum(companies.total),
        apps: toNum(apps.total),
        approved: toNum(approved.total),
        certs: toNum(certs.total),
        depts: toNum(depts.total),
      },
      statusData,
      deptData,
      landingSteps,
      landingAlur,
      landingCta,
    });
  } catch (e) {
    res.render('landing', { title: 'Beranda', pubStats: null, statusData: [], deptData: [], landingSteps: DEFAULT_STEPS, landingAlur: {}, landingCta: {} });
  }
});

// SSO Callback dari SDMS — user klik "Login ke SIM-PKL" dari portal SDMS
r.get('/sso/callback', async (req, res, next) => {
  try {
    const { token } = req.query;
    if (!token) return res.redirect('/login?err=sso_no_token');

    // Decode JWT payload (tanpa verifikasi — SDMS sudah verifikasi di sisinya)
    // Format token SDMS: header.payload.signature (base64url)
    let payload;
    try {
      const parts = token.split('.');
      if (parts.length < 2) throw new Error('invalid');
      const decoded = Buffer.from(parts[1].replace(/-/g,'+').replace(/_/g,'/'), 'base64').toString('utf8');
      payload = JSON.parse(decoded);
    } catch {
      return res.redirect('/login?err=sso_invalid');
    }

    // Cek expired
    if (payload.exp && Date.now() / 1000 > payload.exp) {
      return res.redirect('/login?err=sso_expired');
    }

    // Ambil identifier — SDMS kirim username/nisn/nis
    const identity = payload.username || payload.nisn || payload.nis || payload.sub;
    if (!identity) return res.redirect('/login?err=sso_no_identity');

    const dbConn = require('../config/database');

    // Cari user di DB SIM-PKL
    const rows = await dbConn.query(
      `SELECT u.id, u.username, u.is_active, r.name role
       FROM users u
       LEFT JOIN user_roles ur ON ur.user_id=u.id
       LEFT JOIN roles r ON r.id=ur.role_id
       WHERE u.username=? OR u.nisn=? OR u.email=?
       LIMIT 1`,
      [identity, identity, identity]
    );

    const u = rows[0];
    if (!u || !u.is_active) {
      return res.redirect('/login?err=sso_not_found');
    }

    // Set session langsung tanpa password
    req.session.regenerate(async err => {
      if (err) return next(err);
      req.session.user = {
        id:       Number(u.id),
        username: u.username,
        role:     u.role || 'siswa',
        fullName: u.full_name || u.username,
      };
      // Ambil fullName jika siswa
      try {
        const [st] = await dbConn.query('SELECT full_name FROM students WHERE user_id=?', [Number(u.id)]);
        if (st) req.session.user.fullName = st.full_name;
      } catch (_) {}

      res.redirect('/dashboard');
    });
  } catch (e) { next(e); }
});

r.get('/login', ac.form);
r.post('/login', ac.login);
r.post('/logout', auth.requireAuth, ac.logout);

// Dashboard
r.get('/dashboard', auth.requireAuth, dc.index);

// Applications
r.get('/applications',                  auth.requireAuth, app.list);
r.get('/applications/new',              auth.requireAuth, app.createForm);
r.post('/applications',                 auth.requireAuth, app.create);
r.get('/applications/:id',              auth.requireAuth, app.show);
r.get('/applications/:id/edit',         auth.requireAuth, auth.requireRole('siswa'), app.editForm);
r.post('/applications/:id/edit',        auth.requireAuth, auth.requireRole('siswa'), app.editSave);
r.post('/applications/:id/status',      auth.requireAuth,
  auth.requireRole('super_admin','admin_pkl','kepala_sekolah','wakasek','kaprodi'), app.updateStatus);
r.post('/applications/:id/delete',      auth.requireAuth, app.destroy);

// Master - Companies
r.get('/master/companies',              auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), mc.companies);
r.post('/master/companies',             auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), mc.createCompany);
r.post('/master/companies/:id/update',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), mc.updateCompany);
r.post('/master/companies/:id/toggle',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), mc.toggleCompany);
r.post('/master/companies/:id/delete',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), mc.deleteCompany);

// Master - Departments
r.get('/master/departments',                auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), mc.departments);
r.post('/master/departments',               auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), mc.createDepartment);
r.post('/master/departments/:id/toggle',    auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), mc.toggleDepartment);
r.post('/master/departments/:id/update',    auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), mc.updateDepartment);
r.post('/master/departments/:id/delete',    auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), mc.deleteDepartment);

// Users
r.get('/users',                     auth.requireAuth, auth.requireRole('super_admin'), uc.list);
r.post('/users',                    auth.requireAuth, auth.requireRole('super_admin'), uc.create);
r.post('/users/:id/toggle',         auth.requireAuth, auth.requireRole('super_admin'), uc.toggle);
r.post('/users/:id/reset-password', auth.requireAuth, auth.requireRole('super_admin'), uc.resetPassword);
r.post('/users/:id/change-role',    auth.requireAuth, auth.requireRole('super_admin'), uc.changeRole);
r.post('/users/:id/delete',         auth.requireAuth, auth.requireRole('super_admin'), uc.destroy);

// Journal
r.get('/journal',               auth.requireAuth, jc.list);
r.get('/journal/new',           auth.requireAuth, auth.requireRole('siswa'), jc.createForm);
r.post('/journal',              auth.requireAuth, auth.requireRole('siswa'), jc.create);
r.post('/journal/:id/validate', auth.requireAuth,
  auth.requireRole('super_admin','admin_pkl','guru_pembimbing'), jc.validate);
r.post('/journal/:id/note',     auth.requireAuth,
  auth.requireRole('super_admin','admin_pkl','guru_pembimbing'), jc.addNote);

// Monitoring
r.get('/monitoring',      auth.requireAuth, mon.list);
r.get('/monitoring/new',  auth.requireAuth,
  auth.requireRole('super_admin','admin_pkl','guru_pembimbing'), mon.createForm);
r.post('/monitoring',     auth.requireAuth,
  auth.requireRole('super_admin','admin_pkl','guru_pembimbing'), mon.create);

// Assign guru pembimbing ke placement
r.post('/monitoring/assign-teacher', auth.requireAuth,
  auth.requireRole('super_admin','admin_pkl'), async (req, res, next) => {
    try {
      const { placement_id, teacher_user_id } = req.body;
      await require('../config/database').query(
        'UPDATE student_placements SET teacher_user_id=? WHERE id=?',
        [teacher_user_id ? Number(teacher_user_id) : null, Number(placement_id)]
      );
      res.redirect('/monitoring?ok=assigned');
    } catch(e) { next(e); }
  });

// Assessment (Penilaian PKL)
const asc = require('../controllers/assessmentController');
r.get('/assessment',          auth.requireAuth, asc.list);
r.get('/assessment/new',      auth.requireAuth,
  auth.requireRole('super_admin','admin_pkl','guru_pembimbing'), asc.createForm);
r.post('/assessment',         auth.requireAuth,
  auth.requireRole('super_admin','admin_pkl','guru_pembimbing'), asc.create);
r.post('/assessment/final',   auth.requireAuth,
  auth.requireRole('super_admin','admin_pkl','guru_pembimbing'), asc.calcFinal);

// Laporan PKL
const lc = require('../controllers/laporanController');
r.get('/laporan',               auth.requireAuth, lc.list);
r.get('/laporan/new',           auth.requireAuth, auth.requireRole('siswa'), lc.createForm);
r.post('/laporan',              auth.requireAuth, auth.requireRole('siswa'), lc.create);
r.get('/laporan/:id',           auth.requireAuth, lc.show);
r.post('/laporan/:id/revision', auth.requireAuth, auth.requireRole('siswa'), lc.addRevision);
r.post('/laporan/:id/comment',  auth.requireAuth, lc.addComment);
r.post('/laporan/:id/approve',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl','guru_pembimbing'), lc.approve);

// SSO Absensi — redirect dengan token langsung ke frontend presensiku
r.get('/absensi-sso', auth.requireAuth, async (req, res, next) => {
  try {
    const user   = req.session.user;
    const crypto = require('crypto');
    const secret = process.env.ABSENSI_SSO_SECRET || 'pkl_absensi_sso_secret_2026';

    // Ambil NISN jika siswa, pakai username jika guru/admin
    let absensiUsername = user.username;
    if (user.role === 'siswa') {
      try {
        const [s] = await db.query('SELECT nisn FROM students WHERE user_id=?', [user.id]);
        if (s && s.nisn) absensiUsername = s.nisn;
      } catch (_) {}
    }

    const payload = { id: user.id, username: absensiUsername, role: user.role, ts: Date.now() };
    const token   = Buffer.from(JSON.stringify(payload)).toString('base64');
    const sig     = crypto.createHmac('sha256', secret).update(token).digest('hex');
    const absensiUrl = process.env.ABSENSI_URL || 'https://absen.smkn1kras.sch.id';

    // Redirect langsung ke halaman SSO frontend, bukan ke API backend
    // Frontend /sso akan hit API /api/sso/validate untuk dapat JWT
    res.redirect(`${absensiUrl}/sso?token=${token}&sig=${sig}&from=sim-pkl`);
  } catch (e) { next(e); }
});

// Certificates
r.get('/certificates',          auth.requireAuth, cert.list);
r.post('/certificates/issue',   auth.requireAuth,
  auth.requireRole('super_admin','admin_pkl'), cert.issue);

// Students
const stc = require('../controllers/studentController');
r.get('/students',              auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), stc.list);
r.post('/students',             auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), stc.create);
r.post('/students/:id/update',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), stc.update);
r.post('/students/:id/delete',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), stc.destroy);
r.post('/students/bulk-delete', auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), stc.bulkDestroy);
r.post('/students/delete-all',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), stc.destroyAll);
r.get('/students/export',       auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), stc.exportExcel);
r.get('/students/template',     auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), stc.downloadTemplate);
r.post('/students/import',      auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), stc.upload.single('file'), stc.importExcel);
r.post('/students/sync-presensiku', auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), stc.upload.single('file'), stc.syncPresensiku);
r.post('/students/:id/toggle-pkl', auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), stc.togglePkl);
r.post('/students/bulk-set-pkl',   auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), stc.bulkSetPkl);
r.post('/students/bulk-pkl-selected', auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), stc.bulkPklSelected);

// Teachers
const tc = require('../controllers/teacherController');
r.get('/teachers',              auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), tc.list);
r.post('/teachers',             auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), tc.create);
r.post('/teachers/:id/update',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), tc.update);
r.post('/teachers/:id/delete',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), tc.destroy);
r.post('/teachers/bulk-delete', auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), tc.bulkDestroy);
r.post('/teachers/delete-all',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), tc.destroyAll);
r.get('/teachers/export',       auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), tc.exportExcel);
r.get('/teachers/template',     auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), tc.downloadTemplate);
r.post('/teachers/import',      auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), tc.upload.single('file'), tc.importExcel);
r.post('/teachers/sync-sdms',   auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), tc.upload.single('file'), tc.syncSDMS);
r.post('/teachers/:id/toggle-pkl', auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), tc.togglePkl);

// Bulk set PKL supervisor untuk guru terpilih
r.post('/teachers/bulk-pkl', auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), async (req, res, next) => {
  try {
    const { ids, action } = req.body;
    if (!ids) return res.redirect('/teachers?err=nosel');
    const idList = ids.split(',').map(Number).filter(n => n > 0);
    if (!idList.length) return res.redirect('/teachers?err=nosel');
    const val = action === 'disable' ? 0 : 1;
    const db = require('../config/database');
    await db.query(
      `UPDATE teachers SET is_pkl_supervisor=? WHERE user_id IN (${idList.map(()=>'?').join(',')})`,
      [val, ...idList]
    );
    res.redirect(`/teachers?ok=pkl_set&count=${idList.length}&val=${val}`);
  } catch(e) { next(e); }
});

// Sync SDMS
const syc = require('../controllers/syncController');
r.get('/sync',                   auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), syc.showPage);
r.post('/sync/pull-api',         auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), syc.pullAPI);
r.post('/sync/pull-db',          auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), syc.pullDB);
r.post('/sync/register-webhook', auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), syc.registerWebhook);
r.post('/sync/clear-logs',       auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), async (req,res)=>{
  await require('../config/database').query('DELETE FROM sync_logs');
  res.redirect('/sync');
});
// Webhook receiver — PUBLIC (dipanggil SDMS, bukan user)
// Path HARUS sama dengan LMS/Jurnal/Piket agar SDMS bisa kirim
r.post('/api/webhooks/sdms', syc.receiveWebhook);
r.post('/webhook/sdms',      syc.receiveWebhook); // alias lama

// Nav menus
const nc = require('../controllers/navController');
r.get('/admin/nav',              auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), nc.list);
r.post('/admin/nav',             auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), nc.create);
r.post('/admin/nav/:id/update',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), nc.update);
r.post('/admin/nav/:id/toggle',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), nc.toggle);
r.post('/admin/nav/:id/delete',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), nc.destroy);
r.post('/admin/nav/reorder',     auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), nc.reorder);

r.get('/health', async (q,s) => s.json({status:'ok',app:'SIM-PKL',time:new Date().toISOString()}));

// Notifications
r.get('/notifications', auth.requireAuth, async (req, res, next) => {
  try {
    const db = require('../config/database');
    const notifs = await db.query(
      'SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100',
      [req.session.user.id]
    );
    // mark all as read
    await db.query('UPDATE notifications SET is_read=1 WHERE user_id=? AND is_read=0', [req.session.user.id]);
    res.render('notifications/index', { title: 'Notifikasi', notifs });
  } catch (e) { next(e); }
});

// Settings
const sc = require('../controllers/settingsController');
r.get('/settings',                       auth.requireAuth, auth.requireRole('super_admin'), sc.show);
r.post('/settings/general',              auth.requireAuth, auth.requireRole('super_admin'), sc.saveGeneral);
r.post('/settings/reload',               auth.requireAuth, auth.requireRole('super_admin'), sc.reload);
r.post('/settings/logo',                 auth.requireAuth, auth.requireRole('super_admin'),
  sc.upload.fields([{name:'logo',maxCount:1},{name:'favicon',maxCount:1}]), sc.saveLogo);
r.post('/settings/logo/:type/delete',    auth.requireAuth, auth.requireRole('super_admin'), sc.deleteLogo);
r.get('/settings/landing',               auth.requireAuth, auth.requireRole('super_admin'), sc.landingShow);
r.post('/settings/landing',              auth.requireAuth, auth.requireRole('super_admin'), sc.landingSave);

// Public pages
const pub = require('../controllers/publicController');
r.get('/data/siswa',          pub.dataSiswa);
r.get('/data/dudi',           pub.dataDudi);
r.get('/data/historis',       pub.historis);
r.get('/downloads',           pub.downloads);
r.get('/guides',              pub.guides);
r.get('/info',                pub.info);
r.get('/certificates-public', pub.certPublic);

// Admin content management
const cc = require('../controllers/contentController');
r.get('/admin/downloads',              auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), cc.downloadsList);
r.post('/admin/downloads',             auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), cc.downloadsCreate);
r.post('/admin/downloads/:id/update',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), cc.downloadsUpdate);
r.post('/admin/downloads/:id/toggle',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), cc.downloadsToggle);
r.post('/admin/downloads/:id/delete',  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), cc.downloadsDelete);
r.get('/admin/guides',                 auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), cc.guidesList);
r.post('/admin/guides',                auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), cc.guidesCreate);
r.post('/admin/guides/:id/update',     auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), cc.guidesUpdate);
r.post('/admin/guides/:id/toggle',     auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), cc.guidesToggle);
r.post('/admin/guides/:id/delete',     auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), cc.guidesDelete);
r.get('/admin/info',                   auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), cc.infoEdit);
r.post('/admin/info',                  auth.requireAuth, auth.requireRole('super_admin','admin_pkl'), cc.infoSave);

module.exports = r;
