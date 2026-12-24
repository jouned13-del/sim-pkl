const db = require('../config/database');

// ── List penilaian ──
exports.list = async (req, res, next) => {
  try {
    const { role, id: userId } = req.session.user;
    let assessments = [];
    let placements  = [];

    if (role === 'siswa') {
      assessments = await db.query(`
        SELECT a.id, a.assessment_type, a.final_score, a.predicate, a.created_at,
               a.placement_id, a.assessor_user_id,
               u.username assessor_name,
               c.name company_name
        FROM assessments a
        JOIN student_placements sp ON sp.id = a.placement_id
        JOIN companies c ON c.id = sp.company_id
        JOIN users u ON u.id = a.assessor_user_id
        WHERE sp.student_user_id = ?
        ORDER BY a.created_at DESC
      `, [userId]);
    } else if (role === 'guru_pembimbing') {
      placements = await db.query(`
        SELECT sp.id, s.full_name student_name, c.name company_name
        FROM student_placements sp
        JOIN students s ON s.user_id = sp.student_user_id
        JOIN companies c ON c.id = sp.company_id
        WHERE sp.teacher_user_id = ? AND sp.status='aktif'
      `, [userId]);
      assessments = await db.query(`
        SELECT a.id, a.assessment_type, a.final_score, a.predicate, a.created_at,
               a.placement_id, a.assessor_user_id,
               s.full_name student_name, c.name company_name, u.username assessor_name
        FROM assessments a
        JOIN student_placements sp ON sp.id = a.placement_id
        JOIN students s ON s.user_id = sp.student_user_id
        JOIN companies c ON c.id = sp.company_id
        JOIN users u ON u.id = a.assessor_user_id
        WHERE sp.teacher_user_id = ?
        ORDER BY a.created_at DESC
      `, [userId]);
    } else {
      placements = await db.query(`
        SELECT sp.id, s.full_name student_name, c.name company_name, sp.status
        FROM student_placements sp
        JOIN students s ON s.user_id = sp.student_user_id
        JOIN companies c ON c.id = sp.company_id
        ORDER BY sp.status DESC LIMIT 200
      `);
      assessments = await db.query(`
        SELECT a.id, a.assessment_type, a.final_score, a.predicate, a.created_at,
               a.placement_id, a.assessor_user_id,
               s.full_name student_name, c.name company_name, u.username assessor_name
        FROM assessments a
        JOIN student_placements sp ON sp.id = a.placement_id
        JOIN students s ON s.user_id = sp.student_user_id
        JOIN companies c ON c.id = sp.company_id
        JOIN users u ON u.id = a.assessor_user_id
        ORDER BY a.created_at DESC LIMIT 200
      `);
    }

    // Hitung nilai akhir per siswa (rata-rata semua assessment)
    const summary = {};
    assessments.forEach(a => {
      const key = a.placement_id;
      if (!summary[key]) summary[key] = { industri: null, sekolah: null, name: a.student_name, company: a.company_name };
      summary[key][a.assessment_type] = { score: a.final_score, predicate: a.predicate };
    });

    res.render('assessment/index', {
      title: 'Penilaian PKL', assessments, placements, summary, query: req.query
    });
  } catch (e) { next(e); }
};

// ── Form buat penilaian ──
exports.createForm = async (req, res, next) => {
  try {
    const { role, id: userId } = req.session.user;
    let placements = [];

    if (role === 'guru_pembimbing') {
      placements = await db.query(`
        SELECT sp.id, s.full_name student_name, c.name company_name
        FROM student_placements sp
        JOIN students s ON s.user_id = sp.student_user_id
        JOIN companies c ON c.id = sp.company_id
        WHERE sp.teacher_user_id = ? AND sp.status='aktif'
      `, [userId]);
    } else {
      placements = await db.query(`
        SELECT sp.id, s.full_name student_name, c.name company_name
        FROM student_placements sp
        JOIN students s ON s.user_id = sp.student_user_id
        JOIN companies c ON c.id = sp.company_id
        WHERE sp.status='aktif' ORDER BY s.full_name LIMIT 200
      `);
    }

    const placementId = req.query.placement_id || null;
    res.render('assessment/new', { title: 'Buat Penilaian', placements, placementId });
  } catch (e) { next(e); }
};

// ── Simpan penilaian ──
exports.create = async (req, res, next) => {
  try {
    const { placement_id, assessment_type, final_score, predicate, details } = req.body;
    const userId = req.session.user.id;

    // Hitung predicate otomatis jika tidak diisi
    const score = parseFloat(final_score) || 0;
    let pred = predicate;
    if (!pred) {
      if (score >= 90) pred = 'A (Sangat Baik)';
      else if (score >= 80) pred = 'B (Baik)';
      else if (score >= 70) pred = 'C (Cukup)';
      else pred = 'D (Kurang)';
    }

    const r = await db.query(
      `INSERT INTO assessments(placement_id, assessor_user_id, assessment_type, final_score, predicate)
       VALUES(?,?,?,?,?)`,
      [Number(placement_id), userId, assessment_type, score, pred]
    );

    // Simpan detail komponen jika ada
    if (details && Array.isArray(details.criterion)) {
      for (let i = 0; i < details.criterion.length; i++) {
        if (!details.criterion[i]) continue;
        await db.query(
          'INSERT INTO assessment_details(assessment_id, criterion, score, weight) VALUES(?,?,?,?)',
          [Number(r.insertId), details.criterion[i],
           parseFloat(details.score[i]) || 0,
           parseFloat(details.weight[i]) || 0]
        );
      }
    }

    // Notifikasi ke siswa
    try {
      const [sp] = await db.query('SELECT student_user_id FROM student_placements WHERE id=?', [Number(placement_id)]);
      if (sp) {
        const typeLabel = assessment_type === 'industri' ? 'Industri' : 'Sekolah';
        await db.query(
          'INSERT INTO notifications(user_id,title,body) VALUES(?,?,?)',
          [sp.student_user_id, 'Penilaian PKL Diterima',
           `Penilaian dari ${typeLabel} telah diinputkan. Nilai: ${score} (${pred})`]
        );
      }
    } catch (_) {}

    res.redirect('/assessment?ok=1');
  } catch (e) { next(e); }
};

// ── Hitung nilai akhir gabungan ──
exports.calcFinal = async (req, res, next) => {
  try {
    const { placement_id } = req.body;
    const rows = await db.query(
      'SELECT assessment_type, final_score FROM assessments WHERE placement_id=?',
      [Number(placement_id)]
    );
    if (!rows.length) return res.redirect('/assessment?err=nodata');

    const industri = rows.find(r => r.assessment_type === 'industri');
    const sekolah  = rows.find(r => r.assessment_type === 'sekolah');

    // Bobot: industri 60%, sekolah 40%
    let final = 0;
    if (industri && sekolah) {
      final = (parseFloat(industri.final_score) * 0.6) + (parseFloat(sekolah.final_score) * 0.4);
    } else if (industri) {
      final = parseFloat(industri.final_score);
    } else {
      final = parseFloat(sekolah.final_score);
    }
    final = Math.round(final * 10) / 10;

    let pred;
    if (final >= 90) pred = 'A (Sangat Baik)';
    else if (final >= 80) pred = 'B (Baik)';
    else if (final >= 70) pred = 'C (Cukup)';
    else pred = 'D (Kurang)';

    // Update atau insert nilai akhir gabungan
    await db.query(
      `INSERT INTO assessments(placement_id, assessor_user_id, assessment_type, final_score, predicate)
       VALUES(?,1,'gabungan',?,?)
       ON DUPLICATE KEY UPDATE final_score=?, predicate=?`,
      [Number(placement_id), final, pred, final, pred]
    );

    res.redirect('/assessment?ok=final');
  } catch (e) { next(e); }
};
