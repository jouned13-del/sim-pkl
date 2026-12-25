require('dotenv').config();
const db = require('../config/database');

exports.list = async (req, res, next) => {
  try {
    const { role, id: userId } = req.session.user;
    let reports = [];
    let placements = [];

    if (role === 'guru_pembimbing') {
      // Guru: tampilkan placement yang dia bimbing
      placements = await db.query(`
        SELECT sp.id, u.username student_name, c.name company_name, sp.start_date, sp.end_date, sp.status
        FROM student_placements sp
        JOIN users u ON u.id = sp.student_user_id
        JOIN companies c ON c.id = sp.company_id
        WHERE sp.teacher_user_id = ?
      `, [userId]);
      reports = await db.query(`
        SELECT mr.*, u.username student_name, c.name company_name, t.username teacher_name
        FROM monitoring_reports mr
        JOIN student_placements sp ON sp.id = mr.placement_id
        JOIN users u ON u.id = sp.student_user_id
        JOIN companies c ON c.id = sp.company_id
        JOIN users t ON t.id = mr.teacher_user_id
        WHERE mr.teacher_user_id = ?
        ORDER BY mr.visit_date DESC
      `, [userId]);
    } else if (role === 'siswa') {
      const [placement] = await db.query(`SELECT sp.id FROM student_placements sp WHERE sp.student_user_id=? LIMIT 1`, [userId]);
      if (placement) {
        reports = await db.query(`
          SELECT mr.*, t.username teacher_name
          FROM monitoring_reports mr
          JOIN users t ON t.id = mr.teacher_user_id
          WHERE mr.placement_id = ?
          ORDER BY mr.visit_date DESC
        `, [placement.id]);
      }
    } else {
      // Admin: semua
      placements = await db.query(`
        SELECT sp.id, sp.teacher_user_id, s.full_name student_name, c.name company_name,
               sp.start_date, sp.end_date, sp.status,
               t.full_name teacher_name
        FROM student_placements sp
        JOIN students s ON s.user_id = sp.student_user_id
        JOIN companies c ON c.id = sp.company_id
        LEFT JOIN teachers t ON t.user_id = sp.teacher_user_id
        ORDER BY sp.status DESC
        LIMIT 100
      `);
      reports = await db.query(`
        SELECT mr.*, s.full_name student_name, c.name company_name, t2.full_name teacher_name
        FROM monitoring_reports mr
        JOIN student_placements sp ON sp.id = mr.placement_id
        JOIN students s ON s.user_id = sp.student_user_id
        JOIN companies c ON c.id = sp.company_id
        JOIN teachers t2 ON t2.user_id = mr.teacher_user_id
        ORDER BY mr.visit_date DESC
        LIMIT 100
      `);
    }

    // Supervisors untuk dropdown assign
    const supervisors = await db.query(`
      SELECT t.user_id, t.full_name FROM teachers t
      JOIN users u ON u.id=t.user_id
      WHERE t.is_pkl_supervisor=1 AND u.is_active=1
      ORDER BY t.full_name
    `);

    res.render('monitoring/index', { title: 'Monitoring', reports, placements, supervisors, query: req.query });
  } catch (e) { next(e); }
};

exports.createForm = async (req, res, next) => {
  try {
    const userId = req.session.user.id;
    const role   = req.session.user.role;

    // Ambil placements
    const placements = role === 'guru_pembimbing'
      ? await db.query(`
          SELECT sp.id, u.username student_name, c.name company_name
          FROM student_placements sp
          JOIN users u ON u.id = sp.student_user_id
          JOIN companies c ON c.id = sp.company_id
          WHERE sp.teacher_user_id = ?
        `, [userId])
      : await db.query(`
          SELECT sp.id, s.full_name student_name, c.name company_name
          FROM student_placements sp
          JOIN students s ON s.user_id = sp.student_user_id
          JOIN companies c ON c.id = sp.company_id
          WHERE sp.status='aktif' ORDER BY s.full_name LIMIT 200
        `);

    // Hanya guru yang is_pkl_supervisor=1
    const supervisors = await db.query(`
      SELECT t.user_id, t.full_name, u.username
      FROM teachers t JOIN users u ON u.id=t.user_id
      WHERE t.is_pkl_supervisor=1 AND u.is_active=1
      ORDER BY t.full_name
    `);
    res.render('monitoring/new', { title: 'Laporan Kunjungan', placements, supervisors });
  } catch (e) { next(e); }
};

exports.create = async (req, res, next) => {
  try {
    const { placement_id, visit_date, notes } = req.body;
    const userId = req.session.user.id;
    await db.query(
      'INSERT INTO monitoring_reports (placement_id, teacher_user_id, visit_date, notes) VALUES (?,?,?,?)',
      [Number(placement_id), Number(userId), visit_date, notes || '']
    );
    res.redirect('/monitoring?ok=1');
  } catch (e) { next(e); }
};
