require('dotenv').config();
const db = require('../config/database');

exports.list = async (req, res, next) => {
  try {
    const { role, id: userId } = req.session.user;
    let certificates = [];
    let placements = [];

    if (role === 'siswa') {
      certificates = await db.query(`
        SELECT cert.*, c.name company_name, sp.start_date, sp.end_date
        FROM certificates cert
        JOIN student_placements sp ON sp.id = cert.placement_id
        JOIN companies c ON c.id = sp.company_id
        WHERE sp.student_user_id = ?
        ORDER BY cert.issued_at DESC
      `, [userId]);
      // Cek penempatan aktif
      placements = await db.query(`
        SELECT sp.id, c.name company_name, sp.start_date, sp.end_date, sp.status
        FROM student_placements sp
        JOIN companies c ON c.id = sp.company_id
        WHERE sp.student_user_id = ?
      `, [userId]);
    } else {
      // Admin/guru: semua
      certificates = await db.query(`
        SELECT cert.*, u.username student_name, c.name company_name, sp.start_date, sp.end_date
        FROM certificates cert
        JOIN student_placements sp ON sp.id = cert.placement_id
        JOIN users u ON u.id = sp.student_user_id
        JOIN companies c ON c.id = sp.company_id
        ORDER BY cert.issued_at DESC
        LIMIT 100
      `);
      // Penempatan yang belum punya sertifikat
      placements = await db.query(`
        SELECT sp.id, u.username student_name, c.name company_name, sp.start_date, sp.end_date, sp.status
        FROM student_placements sp
        JOIN users u ON u.id = sp.student_user_id
        JOIN companies c ON c.id = sp.company_id
        WHERE sp.id NOT IN (SELECT placement_id FROM certificates)
        ORDER BY sp.status DESC
        LIMIT 50
      `);
    }

    res.render('certificate/index', { title: 'Sertifikat', certificates, placements, query: req.query });
  } catch (e) { next(e); }
};

exports.issue = async (req, res, next) => {
  try {
    const { placement_id } = req.body;
    const code = 'CERT-' + Date.now() + '-' + Math.random().toString(36).substr(2,6).toUpperCase();
    const num  = 'PKL/' + new Date().getFullYear() + '/' + String(Math.floor(Math.random()*9000)+1000);
    await db.query(
      'INSERT INTO certificates (placement_id, certificate_number, verification_code, issued_at) VALUES (?,?,?,NOW())',
      [Number(placement_id), num, code]
    );
    res.redirect('/certificates?ok=1');
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.redirect('/certificates?err=dup');
    next(e);
  }
};
