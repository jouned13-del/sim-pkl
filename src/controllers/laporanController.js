const db   = require('../config/database');
const path = require('path');
const fs   = require('fs');
const multer = require('multer');

// Setup multer untuk upload laporan
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '../../public/uploads/laporan');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext  = path.extname(file.originalname).toLowerCase();
    const name = `laporan_${req.session.user.id}_${Date.now()}${ext}`;
    cb(null, name);
  },
});
exports.upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB
  fileFilter: (req, file, cb) => {
    const allowed = ['.pdf', '.doc', '.docx', '.ppt', '.pptx'];
    if (allowed.includes(path.extname(file.originalname).toLowerCase())) cb(null, true);
    else cb(new Error('Hanya file PDF, Word, atau PowerPoint yang diizinkan'));
  },
});

// ── LIST ──
exports.list = async (req, res, next) => {
  try {
    const { role, id: userId } = req.session.user;
    let reports = [];

    if (role === 'siswa') {
      reports = await db.query(`
        SELECT r.*, 
          (SELECT COUNT(*) FROM pkl_report_revisions rv WHERE rv.report_id=r.id) rev_count,
          (SELECT COUNT(*) FROM pkl_report_comments cm WHERE cm.report_id=r.id) comment_count,
          (SELECT rv2.file_name FROM pkl_report_revisions rv2 WHERE rv2.report_id=r.id ORDER BY rv2.version DESC LIMIT 1) last_file
        FROM pkl_reports r
        WHERE r.student_user_id=?
        ORDER BY r.updated_at DESC
      `, [userId]);
    } else {
      // Guru: lihat laporan siswa bimbingannya
      // Admin: lihat semua
      if (role === 'guru_pembimbing') {
        reports = await db.query(`
          SELECT r.*, s.full_name student_name, c.name company_name,
            (SELECT COUNT(*) FROM pkl_report_revisions rv WHERE rv.report_id=r.id) rev_count,
            (SELECT COUNT(*) FROM pkl_report_comments cm WHERE cm.report_id=r.id) comment_count,
            (SELECT rv2.file_name FROM pkl_report_revisions rv2 WHERE rv2.report_id=r.id ORDER BY rv2.version DESC LIMIT 1) last_file
          FROM pkl_reports r
          JOIN students s ON s.user_id=r.student_user_id
          LEFT JOIN student_placements sp ON sp.id=r.placement_id
          LEFT JOIN companies c ON c.id=sp.company_id
          WHERE sp.teacher_user_id=?
          ORDER BY r.updated_at DESC
        `, [userId]);
      } else {
        reports = await db.query(`
          SELECT r.*, s.full_name student_name, c.name company_name,
            (SELECT COUNT(*) FROM pkl_report_revisions rv WHERE rv.report_id=r.id) rev_count,
            (SELECT COUNT(*) FROM pkl_report_comments cm WHERE cm.report_id=r.id) comment_count,
            (SELECT rv2.file_name FROM pkl_report_revisions rv2 WHERE rv2.report_id=r.id ORDER BY rv2.version DESC LIMIT 1) last_file
          FROM pkl_reports r
          JOIN students s ON s.user_id=r.student_user_id
          LEFT JOIN student_placements sp ON sp.id=r.placement_id
          LEFT JOIN companies c ON c.id=sp.company_id
          ORDER BY r.updated_at DESC LIMIT 200
        `);
      }
    }

    res.render('laporan/index', {
      title: 'Laporan PKL', reports, query: req.query
    });
  } catch (e) { next(e); }
};

// ── FORM BUAT LAPORAN BARU ──
exports.createForm = async (req, res, next) => {
  try {
    const userId = req.session.user.id;
    // Cek apakah siswa punya placement atau pengajuan disetujui
    const [placement] = await db.query(
      `SELECT sp.id FROM student_placements sp WHERE sp.student_user_id=? AND sp.status='aktif' LIMIT 1`,
      [userId]
    );
    res.render('laporan/new', { title: 'Buat Laporan PKL', placement: placement || null });
  } catch (e) { next(e); }
};

// ── BUAT LAPORAN BARU ──
exports.create = async (req, res, next) => {
  try {
    const { title, description } = req.body;
    const userId = req.session.user.id;

    // Cari placement aktif
    const [placement] = await db.query(
      `SELECT id FROM student_placements WHERE student_user_id=? AND status='aktif' LIMIT 1`,
      [userId]
    );

    const r = await db.query(
      `INSERT INTO pkl_reports(student_user_id, placement_id, title, description, status) VALUES(?,?,?,?,'draft')`,
      [userId, placement ? Number(placement.id) : null, title, description || '']
    );

    // Jika ada file, buat revisi pertama
    if (req.file) {
      await db.query(
        `INSERT INTO pkl_report_revisions(report_id, version, file_path, file_name, file_size, notes, uploaded_by) VALUES(?,1,?,?,?,?,?)`,
        [Number(r.insertId), `/uploads/laporan/${req.file.filename}`, req.file.originalname,
         req.file.size, req.body.notes || '', userId]
      );
      await db.query(
        `UPDATE pkl_reports SET status='diajukan' WHERE id=?`, [Number(r.insertId)]
      );
    }

    res.redirect(`/laporan/${r.insertId}?ok=created`);
  } catch (e) { next(e); }
};

// ── DETAIL LAPORAN ──
exports.show = async (req, res, next) => {
  try {
    const id     = Number(req.params.id);
    const userId = req.session.user.id;
    const role   = req.session.user.role;

    const [report] = await db.query(`
      SELECT r.*, s.full_name student_name, c.name company_name
      FROM pkl_reports r
      JOIN students s ON s.user_id=r.student_user_id
      LEFT JOIN student_placements sp ON sp.id=r.placement_id
      LEFT JOIN companies c ON c.id=sp.company_id
      WHERE r.id=?
    `, [id]);

    if (!report) return res.redirect('/laporan?err=notfound');
    if (role === 'siswa' && Number(report.student_user_id) !== userId)
      return res.redirect('/laporan?err=forbidden');

    const revisions = await db.query(`
      SELECT rv.*, u.username uploader_name
      FROM pkl_report_revisions rv
      JOIN users u ON u.id=rv.uploaded_by
      WHERE rv.report_id=?
      ORDER BY rv.version DESC
    `, [id]);

    const comments = await db.query(`
      SELECT cm.*, u.username commenter_name,
        COALESCE(st.full_name, u.username) commenter_full_name
      FROM pkl_report_comments cm
      JOIN users u ON u.id=cm.user_id
      LEFT JOIN students st ON st.user_id=u.id
      WHERE cm.report_id=?
      ORDER BY cm.created_at ASC
    `, [id]);

    res.render('laporan/show', {
      title: 'Detail Laporan PKL', report, revisions, comments, query: req.query
    });
  } catch (e) { next(e); }
};

// ── UPLOAD REVISI ──
exports.uploadRevision = async (req, res, next) => {
  try {
    const id     = Number(req.params.id);
    const userId = req.session.user.id;

    const [report] = await db.query('SELECT * FROM pkl_reports WHERE id=?', [id]);
    if (!report || Number(report.student_user_id) !== userId)
      return res.redirect('/laporan?err=forbidden');

    if (!req.file) return res.redirect(`/laporan/${id}?err=nofile`);

    // Hitung versi berikutnya
    const [lastRev] = await db.query(
      'SELECT MAX(version) ver FROM pkl_report_revisions WHERE report_id=?', [id]
    );
    const version = (Number(lastRev?.ver) || 0) + 1;

    await db.query(
      `INSERT INTO pkl_report_revisions(report_id, version, file_path, file_name, file_size, notes, uploaded_by) VALUES(?,?,?,?,?,?,?)`,
      [id, version, `/uploads/laporan/${req.file.filename}`, req.file.originalname,
       req.file.size, req.body.notes || '', userId]
    );

    // Update status laporan
    await db.query(`UPDATE pkl_reports SET status='diajukan', updated_at=NOW() WHERE id=?`, [id]);

    // Notifikasi ke pembimbing
    try {
      const [sp] = await db.query(
        `SELECT sp.teacher_user_id FROM student_placements sp WHERE sp.id=? LIMIT 1`,
        [report.placement_id]
      );
      if (sp?.teacher_user_id) {
        await db.query(
          'INSERT INTO notifications(user_id,title,body) VALUES(?,?,?)',
          [sp.teacher_user_id, 'Laporan PKL Direvisi',
           `Siswa telah mengupload revisi v${version} untuk laporan: ${report.title}`]
        );
      }
    } catch (_) {}

    res.redirect(`/laporan/${id}?ok=uploaded`);
  } catch (e) { next(e); }
};

// ── TAMBAH KOMENTAR/KOREKSI ──
exports.addComment = async (req, res, next) => {
  try {
    const id     = Number(req.params.id);
    const userId = req.session.user.id;
    const { comment, revision_id } = req.body;

    if (!comment?.trim()) return res.redirect(`/laporan/${id}?err=empty`);

    await db.query(
      `INSERT INTO pkl_report_comments(report_id, revision_id, user_id, comment) VALUES(?,?,?,?)`,
      [id, revision_id ? Number(revision_id) : null, userId, comment.trim()]
    );

    // Jika pembimbing/admin komentar → update status jadi 'direvisi' supaya siswa tahu
    const role = req.session.user.role;
    if (['guru_pembimbing', 'admin_pkl', 'super_admin'].includes(role)) {
      await db.query(
        `UPDATE pkl_reports SET status='direvisi', updated_at=NOW() WHERE id=? AND status='diajukan'`,
        [id]
      );
      // Notifikasi ke siswa
      try {
        const [rep] = await db.query('SELECT student_user_id, title FROM pkl_reports WHERE id=?', [id]);
        if (rep) {
          await db.query(
            'INSERT INTO notifications(user_id,title,body) VALUES(?,?,?)',
            [rep.student_user_id, 'Laporan PKL Dikoreksi',
             `Pembimbing memberikan koreksi pada laporan: ${rep.title}. Silakan revisi dan upload ulang.`]
          );
        }
      } catch (_) {}
    }

    res.redirect(`/laporan/${id}?ok=commented`);
  } catch (e) { next(e); }
};

// ── SETUJUI LAPORAN ──
exports.approve = async (req, res, next) => {
  try {
    const id   = Number(req.params.id);
    const role = req.session.user.role;

    if (!['guru_pembimbing', 'admin_pkl', 'super_admin'].includes(role))
      return res.redirect('/laporan?err=forbidden');

    await db.query(
      `UPDATE pkl_reports SET status='disetujui', updated_at=NOW() WHERE id=?`, [id]
    );

    // Notifikasi ke siswa
    try {
      const [rep] = await db.query('SELECT student_user_id, title FROM pkl_reports WHERE id=?', [id]);
      if (rep) {
        await db.query(
          'INSERT INTO notifications(user_id,title,body) VALUES(?,?,?)',
          [rep.student_user_id, 'Laporan PKL Disetujui! 🎉',
           `Selamat! Laporan PKL Anda "${rep.title}" telah disetujui oleh pembimbing.`]
        );
      }
    } catch (_) {}

    res.redirect(`/laporan/${id}?ok=approved`);
  } catch (e) { next(e); }
};

// ── DOWNLOAD FILE ──
exports.download = async (req, res, next) => {
  try {
    const revId = Number(req.params.revId);
    const [rev] = await db.query('SELECT * FROM pkl_report_revisions WHERE id=?', [revId]);
    if (!rev) return res.status(404).send('File tidak ditemukan');

    const filePath = path.join(__dirname, '../../public', rev.file_path);
    if (!fs.existsSync(filePath)) return res.status(404).send('File tidak ditemukan di server');

    res.download(filePath, rev.file_name);
  } catch (e) { next(e); }
};
