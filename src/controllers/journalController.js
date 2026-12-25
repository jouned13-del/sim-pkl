require('dotenv').config();
const db = require('../config/database');

// Ambil placement aktif milik siswa atau semua jika admin/guru
async function getPlacement(userId, role) {
  if (role === 'siswa') {
    const rows = await db.query(`
      SELECT sp.*, c.name company_name, u.username student_name
      FROM student_placements sp
      JOIN companies c ON c.id = sp.company_id
      JOIN users u ON u.id = sp.student_user_id
      WHERE sp.student_user_id = ? AND sp.status = 'aktif' LIMIT 1
    `, [userId]);
    return rows[0] || null;
  }
  return null;
}

exports.list = async (req, res, next) => {
  try {
    const { role, id: userId } = req.session.user;
    let journals = [];
    let placement = null;
    let approvedApp = null;

    if (role === 'siswa') {
      // Cek penempatan formal
      placement = await getPlacement(userId, role);

      // Jika tidak ada penempatan, cek pengajuan yang disetujui
      if (!placement) {
        const [app] = await db.query(`
          SELECT a.id, a.status, COALESCE(c.name, a.proposed_company_name) company_name
          FROM pkl_applications a
          LEFT JOIN companies c ON c.id = a.company_id
          WHERE a.student_user_id=? AND a.status='disetujui'
          ORDER BY a.updated_at DESC LIMIT 1
        `, [userId]);
        if (app) approvedApp = app;
      }

      if (placement) {
        journals = await db.query(
          'SELECT * FROM daily_journals WHERE placement_id=? ORDER BY journal_date DESC',
          [placement.id]
        );
      }
    } else {
      journals = await db.query(`
        SELECT dj.*, u.username student_name, c.name company_name
        FROM daily_journals dj
        JOIN student_placements sp ON sp.id = dj.placement_id
        JOIN users u ON u.id = sp.student_user_id
        JOIN companies c ON c.id = sp.company_id
        ORDER BY dj.journal_date DESC LIMIT 100
      `);
    }

    res.render('journal/index', { title: 'Jurnal Harian', journals, placement, approvedApp, query: req.query });
  } catch (e) { next(e); }
};

exports.createForm = async (req, res, next) => {
  try {
    const placement = await getPlacement(req.session.user.id, 'siswa');
    if (!placement) return res.redirect('/journal?err=noplacement');
    res.render('journal/new', { title: 'Tambah Jurnal', placement });
  } catch (e) { next(e); }
};

exports.create = async (req, res, next) => {
  try {
    const { placement_id, journal_date, check_in, check_out, activities, competency, obstacles, solutions, photo_link, photo_label } = req.body;
    await db.query(
      'INSERT INTO daily_journals (placement_id,journal_date,check_in,check_out,activities,competency,obstacles,solutions,photo_link,photo_label) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [Number(placement_id), journal_date, check_in||null, check_out||null, activities||'', competency||'', obstacles||'', solutions||'', photo_link?.trim()||null, photo_label?.trim()||null]
    );
    res.redirect('/journal?ok=1');
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.redirect('/journal?err=dup');
    next(e);
  }
};

exports.validate = async (req, res, next) => {
  try {
    await db.query('UPDATE daily_journals SET industry_validated=1 WHERE id=?', [Number(req.params.id)]);
    res.redirect('/journal');
  } catch (e) { next(e); }
};

exports.addNote = async (req, res, next) => {
  try {
    await db.query('UPDATE daily_journals SET teacher_note=? WHERE id=?', [req.body.note, Number(req.params.id)]);
    res.redirect('/journal');
  } catch (e) { next(e); }
};
