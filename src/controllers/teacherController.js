require('dotenv').config();
const db      = require('../config/database');
const argon2  = require('argon2');
const ExcelJS = require('exceljs');
const multer  = require('multer');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5*1024*1024 },
  fileFilter: (req,file,cb) => { if(/spreadsheetml|excel|xlsx|xls/.test(file.mimetype)||file.originalname.match(/\.(xlsx|xls)$/i)) cb(null,true); else cb(new Error('Excel only')); }
});
exports.upload = upload;

exports.list = async (req, res, next) => {
  try {
    const pklOnly = req.query.pkl === '1';
    const teachers = await db.query(`
      SELECT t.user_id, t.full_name, t.employee_number, t.phone,
             COALESCE(t.is_pkl_supervisor, 0) is_pkl_supervisor,
             u.username, u.email, u.is_active,
             COUNT(DISTINCT sp.id) student_count
      FROM teachers t
      JOIN users u ON u.id = t.user_id
      LEFT JOIN student_placements sp ON sp.teacher_user_id = t.user_id
      ${pklOnly ? 'WHERE t.is_pkl_supervisor=1' : ''}
      GROUP BY t.user_id
      ORDER BY t.full_name
    `);
    res.render('teachers/index', {
      title: 'Data Guru Pembimbing',
      teachers: teachers.map(t=>({...t,id:Number(t.user_id||t.id),student_count:Number(t.student_count)})),
      query: req.query
    });
  } catch(e) { next(e); }
};

exports.create = async (req, res, next) => {
  try {
    const { full_name, employee_number, username, email, password, phone } = req.body;
    if (!full_name || !username) return res.redirect('/teachers?err=required');
    const hash = await argon2.hash(password || 'guru12345');
    await db.query('INSERT INTO users(username,email,password_hash) VALUES(?,?,?)', [username, email||null, hash]);
    const [u] = await db.query('SELECT id FROM users WHERE username=?', [username]);
    const uid = Number(u.id);
    const [role] = await db.query("SELECT id FROM roles WHERE name='guru_pembimbing'");
    if (role) await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)', [uid, Number(role.id)]);
    await db.query('INSERT INTO teachers(user_id,full_name,employee_number,phone) VALUES(?,?,?,?)',
      [uid, full_name, employee_number||'', phone||'']);
    res.redirect('/teachers?ok=added');
  } catch(e) {
    if (e.code==='ER_DUP_ENTRY') return res.redirect('/teachers?err=dup');
    next(e);
  }
};

exports.update = async (req, res, next) => {
  try {
    const { full_name, employee_number, email, phone } = req.body;
    const uid = Number(req.params.id);
    await db.query('UPDATE teachers SET full_name=?,employee_number=?,phone=? WHERE user_id=?',
      [full_name, employee_number||'', phone||'', uid]);
    if (email!==undefined) await db.query('UPDATE users SET email=? WHERE id=?', [email||null, uid]);
    res.redirect('/teachers?ok=updated');
  } catch(e) { next(e); }
};

exports.destroy = async (req, res, next) => {
  try {
    await db.query('DELETE FROM users WHERE id=?', [Number(req.params.id)]);
    res.redirect('/teachers?ok=deleted');
  } catch(e) { next(e); }
};

exports.bulkDestroy = async (req, res, next) => {
  try {
    const { ids } = req.body;
    const idList = (Array.isArray(ids) ? ids : String(ids).split(',')).map(Number).filter(Boolean);
    if (!idList.length) return res.redirect('/teachers?err=nosel');
    for (const id of idList) await db.query('DELETE FROM users WHERE id=?', [id]);
    res.redirect(`/teachers?ok=bulk_deleted&count=${idList.length}`);
  } catch(e) { next(e); }
};

exports.destroyAll = async (req, res, next) => {
  try {
    await db.query('DELETE u FROM users u INNER JOIN teachers t ON t.user_id = u.id');
    res.redirect('/teachers?ok=all_deleted');
  } catch(e) { next(e); }
};

exports.exportExcel = async (req, res, next) => {
  try {
    const teachers = await db.query(`
      SELECT t.full_name, t.employee_number, u.username, u.email, t.phone,
             u.is_active, COUNT(DISTINCT sp.id) students
      FROM teachers t JOIN users u ON u.id=t.user_id
      LEFT JOIN student_placements sp ON sp.teacher_user_id=t.user_id
      GROUP BY t.user_id ORDER BY t.full_name
    `);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Guru Pembimbing');
    ws.columns = [
      {header:'Nama Lengkap',key:'full_name',width:28},
      {header:'NIP/No. Pegawai',key:'employee_number',width:20},
      {header:'Username',key:'username',width:18},
      {header:'Email',key:'email',width:28},
      {header:'No. HP',key:'phone',width:16},
      {header:'Status',key:'is_active',width:10},
      {header:'Jumlah Siswa Bimbingan',key:'students',width:22},
    ];
    ws.getRow(1).fill = {type:'pattern',pattern:'solid',fgColor:{argb:'FF0D9488'}};
    ws.getRow(1).font = {bold:true,color:{argb:'FFFFFFFF'}};
    teachers.forEach(t => ws.addRow({...t,is_active:t.is_active?'Aktif':'Nonaktif',students:Number(t.students)}));
    res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition','attachment; filename="data-guru-pembimbing.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch(e) { next(e); }
};

exports.downloadTemplate = async (req, res, next) => {
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Template Import Guru');
    ws.columns = [
      {header:'Nama Lengkap *',key:'full_name',width:28},
      {header:'NIP/No. Pegawai',key:'employee_number',width:20},
      {header:'Username *',key:'username',width:18},
      {header:'Email',key:'email',width:28},
      {header:'Password (default: guru12345)',key:'password',width:30},
      {header:'No. HP',key:'phone',width:16},
    ];
    ws.getRow(1).fill = {type:'pattern',pattern:'solid',fgColor:{argb:'FF0D9488'}};
    ws.getRow(1).font = {bold:true,color:{argb:'FFFFFFFF'}};
    ws.addRow(['Drs. Ahmad Fauzi','197501012005011001','ahmad.fauzi','ahmad@email.com','guru12345','08123456789']);
    res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition','attachment; filename="template-import-guru.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch(e) { next(e); }
};

exports.importExcel = async (req, res, next) => {
  try {
    if (!req.file) return res.redirect('/teachers?err=nofile');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(req.file.buffer);
    const ws = wb.worksheets[0];
    const [roleRow] = await db.query("SELECT id FROM roles WHERE name='guru_pembimbing'");
    const roleId = roleRow ? Number(roleRow.id) : null;
    let added=0, skipped=0;
    const rows = [];
    ws.eachRow((row,i) => { if(i>1) rows.push(row.values); });
    for (const vals of rows) {
      const full_name = String(vals[1]||'').trim();
      const emp_num   = String(vals[2]||'').trim();
      const username  = String(vals[3]||'').trim();
      const email     = String(vals[4]||'').trim()||null;
      const password  = String(vals[5]||'guru12345').trim()||'guru12345';
      const phone     = String(vals[6]||'').trim();
      if (!full_name||!username) { skipped++; continue; }
      try {
        const hash = await argon2.hash(password);
        await db.query('INSERT INTO users(username,email,password_hash) VALUES(?,?,?)',[username,email,hash]);
        const [u] = await db.query('SELECT id FROM users WHERE username=?',[username]);
        const uid = Number(u.id);
        if (roleId) await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)',[uid,roleId]);
        await db.query('INSERT INTO teachers(user_id,full_name,employee_number,phone) VALUES(?,?,?,?)',[uid,full_name,emp_num,phone]);
        added++;
      } catch(e) { skipped++; }
    }
    res.redirect(`/teachers?ok=import&added=${added}&skipped=${skipped}`);
  } catch(e) { next(e); }
};

// ── SINKRONISASI ──
// SDMS / Dapodik: upload file JSON/Excel dari SDMS
exports.syncSDMS = async (req, res, next) => {
  try {
    if (!req.file) return res.redirect('/teachers?err=nofile');
    // Parse file SDMS (format JSON dari export SDMS)
    const content = req.file.buffer.toString('utf8');
    let data;
    try { data = JSON.parse(content); } catch(e) { return res.redirect('/teachers?err=invalidjson'); }
    const teachers = Array.isArray(data) ? data : (data.data || data.guru || []);
    const [roleRow] = await db.query("SELECT id FROM roles WHERE name='guru_pembimbing'");
    const roleId = roleRow ? Number(roleRow.id) : null;
    let added=0, updated=0, skipped=0;
    for (const t of teachers) {
      const full_name = t.nama || t.full_name || t.NamaGuru || '';
      const nip       = t.nip || t.NIP || t.employee_number || '';
      const email     = t.email || t.Email || null;
      const phone     = t.telepon || t.phone || t.hp || '';
      if (!full_name) { skipped++; continue; }
      const username  = nip || full_name.toLowerCase().replace(/\s+/g,'.').substring(0,20);
      try {
        const [ex] = await db.query('SELECT t.user_id FROM teachers t WHERE t.employee_number=? OR t.full_name=?',[nip,full_name]);
        if (ex) {
          await db.query('UPDATE teachers SET full_name=?,employee_number=?,phone=? WHERE user_id=?',[full_name,nip,phone,Number(ex.user_id)]);
          updated++;
        } else {
          const hash = await argon2.hash('guru12345');
          await db.query('INSERT IGNORE INTO users(username,email,password_hash) VALUES(?,?,?)',[username,email,hash]);
          const [u] = await db.query('SELECT id FROM users WHERE username=?',[username]);
          if (!u) { skipped++; continue; }
          const uid = Number(u.id);
          if (roleId) await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)',[uid,roleId]);
          await db.query('INSERT IGNORE INTO teachers(user_id,full_name,employee_number,phone) VALUES(?,?,?,?)',[uid,full_name,nip,phone]);
          added++;
        }
      } catch(e) { skipped++; }
    }
    res.redirect(`/teachers?ok=sync&added=${added}&updated=${updated}&skipped=${skipped}`);
  } catch(e) { next(e); }
};

// ── TOGGLE PKL SUPERVISOR ──
exports.togglePkl = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    await db.query(
      'UPDATE teachers SET is_pkl_supervisor=IF(COALESCE(is_pkl_supervisor,0)=1,0,1) WHERE user_id=?',
      [id]
    );
    res.redirect(req.headers.referer || '/teachers');
  } catch(e) { next(e); }
};
