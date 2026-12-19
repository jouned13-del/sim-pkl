const r = require('express').Router();
const r = require('express').Router();
const auth = require('../middleware/auth');
const ac   = require('../controllers/authController');
const dc   = require('../controllers/dashboardController');
const app  = require('../controllers/applicationController');
const mc   = require('../controllers/masterController');
const uc   = require('../controllers/userController');
const jc   = require('../controllers/journalController');
const mon  = require('../controllers/monitoringController');
const cert = require('../controllers/certificateController');

// Public
r.get('/', async (req, res, next) => {
  try {
    const db = require('../config/database');
    const [students]  = await db.query('SELECT COUNT(*) total FROM students');
    const [companies] = await db.query('SELECT COUNT(*) total FROM companies WHERE is_active=1');
    const [apps]      = await db.query('SELECT COUNT(*) total FROM pkl_applications');
    const [approved]  = await db.query("SELECT COUNT(*) total FROM pkl_applications WHERE status='disetujui'");
    const [certs]     = await db.query('SELECT COUNT(*) total FROM certificates');
    const [depts]     = await db.query('SELECT COUNT(*) total FROM departments WHERE is_active=1');
    const statusData  = await db.query("SELECT status, COUNT(*) cnt FROM pkl_applications GROUP BY status");
    const deptData    = await db.query(`
      SELECT d.name dept, COUNT(s.user_id) cnt
      FROM departments d
      LEFT JOIN classes c ON c.department_id=d.id
      LEFT JOIN students s ON s.class_id=c.id
      WHERE d.is_active=1 GROUP BY d.id,d.name ORDER BY cnt DESC LIMIT 6
    `);
    res.render('landing', {
      title: 'Beranda',
      pubStats: {
        students: Number(students.total),
        companies: Number(companies.total),
        apps: Number(apps.total),
        approved: Number(approved.total),
        certs: Number(certs.total),
        depts: Number(depts.total),
      },
      statusData,
      deptData,
    });
  } catch (e) {
    res.render('landing', { title: 'Beranda', pubStats: null, statusData: [], deptData: [] });
  }
});
r.get('/login', ac.form);
r.post('/login', ac.login);
r.post('/logout', auth.requireAuth, ac.logout);

// Dashboard
r.get('/dashboard', auth.requireAuth, dc.index);

// Applications
r.get('/applications',          auth.requireAuth, app.list);
r.get('/applications/new',      auth.requireAuth, app.createForm);
r.post('/applications',         auth.requireAuth, app.create);
r.post('/applications/:id/status', auth.requireAuth,
  auth.requireRole('super_admin','admin_pkl','kepala_sekolah','wakasek','kaprodi'), app.updateStatus);

// Master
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

// Certificates
r.get('/certificates',          auth.requireAuth, cert.list);
r.post('/certificates/issue',   auth.requireAuth,
  auth.requireRole('super_admin','admin_pkl'), cert.issue);

r.get('/health', async (q,s) => s.json({status:'ok',app:'SIM-PKL',time:new Date().toISOString()}));
module.exports = r;
