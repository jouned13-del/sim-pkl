require('dotenv').config();
const db = require('../config/database');

exports.dataSiswa = async (req, res, next) => {
  try {
    const page   = Math.max(1, parseInt(req.query.page) || 1);
    const limit  = 36;
    const offset = (page - 1) * limit;
    const search = req.query.q || '';
    const params = search ? [`%${search}%`,`%${search}%`,`%${search}%`,`%${search}%`] : [];
    const where  = search ? 'WHERE (s.full_name LIKE ? OR s.nisn LIKE ? OR d.name LIKE ? OR c.name LIKE ?)' : '';

    const [countRow] = await db.query(`
      SELECT COUNT(*) total FROM students s
      LEFT JOIN classes c ON c.id=s.class_id
      LEFT JOIN departments d ON d.id=c.department_id ${where}
    `, params);

    const total      = Number(countRow.total);
    const totalPages = Math.ceil(total / limit);

    const students = await db.query(`
      SELECT s.full_name, s.nisn, d.name dept, c.name class_name,
             a.status pkl_status, COALESCE(co.name, a.proposed_company_name, '—') company
      FROM students s
      LEFT JOIN classes c ON c.id = s.class_id
      LEFT JOIN departments d ON d.id = c.department_id
      LEFT JOIN pkl_applications a ON a.student_user_id = s.user_id
      LEFT JOIN companies co ON co.id = a.company_id
      ${where}
      ORDER BY c.grade, c.name, s.full_name
      LIMIT ? OFFSET ?
    `, [...params, limit, offset]);

    res.render('public/data-siswa', { title: 'Data Siswa PKL', students, total, page, totalPages, limit, search });
  } catch(e) { next(e); }
};

exports.dataDudi = async (req, res, next) => {
  try {
    const companies = await db.query(`
      SELECT c.id, c.name, c.address, c.phone, c.business_field, c.quota,
             COUNT(sp.id) active_students
      FROM companies c
      LEFT JOIN student_placements sp ON sp.company_id = c.id AND sp.status='aktif'
      WHERE c.is_active = 1
      GROUP BY c.id ORDER BY c.name
    `);
    res.render('public/data-dudi', { title: 'Data DU/DI', companies });
  } catch(e) { next(e); }
};

exports.historis = async (req, res, next) => {
  try {
    const history = await db.query(`
      SELECT sp.start_date, sp.end_date, sp.status,
             COALESCE(s.full_name, u.username) full_name, s.nisn,
             c.name company_name, d.name dept
      FROM student_placements sp
      JOIN users u ON u.id = sp.student_user_id
      LEFT JOIN students s ON s.user_id = sp.student_user_id
      JOIN companies c ON c.id = sp.company_id
      LEFT JOIN classes cl ON cl.id = s.class_id
      LEFT JOIN departments d ON d.id = cl.department_id
      ORDER BY sp.id DESC LIMIT 300
    `);
    res.render('public/historis', { title: 'Historis PKL', history });
  } catch(e) { next(e); }
};

exports.downloads = async (req, res, next) => {
  try {
    const files = await db.query('SELECT * FROM downloads WHERE is_active=1 ORDER BY sort_order,created_at DESC');
    res.render('public/downloads', { title: 'Unduh File', files });
  } catch(e) { next(e); }
};

exports.guides = async (req, res, next) => {
  try {
    const guides = await db.query('SELECT * FROM guides WHERE is_active=1 ORDER BY sort_order,created_at DESC');
    res.render('public/guides', { title: 'Panduan', guides });
  } catch(e) { next(e); }
};

exports.info = async (req, res, next) => {
  try {
    const [page] = await db.query('SELECT * FROM info_pages WHERE is_active=1 LIMIT 1');
    res.render('public/info', { title: 'Info', page: page||null });
  } catch(e) { next(e); }
};

exports.certPublic = async (req, res, next) => {
  try {
    const certs = await db.query(`
      SELECT cert.certificate_number, cert.verification_code, cert.issued_at,
             COALESCE(s.full_name, u.username) student_name, c.name company_name,
             sp.start_date, sp.end_date
      FROM certificates cert
      JOIN student_placements sp ON sp.id = cert.placement_id
      JOIN users u ON u.id = sp.student_user_id
      LEFT JOIN students s ON s.user_id = sp.student_user_id
      JOIN companies c ON c.id = sp.company_id
      ORDER BY cert.issued_at DESC LIMIT 100
    `);
    res.render('public/certificates', { title: 'Sertifikat', certs });
  } catch(e) { next(e); }
};
