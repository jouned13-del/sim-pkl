const db    = require('../config/database');
const audit = require('../services/audit');

/* ─── Helper: label role ─── */
function roleLabel(role) {
  const map = {
    super_admin: 'Super Admin', admin_pkl: 'Admin PKL',
    kaprodi: 'Kaprodi', wakasek: 'Wakasek',
    kepala_sekolah: 'Kepala Sekolah', guru_pembimbing: 'Guru Pembimbing',
    siswa: 'Siswa',
  };
  return map[role] || role;
}

/* ─── Helper: opsi status yg boleh dipilih per role ─── */
function allowedTransitions(role) {
  if (role === 'kaprodi')
    return ['menunggu_verifikasi', 'perlu_revisi', 'ditolak'];
  if (role === 'wakasek')
    return ['menunggu_verifikasi', 'perlu_revisi', 'ditolak'];
  if (['kepala_sekolah', 'super_admin', 'admin_pkl'].includes(role))
    return ['disetujui', 'ditolak', 'perlu_revisi'];
  return [];
}

/* ─── Helper: kirim notifikasi ke siswa ─── */
async function notifyStudent(studentUserId, companyName, newStatus, changerRole, note) {
  try {
    const statusLabel = {
      diajukan: 'Diajukan', menunggu_verifikasi: 'Menunggu Verifikasi',
      perlu_revisi: 'Perlu Revisi', disetujui: 'Disetujui',
      ditolak: 'Ditolak', dibatalkan: 'Dibatalkan', draft: 'Draft',
    }[newStatus] || newStatus;

    const company = companyName || 'perusahaan yang diajukan';
    let body = `Pengajuan PKL Anda ke ${company} diubah menjadi "${statusLabel}" oleh ${roleLabel(changerRole)}.`;
    if (note) body += ` Catatan: ${note}`;

    await db.query(
      'INSERT INTO notifications(user_id, title, body) VALUES(?, ?, ?)',
      [studentUserId, 'Status PKL Diperbarui', body]
    );
  } catch (_) { /* notifikasi non-kritis, jangan gagalkan request */ }
}

/* ════════════════════════════════════════════
   LIST — dengan filter status / search / date
   ════════════════════════════════════════════ */
exports.list = async (req, res, next) => {
  try {
    const { status, search, date } = req.query;
    const role = req.session.user.role;
    const uid  = req.session.user.id;

    let sql, params = [];

    if (role === 'siswa') {
      sql = `SELECT a.*, c.name company_name
             FROM pkl_applications a
             LEFT JOIN companies c ON c.id = a.company_id
             WHERE a.student_user_id = ?`;
      params = [uid];
      if (status) { sql += ' AND a.status = ?'; params.push(status); }
      if (search) { sql += ' AND (c.name LIKE ? OR a.proposed_company_name LIKE ?)'; params.push(`%${search}%`, `%${search}%`); }
      if (date)   { sql += ' AND DATE(a.created_at) = ?'; params.push(date); }
      sql += ' ORDER BY a.created_at DESC';
    } else {
      sql = `SELECT a.*, s.full_name student_name, c.name company_name
             FROM pkl_applications a
             JOIN students s ON s.user_id = a.student_user_id
             LEFT JOIN companies c ON c.id = a.company_id
             WHERE 1=1`;
      if (status) { sql += ' AND a.status = ?'; params.push(status); }
      if (search) {
        sql += ' AND (s.full_name LIKE ? OR c.name LIKE ? OR a.proposed_company_name LIKE ?)';
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }
      if (date)   { sql += ' AND DATE(a.created_at) = ?'; params.push(date); }
      sql += ' ORDER BY a.created_at DESC LIMIT 500';
    }

    const rows = await db.query(sql, params);

    /* hitung pending untuk badge sidebar */
    const [pendingRow] = await db.query(
      "SELECT COUNT(*) total FROM pkl_applications WHERE status IN ('diajukan','menunggu_verifikasi')"
    );

    res.render('applications/index', {
      title: 'Pengajuan PKL',
      rows,
      query: req.query,
      pendingCount: Number(pendingRow.total),
      filterStatuses: ['diajukan','menunggu_verifikasi','perlu_revisi','disetujui','ditolak','dibatalkan'],
    });
  } catch (e) { next(e); }
};

/* ════════════════════════════════════════════
   CREATE FORM
   ════════════════════════════════════════════ */
exports.createForm = async (req, res, next) => {
  try {
    const companies = await db.query('SELECT id, name, address, phone FROM companies WHERE is_active=1 ORDER BY name');
    res.render('applications/new', { title: 'Ajukan PKL', companies });
  } catch (e) { next(e); }
};

/* ════════════════════════════════════════════
   CREATE
   ════════════════════════════════════════════ */
exports.create = async (req, res, next) => {
  try {
    const { company_id, company_name, company_address, contact_person, reason } = req.body;
    const r = await db.query(
      `INSERT INTO pkl_applications
         (student_user_id, company_id, proposed_company_name, proposed_company_address, contact_person, reason, status)
       VALUES(?,?,?,?,?,?,?)`,
      [req.session.user.id, company_id || null, company_name || null,
       company_address || null, contact_person || null, reason || null, 'diajukan']
    );
    await db.query(
      `INSERT INTO application_status_histories(application_id, from_status, to_status, changed_by, note)
       VALUES(?,?,?,?,?)`,
      [Number(r.insertId), null, 'diajukan', req.session.user.id, 'Pengajuan dibuat']
    );
    await audit.log(req, 'CREATE', 'pkl_applications', r.insertId);
    res.redirect('/applications');
  } catch (e) { next(e); }
};

/* ════════════════════════════════════════════
   UPDATE STATUS — alur bertahap + notifikasi
   ════════════════════════════════════════════ */
exports.updateStatus = async (req, res, next) => {
  try {
    const { status, note } = req.body;
    const role = req.session.user.role;
    const allowed = allowedTransitions(role);

    if (!allowed.includes(status))
      return res.status(400).send('Transisi status tidak diizinkan untuk role Anda.');

    let studentUserId, companyName;

    await db.transaction(async c => {
      const rows = await c.query(
        `SELECT a.status, a.student_user_id, a.company_id,
                a.proposed_company_name, a.proposed_company_address,
                COALESCE(co.name, a.proposed_company_name) company_name
         FROM pkl_applications a
         LEFT JOIN companies co ON co.id = a.company_id
         WHERE a.id = ? FOR UPDATE`,
        [req.params.id]
      );
      if (!rows.length) throw new Error('Pengajuan tidak ditemukan');

      const old = rows[0];
      studentUserId = old.student_user_id;
      companyName   = old.company_name;

      await c.query(
        'UPDATE pkl_applications SET status=?, updated_at=NOW() WHERE id=?',
        [status, req.params.id]
      );
      await c.query(
        `INSERT INTO application_status_histories(application_id, from_status, to_status, changed_by, note)
         VALUES(?,?,?,?,?)`,
        [req.params.id, old.status, status, req.session.user.id, note || null]
      );

      // ── Auto-save DU/DI: jika disetujui dan perusahaan belum terdaftar ──
      if (status === 'disetujui' && !old.company_id && old.proposed_company_name) {
        // Cek apakah nama perusahaan sudah ada (case-insensitive)
        const existing = await c.query(
          'SELECT id FROM companies WHERE LOWER(name)=LOWER(?) LIMIT 1',
          [old.proposed_company_name]
        );
        let newCompanyId;
        if (existing.length) {
          newCompanyId = Number(existing[0].id);
        } else {
          const ins = await c.query(
            'INSERT INTO companies(name, address, is_active) VALUES(?,?,1)',
            [old.proposed_company_name, old.proposed_company_address || '']
          );
          newCompanyId = Number(ins.insertId);
        }
        // Hubungkan pengajuan ke company yang baru/sudah ada
        await c.query(
          'UPDATE pkl_applications SET company_id=?, proposed_company_name=NULL WHERE id=?',
          [newCompanyId, req.params.id]
        );

        // ── Auto-create student_placement ──
        const [period] = await c.query(
          `SELECT id FROM pkl_periods WHERE is_active=1 ORDER BY id DESC LIMIT 1`
        );
        if (period) {
          const periodId = Number(period.id);
          const existingP = await c.query(
            'SELECT id FROM student_placements WHERE student_user_id=? AND period_id=? LIMIT 1',
            [old.student_user_id, periodId]
          );
          if (!existingP.length) {
            await c.query(
              `INSERT INTO student_placements(student_user_id,company_id,period_id,status) VALUES(?,?,?,'aktif')`,
              [old.student_user_id, newCompanyId, periodId]
            );
          }
        }
      }

      // ── Jika pilih dari daftar mitra (company_id sudah ada), tetap auto-create placement ──
      if (status === 'disetujui' && old.company_id) {
        const [period] = await c.query(
          `SELECT id FROM pkl_periods WHERE is_active=1 ORDER BY id DESC LIMIT 1`
        );
        if (period) {
          const periodId = Number(period.id);
          const existingP = await c.query(
            'SELECT id FROM student_placements WHERE student_user_id=? AND period_id=? LIMIT 1',
            [old.student_user_id, periodId]
          );
          if (!existingP.length) {
            await c.query(
              `INSERT INTO student_placements(student_user_id,company_id,period_id,status) VALUES(?,?,?,'aktif')`,
              [old.student_user_id, Number(old.company_id), periodId]
            );
          }
        }
      }
    });

    await notifyStudent(studentUserId, companyName, status, role, note);
    await audit.log(req, 'STATUS_CHANGE', 'pkl_applications', req.params.id, { status });

    res.redirect('/applications');
  } catch (e) { next(e); }
};

/* ════════════════════════════════════════════
   EDIT FORM (siswa, hanya jika perlu_revisi)
   ════════════════════════════════════════════ */
exports.editForm = async (req, res, next) => {
  try {
    const id  = Number(req.params.id);
    const uid = req.session.user.id;

    const rows = await db.query(
      `SELECT a.*, COALESCE(c.name, a.proposed_company_name) company_name_resolved
       FROM pkl_applications a
       LEFT JOIN companies c ON c.id = a.company_id
       WHERE a.id = ?`,
      [id]
    );
    if (!rows.length) return res.status(404).render('error', { title: 'Tidak ditemukan', message: 'Pengajuan tidak ditemukan.' });

    const app = rows[0];
    if (Number(app.student_user_id) !== Number(uid))
      return res.status(403).render('error', { title: 'Akses ditolak', message: 'Anda tidak berhak mengakses pengajuan ini.' });
    if (app.status !== 'perlu_revisi')
      return res.status(400).render('error', { title: 'Tidak bisa diedit', message: 'Pengajuan hanya bisa diedit saat berstatus "Perlu Revisi".' });

    const companies = await db.query('SELECT id, name FROM companies WHERE is_active=1 ORDER BY name');
    res.render('applications/edit', { title: 'Edit Pengajuan', app, companies });
  } catch (e) { next(e); }
};

/* ════════════════════════════════════════════
   EDIT SAVE (siswa, hanya jika perlu_revisi)
   ════════════════════════════════════════════ */
exports.editSave = async (req, res, next) => {
  try {
    const id  = Number(req.params.id);
    const uid = req.session.user.id;
    const { company_id, company_name, company_address, contact_person, reason } = req.body;

    const rows = await db.query('SELECT * FROM pkl_applications WHERE id=?', [id]);
    if (!rows.length) return res.status(404).render('error', { title: 'Tidak ditemukan', message: 'Pengajuan tidak ditemukan.' });

    const app = rows[0];
    if (Number(app.student_user_id) !== Number(uid))
      return res.status(403).render('error', { title: 'Akses ditolak', message: 'Anda tidak berhak mengubah pengajuan ini.' });
    if (app.status !== 'perlu_revisi')
      return res.status(400).render('error', { title: 'Tidak bisa diedit', message: 'Pengajuan hanya bisa diedit saat berstatus "Perlu Revisi".' });

    await db.transaction(async c => {
      await c.query(
        `UPDATE pkl_applications
         SET company_id=?, proposed_company_name=?, proposed_company_address=?,
             contact_person=?, reason=?, status='diajukan', updated_at=NOW()
         WHERE id=?`,
        [company_id || null, company_name || null, company_address || null,
         contact_person || null, reason || null, id]
      );
      await c.query(
        `INSERT INTO application_status_histories(application_id, from_status, to_status, changed_by, note)
         VALUES(?,?,?,?,?)`,
        [id, 'perlu_revisi', 'diajukan', uid, 'Direvisi oleh siswa']
      );
    });

    await audit.log(req, 'EDIT_REVISION', 'pkl_applications', id);
    res.redirect('/applications');
  } catch (e) { next(e); }
};

/* ════════════════════════════════════════════
   DETAIL / SHOW
   ════════════════════════════════════════════ */
exports.show = async (req, res, next) => {
  try {
    const id   = Number(req.params.id);
    const uid  = req.session.user.id;
    const role = req.session.user.role;

    const rows = await db.query(
      `SELECT a.*,
              COALESCE(s.full_name, u.username) student_name,
              s.nisn, s.phone student_phone,
              COALESCE(co.name, a.proposed_company_name) company_name_resolved,
              co.address company_address_master,
              co.phone   company_phone_master
       FROM pkl_applications a
       JOIN users u ON u.id = a.student_user_id
       LEFT JOIN students s  ON s.user_id  = a.student_user_id
       LEFT JOIN companies co ON co.id = a.company_id
       WHERE a.id = ?`,
      [id]
    );
    if (!rows.length) return res.status(404).render('error', { title: 'Tidak ditemukan', message: 'Pengajuan tidak ditemukan.' });

    const app = rows[0];

    /* siswa hanya boleh lihat miliknya sendiri */
    if (role === 'siswa' && Number(app.student_user_id) !== Number(uid))
      return res.status(403).render('error', { title: 'Akses ditolak', message: 'Anda tidak berhak melihat pengajuan ini.' });

    const histories = await db.query(
      `SELECT h.*, COALESCE(u.username,'Sistem') changed_by_name, u.role changed_by_role_raw
       FROM application_status_histories h
       LEFT JOIN users u ON u.id = h.changed_by
       WHERE h.application_id = ?
       ORDER BY h.created_at ASC`,
      [id]
    );

    /* Opsi status untuk form update (hanya tampil jika punya akses) */
    const transitions = allowedTransitions(role);

    res.render('applications/show', {
      title: 'Detail Pengajuan',
      app,
      histories,
      transitions,
      roleLabel,
    });
  } catch (e) { next(e); }
};

/* ════════════════════════════════════════════
   DELETE
   ════════════════════════════════════════════ */
exports.destroy = async (req, res, next) => {
  try {
    const id   = Number(req.params.id);
    const uid  = req.session.user.id;
    const role = req.session.user.role;

    const rows = await db.query('SELECT * FROM pkl_applications WHERE id=?', [id]);
    if (!rows.length) return res.redirect('/applications?err=notfound');

    const app = rows[0];
    if (role === 'siswa' && Number(app.student_user_id) !== Number(uid))
      return res.redirect('/applications?err=forbidden');
    if (role === 'siswa' && app.status === 'disetujui')
      return res.redirect('/applications?err=approved');

    await db.query('DELETE FROM application_status_histories WHERE application_id=?', [id]);
    await db.query('DELETE FROM pkl_applications WHERE id=?', [id]);
    await audit.log(req, 'DELETE', 'pkl_applications', id);
    res.redirect('/applications?ok=deleted');
  } catch (e) { next(e); }
};
