/**
 * sync-sdms.js — Jalankan: node scripts/sync-sdms.js
 * Sync data siswa, guru, kelas dari SDMS ke SIM-PKL
 */
require('dotenv').config();
const https  = require('https');
const db     = require('../src/config/database');
const argon2 = require('argon2');

const SDMS_API_URL    = process.env.SDMS_API_URL    || 'https://sdms.smkn1kras.sch.id';
const SDMS_SYNC_SECRET= process.env.SDMS_SYNC_SECRET|| 'SDMS_SYNC_SECRET_2026';

async function main() {
  console.log('[sync] Mulai sinkronisasi dari SDMS...');
  const url = `${SDMS_API_URL}/api/v1/public/sync/data?secret=${SDMS_SYNC_SECRET}`;

  // Fetch data
  const raw = await new Promise((resolve, reject) => {
    const r = https.get(url, { timeout: 15000 }, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => resolve(d));
    });
    r.on('error', reject);
    r.on('timeout', () => { r.destroy(); reject(new Error('Timeout')); });
  });

  const data = JSON.parse(raw);
  if (data.status !== 'success') throw new Error(data.message);

  const { guru=[], siswa=[], kelas=[] } = data.data;
  console.log(`[sync] API: ${siswa.length} siswa, ${guru.length} guru, ${kelas.length} kelas`);

  // 1. Upsert kelas
  const tingkatMap = { 'X':10,'XI':11,'XII':12 };
  for (const k of kelas) {
    const nama = String(k.nama||'').trim(); if (!nama) continue;
    const jurusan = String(k.jurusan||'').trim();
    let deptId = null;
    if (jurusan) {
      const [d] = await db.query('SELECT id FROM departments WHERE name=?', [jurusan]);
      if (d) { deptId = Number(d.id); }
      else {
        await db.query('INSERT IGNORE INTO departments(code,name) VALUES(?,?)',
          [jurusan.substring(0,10).toUpperCase().replace(/\s+/g,''), jurusan]);
        const [nd] = await db.query('SELECT id FROM departments WHERE name=?', [jurusan]);
        if (nd) deptId = Number(nd.id);
      }
    }
    const t = String(k.tingkat||'');
    const grade = tingkatMap[t.toUpperCase()] || parseInt(t) || 0;
    await db.query('INSERT IGNORE INTO classes(name,department_id,grade) VALUES(?,?,?)',
      [nama, deptId, grade]);
  }
  const classCache = await db.query('SELECT id, name FROM classes');
  console.log(`[sync] Kelas: ${classCache.length} tersedia`);

  // Fix department_id yang NULL — mapping singkatan ke nama dept
  const deptMap = {
    // Dari data departments yang ada + mapping singkatan kelas
    'KULINER':  'Kuliner',
    'TKR':      'Teknik Kendaraan Ringan',
    'TKJ':      'Teknik Komputer dan Jaringan',
    'TPTUP':    'Teknik Pemanasan, Tata Udara, dan Pendinginan',
    'RPL':      'Rekayasa Perangkat Lunak',
    'TKI':      'Teknik Instalasi Tenaga Listrik',
    'AKT':      'Akuntansi',
    'TBSM':     'Teknik Bisnis Sepeda Motor',
    'TSM':      'Teknik Sepeda Motor',
    'TITL':     'Teknik Instalasi Tenaga Listrik',
    'TP':       'Teknik Pemesinan',
    'MM':       'Multimedia',
    'TKP':      'Teknik Konstruksi dan Properti',
    'DKV':      'Desain Komunikasi Visual',
    'APHP':     'Agribisnis Pengolahan Hasil Pertanian',
    'ATPH':     'Agribisnis Tanaman Pangan dan Hortikultura',
  };

  const nullDept = await db.query('SELECT id, name FROM classes WHERE department_id IS NULL');
  let fixedCount = 0;
  for (const c of nullDept) {
    // Ekstrak singkatan jurusan dari nama kelas: "XI TKJ 1" -> "TKJ"
    const parts = c.name.trim().split(' ');
    if (parts.length < 2) continue;
    const tingkatPat = /^(X|XI|XII)$/i;
    const nomorPat   = /^\d+$/;
    const middle = parts.filter((p,i) => i > 0 && !tingkatPat.test(p) && !nomorPat.test(p));
    if (!middle.length) continue;
    const singkatan = middle.join(' ').toUpperCase();

    // Cari nama dept — coba dari map dulu, lalu cari di DB by name LIKE
    let deptId = null;
    const fullName = deptMap[singkatan];
    if (fullName) {
      const [d] = await db.query('SELECT id FROM departments WHERE name=?', [fullName]);
      if (d) deptId = Number(d.id);
      else {
        // Buat department baru
        const code = singkatan.substring(0,10);
        await db.query('INSERT IGNORE INTO departments(code,name) VALUES(?,?)', [code, fullName]);
        const [nd] = await db.query('SELECT id FROM departments WHERE name=?', [fullName]);
        if (nd) deptId = Number(nd.id);
      }
    } else {
      // Coba LIKE search
      const [d] = await db.query('SELECT id FROM departments WHERE name LIKE ?', [`%${singkatan}%`]);
      if (d) {
        deptId = Number(d.id);
      } else {
        // Buat baru dengan nama singkatan
        const code = singkatan.substring(0,10);
        await db.query('INSERT IGNORE INTO departments(code,name) VALUES(?,?)', [code, singkatan]);
        const [nd] = await db.query('SELECT id FROM departments WHERE name=?', [singkatan]);
        if (nd) deptId = Number(nd.id);
      }
    }
    if (deptId) {
      await db.query('UPDATE classes SET department_id=? WHERE id=?', [deptId, Number(c.id)]);
      fixedCount++;
    }
  }
  console.log(`[sync] Fix dept: ${fixedCount}/${nullDept.length} kelas diperbarui`);

  // Reset password semua siswa yang sudah ada ke NISN mereka
  console.log('[sync] Reset password siswa ke NISN...');
  const allSiswa = await db.query('SELECT user_id, nisn FROM students WHERE nisn IS NOT NULL AND nisn != ""');
  let pwReset = 0;
  for (const s of allSiswa) {
    try {
      const hash = await argon2.hash(s.nisn);
      await db.query('UPDATE users SET password_hash=? WHERE id=?', [hash, Number(s.user_id)]);
      pwReset++;
    } catch(e) {}
  }
  console.log(`[sync] Password reset: ${pwReset} siswa`);

  // 2. Prepare
  const [sRole] = await db.query("SELECT id FROM roles WHERE name='siswa'");
  const [gRole] = await db.query("SELECT id FROM roles WHERE name='guru_pembimbing'");
  const gHash   = await argon2.hash('guru12345');

  // 3. Siswa — password = NISN masing-masing (hash per siswa baru)
  let sa=0, su=0, ss=0;
  for (const s of siswa) {
    const nama   = String(s.nama||s.namaLengkap||'').trim();
    const nisn   = String(s.nisn||'').trim();
    const nis    = String(s.nis||'').trim();
    const kn     = String(s.kelasNama||'').trim();
    const phone  = String(s.noTelp||s.no_hp||'').trim();
    const alamat = String(s.alamat||'').trim();
    const user   = nisn||nis||nama.toLowerCase().replace(/\s+/g,'.').substring(0,20);
    if (!nama || (!nisn && !nis)) { ss++; continue; }
    const key   = nisn||nis;
    const cl    = classCache.find(c => c.name === kn);
    const clId  = cl ? Number(cl.id) : null;
    const [ex]  = await db.query('SELECT user_id FROM students WHERE nisn=?', [key]);
    if (ex) {
      const pklEligible = cl && [11,12].includes(cl.grade) ? 1 : 0;
      await db.query('UPDATE students SET full_name=?,phone=?,address=?,class_id=?,is_pkl_eligible=? WHERE user_id=?',
        [nama, phone, alamat, clId, pklEligible, Number(ex.user_id)]);
      su++;
    } else {
      try {
        const pklEligible = cl && [11,12].includes(cl.grade) ? 1 : 0;
        // Password = NISN siswa agar bisa login dengan NISN/NISN
        const sHash = await argon2.hash(key);
        await db.query('INSERT IGNORE INTO users(username,password_hash) VALUES(?,?)', [user, sHash]);
        const [u] = await db.query('SELECT id FROM users WHERE username=?', [user]);
        if (!u) { ss++; continue; }
        const uid = Number(u.id);
        if (sRole) await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)', [uid, Number(sRole.id)]);
        await db.query('INSERT IGNORE INTO students(user_id,full_name,nisn,class_id,phone,address,is_pkl_eligible) VALUES(?,?,?,?,?,?,?)',
          [uid, nama, key, clId, phone, alamat, pklEligible]);
        sa++;
      } catch(e) { ss++; }
    }
  }
  console.log(`[sync] Siswa: +${sa} baru, ${su} update, ${ss} skip`);

  // 4. Guru
  let ga=0, gu=0;
  for (const g of guru) {
    const nama  = String(g.nama||g.namaLengkap||'').trim();
    const nip   = String(g.nip||'').trim();
    const email = String(g.email||'').trim() || null;
    const phone = String(g.noTelepon||g.no_hp||'').trim();
    const user  = nip||nama.toLowerCase().replace(/\s+/g,'.').substring(0,20);
    if (!nama) continue;
    const [ex] = await db.query('SELECT user_id FROM teachers WHERE employee_number=? OR full_name=?', [nip, nama]);
    if (ex) {
      await db.query('UPDATE teachers SET full_name=?,employee_number=?,phone=? WHERE user_id=?',
        [nama, nip, phone, Number(ex.user_id)]);
      if (email) await db.query('UPDATE users SET email=? WHERE id=?', [email, Number(ex.user_id)]);
      gu++;
    } else {
      try {
        await db.query('INSERT IGNORE INTO users(username,email,password_hash) VALUES(?,?,?)', [user, email, gHash]);
        const [u] = await db.query('SELECT id FROM users WHERE username=?', [user]);
        if (!u) continue;
        const uid = Number(u.id);
        if (gRole) await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)', [uid, Number(gRole.id)]);
        await db.query('INSERT IGNORE INTO teachers(user_id,full_name,employee_number,phone) VALUES(?,?,?,?)',
          [uid, nama, nip, phone]);
        ga++;
      } catch(e) {}
    }
  }
  console.log(`[sync] Guru: +${ga} baru, ${gu} update`);

  // 5. Hasil akhir
  const [sc] = await db.query('SELECT COUNT(*) t FROM students');
  const [gc] = await db.query('SELECT COUNT(*) t FROM teachers');
  const [wc] = await db.query('SELECT COUNT(*) t FROM students WHERE class_id IS NOT NULL');
  console.log(`\n✓ SELESAI`);
  console.log(`  Siswa: ${Number(sc.t)} (${Number(wc.t)} punya kelas)`);
  console.log(`  Guru:  ${Number(gc.t)}`);
  process.exit(0);
}

main().catch(e => { console.error('[sync] ERROR:', e.message); process.exit(1); });
