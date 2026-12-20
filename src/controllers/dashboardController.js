require('dotenv').config();
require('dotenv').config();
const db = require('../config/database');

exports.index = async (req, res, next) => {
  try {
    const userId = req.session.user?.id;
    const role   = req.session.user?.role;

    // Ambil nama lengkap dari students/teachers
    let fullName = null;
    if (role === 'siswa') {
      const [s] = await db.query('SELECT full_name FROM students WHERE user_id=?', [userId]);
      if (s) fullName = s.full_name;
    } else if (role === 'guru_pembimbing') {
      const [t] = await db.query('SELECT full_name FROM teachers WHERE user_id=?', [userId]);
      if (t) fullName = t.full_name;
    }

    const [students]  = await db.query('SELECT COUNT(*) total FROM students');
    const [companies] = await db.query('SELECT COUNT(*) total FROM companies');
    const [apps]      = await db.query('SELECT COUNT(*) total FROM pkl_applications');
    const [pending]   = await db.query("SELECT COUNT(*) total FROM pkl_applications WHERE status IN ('diajukan','menunggu_verifikasi')");
    const [approved]  = await db.query("SELECT COUNT(*) total FROM pkl_applications WHERE status='disetujui'");
    const [rejected]  = await db.query("SELECT COUNT(*) total FROM pkl_applications WHERE status='ditolak'");
    const [journals]  = await db.query('SELECT COUNT(*) total FROM daily_journals');
    const [certs]     = await db.query('SELECT COUNT(*) total FROM certificates');

    // Pengajuan per status (untuk chart)
    const statusData = await db.query(
      "SELECT status, COUNT(*) cnt FROM pkl_applications GROUP BY status"
    );

    // Per program keahlian
    const deptData = await db.query(`
      SELECT d.name dept, COUNT(s.user_id) cnt
      FROM departments d
      LEFT JOIN classes c ON c.department_id = d.id
      LEFT JOIN students s ON s.class_id = c.id
      WHERE d.is_active = 1
      GROUP BY d.id, d.name
      ORDER BY cnt DESC
      LIMIT 8
    `);

    // Pengajuan terbaru
    const recent = await db.query(`
      SELECT a.id, a.status, a.created_at,
             COALESCE(s.full_name, u.username) student_name,
             COALESCE(c.name, a.proposed_company_name) company_name
      FROM pkl_applications a
      JOIN users u ON u.id = a.student_user_id
      LEFT JOIN students s ON s.user_id = a.student_user_id
      LEFT JOIN companies c ON c.id = a.company_id
      ORDER BY a.created_at DESC LIMIT 6
    `);

    // Jurnal 7 hari terakhir per hari
    const journalTrend = await db.query(`
      SELECT DATE(journal_date) d, COUNT(*) cnt
      FROM daily_journals
      WHERE journal_date >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)
      GROUP BY DATE(journal_date)
      ORDER BY d
    `);

    res.render('dashboard/index', {
      title: 'Dashboard',
      stats: {
        students: Number(students.total),
        companies: Number(companies.total),
        apps: Number(apps.total),
        pending: Number(pending.total),
        approved: Number(approved.total),
        rejected: Number(rejected.total),
        journals: Number(journals.total),
        certs: Number(certs.total),
      },
      statusData,
      deptData,
      journalTrend,
      recent,
      // Ambil nama lengkap siswa jika ada
      studentFullName: fullName,
    });
  } catch (e) { next(e); }
};
