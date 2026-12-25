require('dotenv').config();
const db     = require('../config/database');
const argon2 = require('argon2');
const ExcelJS = require('exceljs');
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (/spreadsheetml|excel|xlsx|xls/.test(file.mimetype) || file.originalname.match(/\.(xlsx|xls)$/i)) cb(null, true);
    else cb(new Error('Hanya file Excel (.xlsx/.xls)'));
  }
});
exports.upload = upload;

// ── LIST ──
exports.list = async (req, res, next) => {
  try {
    const { grade, pkl, search, dept } = req.query;
    let sql = `
      SELECT s.user_id, s.full_name, s.nisn, s.phone, s.address,
             COALESCE(s.is_pkl_eligible, 0) is_pkl_eligible,
             u.username, u.email, u.is_active,
             c.name class_name, c.grade, d.name dept_name
      FROM students s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN classes c ON c.id = s.class_id
      LEFT JOIN departments d ON d.id = c.department_id
      WHERE 1=1`;
    const params = [];
    if (grade)  { sql += ' AND c.grade=?';              params.push(Number(grade)); }
    if (pkl==='1') { sql += ' AND s.is_pkl_eligible=1'; }
    if (pkl==='0') { sql += ' AND (s.is_pkl_eligible=0 OR s.is_pkl_eligible IS NULL)'; }
    if (dept)   { sql += ' AND d.id=?';                 params.push(Number(dept)); }
    if (search) { sql += ' AND (s.full_name LIKE ? OR s.nisn LIKE ? OR u.username LIKE ?)';
                  params.push(`%${search}%`,`%${search}%`,`%${search}%`); }
    sql += ' ORDER BY c.grade, c.name, s.full_name';

    const students = await db.query(sql, params);
    const classes  = await db.query(`SELECT c.id, c.name, c.grade, d.name dept FROM classes c LEFT JOIN departments d ON d.id=c.department_id ORDER BY c.grade, d.name, c.name`);
    const depts    = await db.query(`SELECT id, name FROM departments WHERE is_active=1 ORDER BY name`);
    const grades   = [10,11,12];

    // Cek grade mana yang sudah PKL aktif (ada minimal 1 siswa eligible per grade)
    const pklGrades = await db.query(`
      SELECT c.grade, 
        SUM(COALESCE(s.is_pkl_eligible,0)) as pkl_count,
        COUNT(s.user_id) as total
      FROM students s
      JOIN classes c ON c.id=s.class_id
      GROUP BY c.grade
    `);
    const pklGradeSet = new Set(
      pklGrades.filter(g => Number(g.pkl_count) > 0).map(g => Number(g.grade))
    );

    res.render('students/index', {
      title: 'Data Siswa',
      students: students.map(s=>({...s, id:Number(s.user_id||s.id)})),
      classes, depts, grades, query: req.query, pklGrades: [...pklGradeSet]
    });
  } catch(e) { next(e); }
};

// ── CREATE ──
exports.create = async (req, res, next) => {
  try {
    const { full_name, nisn, username, email, password, class_id, phone, address } = req.body;
    if (!full_name || !nisn || !username || !password) return res.redirect('/students?err=required');
    const hash = await argon2.hash(password || 'siswa12345');
    // Buat user
    await db.query('INSERT INTO users(username,email,password_hash) VALUES(?,?,?)', [username, email||null, hash]);
    const [u] = await db.query('SELECT id FROM users WHERE username=?', [username]);
    const uid = Number(u.id);
    // Set role siswa
    const [role] = await db.query("SELECT id FROM roles WHERE name='siswa'");
    if (role) await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)', [uid, Number(role.id)]);
    // Insert students
    await db.query('INSERT INTO students(user_id,full_name,nisn,class_id,phone,address) VALUES(?,?,?,?,?,?)',
      [uid, full_name, nisn, class_id||null, phone||'', address||'']);
    res.redirect('/students?ok=added');
  } catch(e) {
    if (e.code === 'ER_DUP_ENTRY') return res.redirect('/students?err=dup');
    next(e);
  }
};

// ── UPDATE ──
exports.update = async (req, res, next) => {
  try {
    const { full_name, nisn, email, class_id, phone, address } = req.body;
    const uid = Number(req.params.id);
    await db.query('UPDATE students SET full_name=?,nisn=?,class_id=?,phone=?,address=? WHERE user_id=?',
      [full_name, nisn, class_id||null, phone||'', address||'', uid]);
    if (email !== undefined) await db.query('UPDATE users SET email=? WHERE id=?', [email||null, uid]);
    res.redirect('/students?ok=updated');
  } catch(e) { next(e); }
};

// ── DELETE ──
exports.destroy = async (req, res, next) => {
  try {
    await db.query('DELETE FROM users WHERE id=?', [Number(req.params.id)]);
    res.redirect('/students?ok=deleted');
  } catch(e) { next(e); }
};

// ── BULK DELETE ──
exports.bulkDestroy = async (req, res, next) => {
  try {
    const { ids } = req.body; // ids = "1,2,3" atau array
    const idList = (Array.isArray(ids) ? ids : String(ids).split(',')).map(Number).filter(Boolean);
    if (!idList.length) return res.redirect('/students?err=nosel');
    for (const id of idList) {
      await db.query('DELETE FROM users WHERE id=?', [id]);
    }
    res.redirect(`/students?ok=bulk_deleted&count=${idList.length}`);
  } catch(e) { next(e); }
};

// ── DELETE ALL ──
exports.destroyAll = async (req, res, next) => {
  try {
    // Hapus semua siswa (users yang punya record di tabel students)
    await db.query('DELETE u FROM users u INNER JOIN students s ON s.user_id = u.id');
    res.redirect('/students?ok=all_deleted');
  } catch(e) { next(e); }
};

// ── EXPORT EXCEL ──
exports.exportExcel = async (req, res, next) => {
  try {
    const students = await db.query(`
      SELECT s.full_name, s.nisn, u.username, u.email,
             c.name class_name, d.name dept_name, s.phone, s.address, u.is_active
      FROM students s JOIN users u ON u.id=s.user_id
      LEFT JOIN classes c ON c.id=s.class_id
      LEFT JOIN departments d ON d.id=c.department_id
      ORDER BY s.full_name
    `);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data Siswa');
    ws.columns = [
      {header:'Nama Lengkap',key:'full_name',width:28},
      {header:'NISN',key:'nisn',width:15},
      {header:'Username',key:'username',width:18},
      {header:'Email',key:'email',width:28},
      {header:'Kelas',key:'class_name',width:16},
      {header:'Program Keahlian',key:'dept_name',width:24},
      {header:'No. HP',key:'phone',width:16},
      {header:'Alamat',key:'address',width:36},
      {header:'Status',key:'is_active',width:10},
    ];
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type:'pattern', pattern:'solid', fgColor:{argb:'FF0EA5E9'} };
    ws.getRow(1).font = { bold: true, color:{argb:'FFFFFFFF'} };
    students.forEach(s => ws.addRow({...s, is_active: s.is_active ? 'Aktif':'Nonaktif'}));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="data-siswa.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch(e) { next(e); }
};

// ── DOWNLOAD TEMPLATE ──
exports.downloadTemplate = async (req, res, next) => {
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Template Import Siswa');
    ws.columns = [
      {header:'Nama Lengkap *',key:'full_name',width:28},
      {header:'NISN *',key:'nisn',width:15},
      {header:'Username *',key:'username',width:18},
      {header:'Email',key:'email',width:28},
      {header:'Password (default: siswa12345)',key:'password',width:30},
      {header:'Kelas (nama persis)',key:'class_name',width:20},
      {header:'No. HP',key:'phone',width:16},
      {header:'Alamat',key:'address',width:36},
    ];
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type:'pattern', pattern:'solid', fgColor:{argb:'FF0EA5E9'} };
    ws.getRow(1).font = { bold: true, color:{argb:'FFFFFFFF'} };
    // Contoh data
    ws.addRow(['Budi Santoso','1234567890','budi.s','budi@email.com','siswa12345','XI TKJ 1','08123456789','Jl. Contoh No. 1']);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="template-import-siswa.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch(e) { next(e); }
};

// ── IMPORT EXCEL ──
// ── SINKRONISASI PRESENSIKU ──
exports.syncPresensiku = async (req, res, next) => {
  try {
    if (!req.file) return res.redirect('/students?err=nofile');
    let students = [];
    const fname = req.file.originalname.toLowerCase();

    if (fname.endsWith('.json')) {
      const content = req.file.buffer.toString('utf8');
      let data;
      try { data = JSON.parse(content); } catch(e) { return res.redirect('/students?err=invalidjson'); }
      students = Array.isArray(data) ? data : (data.data || data.siswa || data.students || []);
    } else {
      // Excel format Presensiku
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(req.file.buffer);
      const ws = wb.worksheets[0];
      const headers = [];
      ws.getRow(1).eachCell(c => headers.push(String(c.value||'').toLowerCase()));
      ws.eachRow((row, i) => {
        if (i === 1) return;
        const obj = {};
        row.eachCell((c, ci) => { obj[headers[ci-1]] = c.value; });
        students.push(obj);
      });
    }

    const classes = await db.query('SELECT id, name FROM classes');
    const [roleRow] = await db.query("SELECT id FROM roles WHERE name='siswa'");
    const roleId = roleRow ? Number(roleRow.id) : null;
    let added=0, updated=0, skipped=0;

    for (const s of students) {
      const full_name = String(s.nama||s.full_name||s.nama_lengkap||s['nama siswa']||'').trim();
      const nisn      = String(s.nisn||s.NISN||'').trim();
      const phone     = String(s.telepon||s.hp||s.phone||s.no_hp||'').trim();
      const class_name= String(s.kelas||s.class||s.nama_kelas||'').trim();
      if (!full_name || !nisn) { skipped++; continue; }

      try {
        const [ex] = await db.query('SELECT user_id FROM students WHERE nisn=?', [nisn]);
        if (ex) {
          const cl = classes.find(c => c.name.toLowerCase() === class_name.toLowerCase());
          await db.query('UPDATE students SET full_name=?,phone=?,class_id=? WHERE user_id=?',
            [full_name, phone, cl?Number(cl.id):null, Number(ex.user_id)]);
          updated++;
        } else {
          const username = nisn || full_name.toLowerCase().replace(/\s+/g,'.').substring(0,20);
          const hash = await argon2.hash('siswa12345');
          await db.query('INSERT IGNORE INTO users(username,password_hash) VALUES(?,?)', [username, hash]);
          const [u] = await db.query('SELECT id FROM users WHERE username=?', [username]);
          if (!u) { skipped++; continue; }
          const uid = Number(u.id);
          if (roleId) await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)',[uid,roleId]);
          const cl = classes.find(c => c.name.toLowerCase() === class_name.toLowerCase());
          await db.query('INSERT IGNORE INTO students(user_id,full_name,nisn,class_id,phone) VALUES(?,?,?,?,?)',
            [uid, full_name, nisn, cl?Number(cl.id):null, phone]);
          added++;
        }
      } catch(e) { skipped++; }
    }
    res.redirect(`/students?ok=sync&added=${added}&updated=${updated}&skipped=${skipped}`);
  } catch(e) { next(e); }
};

exports.importExcel = async (req, res, next) => {
  try {
    if (!req.file) return res.redirect('/students?err=nofile');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(req.file.buffer);
    const ws = wb.worksheets[0];
    const classes = await db.query('SELECT id, name FROM classes');
    const [roleRow] = await db.query("SELECT id FROM roles WHERE name='siswa'");
    const roleId = roleRow ? Number(roleRow.id) : null;

    let added = 0, skipped = 0, errors = [];
    const rows = [];
    ws.eachRow((row, i) => { if (i > 1) rows.push(row.values); }); // skip header

    for (const vals of rows) {
      const full_name = String(vals[1]||'').trim();
      const nisn      = String(vals[2]||'').trim();
      const username  = String(vals[3]||'').trim();
      const email     = String(vals[4]||'').trim() || null;
      const password  = String(vals[5]||'siswa12345').trim() || 'siswa12345';
      const class_name= String(vals[6]||'').trim();
      const phone     = String(vals[7]||'').trim();
      const address   = String(vals[8]||'').trim();

      if (!full_name || !nisn || !username) { skipped++; continue; }

      try {
        const cl = classes.find(c => c.name.toLowerCase() === class_name.toLowerCase());
        const hash = await argon2.hash(password);
        await db.query('INSERT INTO users(username,email,password_hash) VALUES(?,?,?)', [username, email, hash]);
        const [u] = await db.query('SELECT id FROM users WHERE username=?', [username]);
        const uid = Number(u.id);
        if (roleId) await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)', [uid, roleId]);
        await db.query('INSERT INTO students(user_id,full_name,nisn,class_id,phone,address) VALUES(?,?,?,?,?,?)',
          [uid, full_name, nisn, cl ? Number(cl.id) : null, phone, address]);
        added++;
      } catch(e) {
        if (e.code === 'ER_DUP_ENTRY') skipped++;
        else errors.push(full_name + ': ' + e.message);
      }
    }
    res.redirect(`/students?ok=import&added=${added}&skipped=${skipped}`);
  } catch(e) { next(e); }
};

// ── BULK SET PKL untuk ID yang dipilih ──
exports.bulkPklSelected = async (req, res, next) => {
  try {
    const { ids, action } = req.body;
    if (!ids) return res.redirect('/students?err=nosel');
    const idList = ids.split(',').map(Number).filter(n => n > 0);
    if (!idList.length) return res.redirect('/students?err=nosel');
    const val = action === 'disable' ? 0 : 1;
    await db.query(
      `UPDATE students SET is_pkl_eligible=? WHERE user_id IN (${idList.map(()=>'?').join(',')})`,
      [val, ...idList]
    );
    res.redirect(`/students?ok=pkl_set&count=${idList.length}&val=${val}`);
  } catch(e) { next(e); }
};
exports.togglePkl = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    await db.query(
      'UPDATE students SET is_pkl_eligible=IF(COALESCE(is_pkl_eligible,0)=1,0,1) WHERE user_id=?',
      [id]
    );
    res.redirect(req.headers.referer || '/students');
  } catch(e) { next(e); }
};

// ── BULK SET PKL ELIGIBLE berdasarkan grade ──
exports.bulkSetPkl = async (req, res, next) => {
  try {
    const { grades, action } = req.body; // grades = ['11','12'], action = 'enable'|'disable'
    const gradeList = [].concat(grades||[]).map(Number).filter(g=>g>0);
    if (!gradeList.length) return res.redirect('/students?err=nograde');
    const val = action === 'disable' ? 0 : 1;
    await db.query(
      `UPDATE students s JOIN classes c ON c.id=s.class_id SET s.is_pkl_eligible=? WHERE c.grade IN (${gradeList.map(()=>'?').join(',')})`,
      [val, ...gradeList]
    );
    const count = await db.query(
      `SELECT COUNT(*) total FROM students s JOIN classes c ON c.id=s.class_id WHERE c.grade IN (${gradeList.map(()=>'?').join(',')})`,
      gradeList
    );
    res.redirect(`/students?ok=pkl_set&count=${Number(count[0]?.total||0)}&val=${val}`);
  } catch(e) { next(e); }
};
