require('dotenv').config();
const db     = require('../config/database');
const argon2 = require('argon2');

const SDMS_API_URL       = process.env.SDMS_API_URL       || 'https://sdms.smkn1kras.sch.id';
const SDMS_SYNC_SECRET   = process.env.SDMS_SYNC_SECRET   || 'SDMS_SYNC_SECRET_2026';
const SDMS_DB_NAME       = process.env.SDMS_DB_NAME       || 'sdms_master';
const PKL_WEBHOOK_SECRET = process.env.PKL_WEBHOOK_SECRET || 'pkl_webhook_secret_2026';

exports.SDMS_API_URL       = SDMS_API_URL;
exports.SDMS_SYNC_SECRET   = SDMS_SYNC_SECRET;
exports.PKL_WEBHOOK_SECRET = PKL_WEBHOOK_SECRET;

async function getRoleId(name) {
  const [row] = await db.query('SELECT id FROM roles WHERE name=?', [name]);
  return row ? Number(row.id) : null;
}

async function upsertSiswa(s, roleId, classes, defaultHash) {
  const full_name = String(s.nama || s.namaLengkap || '').trim();
  const nisn      = String(s.nisn || '').trim();
  const nis       = String(s.nis  || '').trim();
  const phone     = String(s.noTelp || s.no_hp || '').trim();
  const address   = String(s.alamat || '').trim();
  const kelasNama = String(s.kelasNama || '').trim();
  const username  = nisn || nis || full_name.toLowerCase().replace(/\s+/g, '.').substring(0, 20);

  if (!full_name || (!nisn && !nis)) return { action: 'skip' };

  const cl      = classes.find(c => c.name.toLowerCase() === kelasNama.toLowerCase());
  const classId = cl ? Number(cl.id) : null;
  const key     = nisn || ('NIS_' + nis);

  const [ex] = await db.query('SELECT user_id FROM students WHERE nisn=?', [key]);
  if (ex) {
    await db.query('UPDATE students SET full_name=?,phone=?,address=?,class_id=? WHERE user_id=?',
      [full_name, phone, address, classId, Number(ex.user_id)]);
    return { action: 'updated' };
  }

  try {
    const hash = defaultHash || await argon2.hash('siswa12345');
    await db.query('INSERT IGNORE INTO users(username,password_hash) VALUES(?,?)', [username, hash]);
    const [u] = await db.query('SELECT id FROM users WHERE username=?', [username]);
    if (!u) return { action: 'skip' };
    const uid = Number(u.id);
    if (roleId) await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)', [uid, roleId]);
    await db.query('INSERT IGNORE INTO students(user_id,full_name,nisn,class_id,phone,address) VALUES(?,?,?,?,?,?)',
      [uid, full_name, key, classId, phone, address]);
    return { action: 'added' };
  } catch(e) {
    return { action: 'skip' };
  }
}

async function upsertGuru(g, roleId, defaultHash) {
  const full_name = String(g.nama || g.namaLengkap || '').trim();
  const nip       = String(g.nip  || '').trim();
  const email     = String(g.email || '').trim() || null;
  const phone     = String(g.noTelepon || g.no_hp || '').trim();
  const username  = nip || full_name.toLowerCase().replace(/\s+/g, '.').substring(0, 20);

  if (!full_name) return { action: 'skip' };

  const [ex] = await db.query('SELECT user_id FROM teachers WHERE employee_number=? OR full_name=?', [nip, full_name]);
  if (ex) {
    await db.query('UPDATE teachers SET full_name=?,employee_number=?,phone=? WHERE user_id=?',
      [full_name, nip, phone, Number(ex.user_id)]);
    if (email) await db.query('UPDATE users SET email=? WHERE id=?', [email, Number(ex.user_id)]);
    return { action: 'updated' };
  }

  try {
    const hash = defaultHash || await argon2.hash('guru12345');
    await db.query('INSERT IGNORE INTO users(username,email,password_hash) VALUES(?,?,?)', [username, email, hash]);
    const [u] = await db.query('SELECT id FROM users WHERE username=?', [username]);
    if (!u) return { action: 'skip' };
    const uid = Number(u.id);
    if (roleId) await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)', [uid, roleId]);
    await db.query('INSERT IGNORE INTO teachers(user_id,full_name,employee_number,phone) VALUES(?,?,?,?)',
      [uid, full_name, nip, phone]);
    return { action: 'added' };
  } catch(e) {
    return { action: 'skip' };
  }
}

function countResults(results) {
  return results.reduce((acc, r) => {
    acc[r.action] = (acc[r.action] || 0) + 1;
    return acc;
  }, { added: 0, updated: 0, skip: 0 });
}

async function _upsertKelas(kelasList) {
  for (const k of kelasList) {
    const nama = String(k.nama || '').trim();
    if (!nama) continue;
    const jurusan = String(k.jurusan || '').trim();
    let deptId = null;
    if (jurusan) {
      const [d] = await db.query('SELECT id FROM departments WHERE name=?', [jurusan]);
      if (d) {
        deptId = Number(d.id);
      } else {
        await db.query('INSERT IGNORE INTO departments(code,name) VALUES(?,?)',
          [jurusan.substring(0,10).toUpperCase().replace(/\s+/g,''), jurusan]);
        const [nd] = await db.query('SELECT id FROM departments WHERE name=?', [jurusan]);
        if (nd) deptId = Number(nd.id);
      }
    }
    await db.query('INSERT IGNORE INTO classes(name,department_id,grade) VALUES(?,?,?)',
      [nama, deptId, Number(k.tingkat || 0)]);
  }
}

// ════════════════════════════════════════
// A. PULL API
// ════════════════════════════════════════
exports.pullFromAPI = async () => {
  const https = require('https');
  const url = `${SDMS_API_URL}/api/v1/public/sync/data?secret=${SDMS_SYNC_SECRET}`;

  const data = await new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 8000 }, res => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); }
        catch(e) { reject(new Error('Response bukan JSON')); }
      });
    });
    req.on('error', e => reject(new Error('Koneksi SDMS gagal: ' + e.message)));
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout 8 detik')); });
  });

  if (data.status !== 'success') throw new Error(data.message || 'SDMS API error');

  const { guru: guruList = [], siswa: siswaList = [], kelas: kelasList = [] } = data.data;

  await _upsertKelas(kelasList);
  const classes     = await db.query('SELECT id, name FROM classes');
  const siswaRoleId = await getRoleId('siswa');
  const guruRoleId  = await getRoleId('guru_pembimbing');

  // Hash sekali untuk semua — hemat ~2 menit
  const [siswaHash, guruHash] = await Promise.all([
    argon2.hash('siswa12345'),
    argon2.hash('guru12345'),
  ]);

  const siswaResults = await Promise.all(siswaList.map(s => upsertSiswa(s, siswaRoleId, classes, siswaHash)));
  const guruResults  = await Promise.all(guruList.map(g => upsertGuru(g, guruRoleId, guruHash)));

  return {
    source: 'api',
    siswa: countResults(siswaResults),
    guru:  countResults(guruResults),
    summary: data.summary,
  };
};

// ════════════════════════════════════════
// B. DIRECT DB (hanya jika 1 VPS)
// ════════════════════════════════════════
exports.pullFromDirectDB = async () => {
  const mariadb = require('mariadb');
  const sdmsPool = mariadb.createPool({
    host: '127.0.0.1', port: 3306,
    user:     process.env.SDMS_DB_USER     || 'root',
    password: process.env.SDMS_DB_PASSWORD || 'kediri123',
    database: SDMS_DB_NAME,
    connectionLimit: 3, acquireTimeout: 5000, connectTimeout: 4000,
  });

  let conn;
  try {
    conn = await sdmsPool.getConnection();
    const tables     = await conn.query('SHOW TABLES');
    const tableNames = tables.map(t => Object.values(t)[0]);
    const guruTable  = tableNames.includes('guru')  ? 'guru'  : 'gurus';
    const siswaTable = tableNames.includes('siswa') ? 'siswa' : 'siswas';
    const kelasTable = tableNames.includes('kelas') ? 'kelas' : 'kelas';
    const skTable    = tableNames.includes('siswa_kelas') ? 'siswa_kelas' : null;

    const [guruList, siswaList, kelasList] = await Promise.all([
      conn.query(`SELECT g.nip, g.nama, g.email, g.no_hp FROM \`${guruTable}\` g LIMIT 500`),
      skTable
        ? conn.query(`SELECT s.nisn, s.nis, s.nama, s.no_hp, s.alamat, k.nama kelas_nama
            FROM \`${siswaTable}\` s
            LEFT JOIN \`${skTable}\` sk ON sk.siswa_id=s.id
            LEFT JOIN \`${kelasTable}\` k ON k.id=sk.kelas_id LIMIT 2000`)
        : conn.query(`SELECT s.nisn, s.nis, s.nama, s.no_hp, s.alamat FROM \`${siswaTable}\` s LIMIT 2000`),
      conn.query(`SELECT k.nama, k.tingkat FROM \`${kelasTable}\` k`),
    ]);

    const guru  = guruList.map(g  => ({ nip: g.nip, nama: g.nama, email: g.email, noTelepon: g.no_hp }));
    const siswa = siswaList.map(s => ({ nisn: s.nisn, nis: s.nis, nama: s.nama, noTelp: s.no_hp, alamat: s.alamat, kelasNama: s.kelas_nama||'' }));
    const kelas = kelasList.map(k => ({ nama: k.nama, tingkat: k.tingkat }));

    await _upsertKelas(kelas);
    const classes     = await db.query('SELECT id, name FROM classes');
    const siswaRoleId = await getRoleId('siswa');
    const guruRoleId  = await getRoleId('guru_pembimbing');
    const [siswaHash, guruHash] = await Promise.all([argon2.hash('siswa12345'), argon2.hash('guru12345')]);

    const sr = await Promise.all(siswa.map(s => upsertSiswa(s, siswaRoleId, classes, siswaHash)));
    const gr = await Promise.all(guru.map(g => upsertGuru(g, guruRoleId, guruHash)));

    return { source: 'direct_db', siswa: countResults(sr), guru: countResults(gr) };
  } catch(e) {
    throw e;
  } finally {
    if (conn) conn.release();
    await sdmsPool.end().catch(() => {});
  }
};

// ════════════════════════════════════════
// C. WEBHOOK HANDLER
// ════════════════════════════════════════
exports.handleWebhook = async (event, payload) => {
  const classes     = await db.query('SELECT id, name FROM classes');
  const siswaRoleId = await getRoleId('siswa');
  const guruRoleId  = await getRoleId('guru_pembimbing');
  const p = payload || {};

  if (event === 'bulk.sync') {
    const siswaList = p.siswa || p.students || [];
    const guruList  = p.guru  || p.teachers || [];
    const kelasList = p.kelas || p.classes  || [];
    if (kelasList.length) await _upsertKelas(kelasList);
    const freshClasses = await db.query('SELECT id, name FROM classes');
    const [siswaHash, guruHash] = await Promise.all([argon2.hash('siswa12345'), argon2.hash('guru12345')]);
    const sr = await Promise.all(siswaList.map(s => upsertSiswa(s, siswaRoleId, freshClasses, siswaHash)));
    const gr = await Promise.all(guruList.map(g => upsertGuru(g, guruRoleId, guruHash)));
    return { event, siswa: countResults(sr), guru: countResults(gr) };
  }

  if (event === 'siswa.created' || event === 'siswa.updated') {
    return { event, result: await upsertSiswa(p, siswaRoleId, classes) };
  }
  if (event === 'siswa.deleted') {
    const nisn = p.nisn || p.NISN;
    if (nisn) {
      const [ex] = await db.query('SELECT user_id FROM students WHERE nisn=?', [nisn]);
      if (ex) await db.query('DELETE FROM users WHERE id=?', [Number(ex.user_id)]);
    }
    return { event, result: 'deleted' };
  }
  if (event === 'guru.created' || event === 'guru.updated') {
    return { event, result: await upsertGuru(p, guruRoleId) };
  }
  if (event === 'guru.deleted') {
    const nip = p.nip || p.NIP;
    if (nip) {
      const [ex] = await db.query('SELECT user_id FROM teachers WHERE employee_number=?', [nip]);
      if (ex) await db.query('DELETE FROM users WHERE id=?', [Number(ex.user_id)]);
    }
    return { event, result: 'deleted' };
  }
  if (event === 'kelas.created' || event === 'kelas.updated') {
    await _upsertKelas([p]);
    return { event, result: 'upserted' };
  }

  return { event, result: 'ignored' };
};
