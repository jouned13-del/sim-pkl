'use strict';
require('dotenv').config();
const crypto = require('crypto');
const db     = require('../config/database');

const SDMS_SECRET    = process.env.PKL_WEBHOOK_SECRET || 'pkl_webhook_secret_smkn1kras_2026';
const SDMS_API_URL   = process.env.SDMS_API_URL       || 'https://sdms.smkn1kras.sch.id';
const SDMS_SYNC_SECRET = process.env.SDMS_SYNC_SECRET || 'SDMS_SYNC_SECRET_2026';

const log  = m => console.log(`[SDMS-PKL] ${new Date().toISOString().slice(11,19)} ${m}`);
const warn = m => console.warn(`[SDMS-PKL] ⚠ ${m}`);

// ── Log ke sync_logs ──
async function logSync(method, status, detail) {
  try {
    await db.query('INSERT INTO sync_logs(method,status,detail) VALUES(?,?,?)',
      [method, status, JSON.stringify(detail)]);
  } catch(e) {}
}

// ════════════════════════════════════════
// HALAMAN STATUS
// ════════════════════════════════════════
exports.showPage = async (req, res, next) => {
  try {
    const logs = await db.query('SELECT * FROM sync_logs ORDER BY created_at DESC LIMIT 20');
    const [sCount]     = await db.query('SELECT COUNT(*) total FROM students');
    const [gCount]     = await db.query('SELECT COUNT(*) total FROM teachers');
    const [sWithClass] = await db.query('SELECT COUNT(*) total FROM students WHERE class_id IS NOT NULL');
    const lastOk = logs.find(l => l.status === 'success');
    res.render('sync/index', {
      title: 'Sinkronisasi SDMS',
      logs: logs.map(l => ({ ...l, id: Number(l.id) })),
      sdmsUrl: SDMS_API_URL,
      webhookUrl: (process.env.APP_URL || 'https://pkl.smkn1kras.sch.id') + '/api/webhooks/sdms',
      webhookSecret: SDMS_SECRET,
      sCount:     Number(sCount.total),
      gCount:     Number(gCount.total),
      sWithClass: Number(sWithClass.total),
      lastOk,
      query: req.query,
    });
  } catch(e) { next(e); }
};

// ════════════════════════════════════════
// MIDDLEWARE VERIFIKASI SDMS
// (sama persis dengan CBT/eJournal)
// ════════════════════════════════════════
exports.verifySDMS = (req, res, next) => {
  // Metode 1: HMAC-SHA256
  const signature = req.headers['x-api-signature'];
  if (signature) {
    try {
      const expected = crypto.createHmac('sha256', SDMS_SECRET)
        .update(JSON.stringify(req.body)).digest('hex');
      const a = Buffer.from(signature, 'hex');
      const b = Buffer.from(expected,  'hex');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
    } catch(e) {}
    return res.status(401).json({ received: false, message: 'Unauthorized' });
  }
  // Metode 2: Plain secret (fallback)
  const plain = req.headers['x-sdms-secret'];
  if (plain && plain === SDMS_SECRET) return next();

  return res.status(401).json({ received: false, message: 'Unauthorized' });
};

// ════════════════════════════════════════
// WEBHOOK HANDLER — POST /api/webhooks/sdms
// (pola CBT: balas 200 dulu, proses background)
// ════════════════════════════════════════
exports.receiveWebhook = async (req, res) => {
  const { event, payload } = req.body;
  if (!event || !payload) {
    return res.status(400).json({ received: false, message: 'event dan payload wajib ada' });
  }

  // Log sample data untuk debug
  if (event === 'bulk.sync' && payload.siswa?.length) {
    const sample = payload.siswa[0];
    log(`Webhook bulk.sync sample siswa: ${JSON.stringify({nama:sample.nama,nisn:sample.nisn,kelasNama:sample.kelasNama,kelas_nama:sample.kelas_nama})}`);
  }

  log(`Event: ${event} | ${payload?.nama || payload?.id || (payload?.siswa?.length + ' siswa') || ''}`);

  // Balas 200 DULU agar SDMS tidak timeout
  res.json({ received: true, event });

  // Proses di background
  setImmediate(async () => {
    try {
      await processEvent(event, payload);
      await logSync('webhook_receive', 'success', { event, nama: payload?.nama || payload?.id });
    } catch(e) {
      warn(`Error proses ${event}: ${e.message}`);
      await logSync('webhook_receive', 'error', { event, error: e.message });
    }
  });
};

// ════════════════════════════════════════
// PULL API — POST /sync/pull-api
// ════════════════════════════════════════
exports.pullAPI = async (req, res, next) => {
  // Langsung redirect — proses di background
  res.redirect('/sync?ok=processing');

  // Pakai setTimeout agar response benar-benar terkirim dulu
  setTimeout(async () => {
    try {
      const https = require('https');
      const url = `${SDMS_API_URL}/api/v1/public/sync/data?secret=${SDMS_SYNC_SECRET}`;

      const data = await new Promise((resolve, reject) => {
        const r = https.get(url, { timeout: 15000 }, resp => {
          let raw = '';
          resp.on('data', c => raw += c);
          resp.on('end', () => {
            try { resolve(JSON.parse(raw)); }
            catch(e) { reject(new Error('Response bukan JSON')); }
          });
        });
        r.on('error', e => reject(new Error('Koneksi SDMS gagal: ' + e.message)));
        r.on('timeout', () => { r.destroy(); reject(new Error('Timeout')); });
      });

      if (data.status !== 'success') throw new Error(data.message || 'SDMS error');

      const { guru=[], siswa=[], kelas=[] } = data.data;
      log(`Pull API: ${siswa.length} siswa, ${guru.length} guru, ${kelas.length} kelas`);

      // Kelas dulu
      for (const k of kelas) await upsertKelas(k);

      // Cache kelas + hash sekali
      const classCache  = await db.query('SELECT id, name FROM classes');
      const argon2      = require('argon2');
      const siswaHash   = await argon2.hash('siswa12345');
      const guruHash    = await argon2.hash('guru12345');
      const [siswaRole] = await db.query("SELECT id FROM roles WHERE name='siswa'");
      const [guruRole]  = await db.query("SELECT id FROM roles WHERE name='guru_pembimbing'");

      let siswaAdded=0, siswaUpdated=0, guruAdded=0, guruUpdated=0;
      for (const s of siswa) {
        const r = await upsertSiswaFast(s, siswaRole, classCache, siswaHash);
        if(r==='added') siswaAdded++; else if(r==='updated') siswaUpdated++;
      }
      for (const g of guru) {
        const r = await upsertGuruFast(g, guruRole, guruHash);
        if(r==='added') guruAdded++; else if(r==='updated') guruUpdated++;
      }

      log(`Pull API selesai: +${siswaAdded} siswa (${siswaUpdated} update), +${guruAdded} guru`);
      await logSync('pull_api', 'success', {
        siswa:{added:siswaAdded,updated:siswaUpdated},
        guru:{added:guruAdded,updated:guruUpdated},
        total_siswa: siswa.length, total_guru: guru.length
      });
    } catch(e) {
      warn(`Pull API error: ${e.message}`);
      await logSync('pull_api', 'error', { error: e.message });
    }
  }, 100); // 100ms delay agar response terkirim dulu
};

exports.pullDB = async (req, res) => {
  res.redirect('/sync?err=' + encodeURIComponent('Direct DB tidak tersedia — SDMS di VPS berbeda'));
};

exports.registerWebhook = async (req, res, next) => {
  try {
    const axios = require('axios');
    const webhookUrl = (process.env.APP_URL||'https://pkl.smkn1kras.sch.id') + '/api/webhooks/sdms';
    const { sdms_user, sdms_pass } = req.body;

    const loginResp = await axios.post(`${SDMS_API_URL}/api/v1/auth/login`,
      { username: sdms_user, password: sdms_pass }, { timeout: 10000 });
    const token = loginResp.data?.data?.accessToken || loginResp.data?.token;
    if (!token) throw new Error('Login SDMS gagal');

    const regResp = await axios.post(`${SDMS_API_URL}/api/v1/apihub/clients`, {
      name: 'SIM-PKL SMKN 1 Kras',
      webhook_url: webhookUrl,
      events: ['siswa.created','siswa.updated','siswa.deleted','guru.created','guru.updated','guru.deleted','bulk.sync'],
      description: 'Sinkronisasi otomatis ke SIM-PKL',
    }, { headers: { Authorization: 'Bearer ' + token }, timeout: 10000 });

    const c = regResp.data?.data?.client || regResp.data?.data || {};
    if (c.api_secret) {
      await db.query('INSERT INTO system_settings(setting_key,setting_value) VALUES(?,?) ON DUPLICATE KEY UPDATE setting_value=?',
        ['sdms_webhook_api_secret', c.api_secret, c.api_secret]);
    }
    await logSync('webhook_register', 'success', { webhook_url: webhookUrl });
    res.redirect('/sync?ok=webhook&url=' + encodeURIComponent(webhookUrl));
  } catch(e) {
    const msg = e.response?.data?.message || e.message;
    await logSync('webhook_register', 'error', { error: msg });
    res.redirect('/sync?err=' + encodeURIComponent(msg));
  }
};

// ════════════════════════════════════════
// PROSES EVENT
// ════════════════════════════════════════
async function processEvent(event, payload) {
  switch(event) {
    case 'siswa.created':
    case 'siswa.updated': await upsertSiswa(payload); break;
    case 'siswa.deleted': await deleteSiswa(payload); break;
    case 'guru.created':
    case 'guru.updated':  await upsertGuru(payload);  break;
    case 'guru.deleted':  await deleteGuru(payload);  break;
    case 'kelas.created':
    case 'kelas.updated': await upsertKelas(payload); break;
    case 'bulk.sync': {
      const { siswa=[], guru=[], kelas=[] } = payload;

      // 1. Upsert kelas dulu
      for (const k of kelas) await upsertKelas(k);

      // 2. Load cache kelas & hash sekali
      const classCache  = await db.query('SELECT id, name FROM classes');
      const argon2      = require('argon2');
      const siswaHash   = await argon2.hash('siswa12345');
      const guruHash    = await argon2.hash('guru12345');
      const [siswaRole] = await db.query("SELECT id FROM roles WHERE name='siswa'");
      const [guruRole]  = await db.query("SELECT id FROM roles WHERE name='guru_pembimbing'");

      // 3. Batch upsert siswa — hash + kelas cache siap
      let siswaAdded=0, siswaUpdated=0;
      for (const s of siswa) {
        const r = await upsertSiswaFast(s, siswaRole, classCache, siswaHash);
        if(r==='added') siswaAdded++; else if(r==='updated') siswaUpdated++;
      }

      // 4. Batch upsert guru
      let guruAdded=0, guruUpdated=0;
      for (const g of guru) {
        const r = await upsertGuruFast(g, guruRole, guruHash);
        if(r==='added') guruAdded++; else if(r==='updated') guruUpdated++;
      }

      log(`Bulk sync selesai: +${siswaAdded} siswa (${siswaUpdated} update), +${guruAdded} guru (${guruUpdated} update)`);

      // 5. Update kelas siswa yang sudah ada tapi belum ter-link (SQL massal)
      await db.query(`
        UPDATE students s
        JOIN classes c ON c.name = (
          SELECT kelasNama FROM (
            SELECT s2.user_id, c2.name kelasNama
            FROM students s2
            JOIN classes c2 ON c2.id IS NOT NULL
          ) t WHERE t.user_id = s.user_id LIMIT 1
        ) SET s.class_id = c.id
        WHERE s.class_id IS NULL
      `).catch(()=>{}); // silent fail jika query tidak support

      break;
    }
    case 'ping': log('Ping dari SDMS ✓'); break;
    default: log(`Event diabaikan: ${event}`);
  }
}

// ── Fast upsert siswa dengan cache kelas & hash pre-computed ──
async function upsertSiswaFast(s, role, classCache, hash) {
  const nama     = String(s.nama || s.namaLengkap || '').trim();
  const nisn     = String(s.nisn || '').trim();
  const nis      = String(s.nis  || '').trim();
  const phone    = String(s.noTelp || s.no_hp || '').trim();
  const address  = String(s.alamat || '').trim();
  const kelasNama= String(s.kelasNama || s.kelas_nama || s.kelas?.nama || '').trim();
  const username = nisn || nis || nama.toLowerCase().replace(/\s+/g,'.').substring(0,20);
  if (!nama || (!nisn && !nis)) return 'skip';

  const key     = nisn || nis;
  const cl      = classCache.find(c => c.name === kelasNama);
  const classId = cl ? Number(cl.id) : null;

  const [ex] = await db.query('SELECT user_id FROM students WHERE nisn=?', [key]);
  if (ex) {
    await db.query('UPDATE students SET full_name=?,phone=?,address=?,class_id=? WHERE user_id=?',
      [nama, phone, address, classId, Number(ex.user_id)]);
    return 'updated';
  }
  try {
    await db.query('INSERT IGNORE INTO users(username,password_hash) VALUES(?,?)', [username, hash]);
    const [u] = await db.query('SELECT id FROM users WHERE username=?', [username]);
    if (!u) return 'skip';
    const uid = Number(u.id);
    if (role) await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)', [uid, Number(role.id)]);
    await db.query('INSERT IGNORE INTO students(user_id,full_name,nisn,class_id,phone,address) VALUES(?,?,?,?,?,?)',
      [uid, nama, key, classId, phone, address]);
    return 'added';
  } catch(e) { return 'skip'; }
}

// ── Fast upsert guru dengan hash pre-computed ──
async function upsertGuruFast(g, role, hash) {
  const nama  = String(g.nama || g.namaLengkap || '').trim();
  const nip   = String(g.nip  || '').trim();
  const email = String(g.email || '').trim() || null;
  const phone = String(g.noTelepon || g.no_hp || '').trim();
  const username = nip || nama.toLowerCase().replace(/\s+/g,'.').substring(0,20);
  if (!nama) return 'skip';

  const [ex] = await db.query('SELECT user_id FROM teachers WHERE employee_number=? OR full_name=?', [nip, nama]);
  if (ex) {
    await db.query('UPDATE teachers SET full_name=?,employee_number=?,phone=? WHERE user_id=?',
      [nama, nip, phone, Number(ex.user_id)]);
    if (email) await db.query('UPDATE users SET email=? WHERE id=?', [email, Number(ex.user_id)]);
    return 'updated';
  }
  try {
    await db.query('INSERT IGNORE INTO users(username,email,password_hash) VALUES(?,?,?)', [username, email, hash]);
    const [u] = await db.query('SELECT id FROM users WHERE username=?', [username]);
    if (!u) return 'skip';
    const uid = Number(u.id);
    if (role) await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)', [uid, Number(role.id)]);
    await db.query('INSERT IGNORE INTO teachers(user_id,full_name,employee_number,phone) VALUES(?,?,?,?)',
      [uid, nama, nip, phone]);
    return 'added';
  } catch(e) { return 'skip'; }
}

// ════════════════════════════════════════
// UPSERT SISWA (single event)
// ════════════════════════════════════════
async function upsertSiswa(s) {
  const nama    = String(s.nama || s.namaLengkap || '').trim();
  const nisn    = String(s.nisn || '').trim();
  const nis     = String(s.nis  || '').trim();
  const phone   = String(s.noTelp || s.no_hp || '').trim();
  const address = String(s.alamat || '').trim();
  const kelas   = String(s.kelasNama || s.kelas_nama || s.kelas?.nama || '').trim();
  const username = nisn || nis || nama.toLowerCase().replace(/\s+/g,'.').substring(0,20);

  if (!nama || (!nisn && !nis)) return 'skip';

  // Cek apakah sudah ada
  const key = nisn || nis;
  const [ex] = await db.query('SELECT user_id FROM students WHERE nisn=?', [key]);
  if (ex) {
    // Update data saja
    const cl = kelas ? await db.query('SELECT id FROM classes WHERE name=? LIMIT 1', [kelas]) : [];
    await db.query('UPDATE students SET full_name=?,phone=?,address=?,class_id=? WHERE user_id=?',
      [nama, phone, address, cl[0] ? Number(cl[0].id) : null, Number(ex.user_id)]);
    return 'updated';
  }

  // Insert baru — gunakan nisn sebagai password default (mudah diingat siswa)
  const argon2 = require('argon2');
  const hash = await argon2.hash(nisn || nis || 'siswa12345');
  try {
    await db.query('INSERT IGNORE INTO users(username,password_hash) VALUES(?,?)', [username, hash]);
    const [u] = await db.query('SELECT id FROM users WHERE username=?', [username]);
    if (!u) return 'skip';
    const uid = Number(u.id);
    const [role] = await db.query("SELECT id FROM roles WHERE name='siswa'");
    if (role) await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)', [uid, Number(role.id)]);
    const cl = kelas ? await db.query('SELECT id FROM classes WHERE name=? LIMIT 1', [kelas]) : [];
    await db.query('INSERT IGNORE INTO students(user_id,full_name,nisn,class_id,phone,address) VALUES(?,?,?,?,?,?)',
      [uid, nama, key, cl[0]?Number(cl[0].id):null, phone, address]);
    log(`Siswa added: ${nama}`);
    return 'added';
  } catch(e) { return 'skip'; }
}

async function deleteSiswa(s) {
  const nisn = s.nisn || s.NISN;
  if (!nisn) return;
  const [ex] = await db.query('SELECT user_id FROM students WHERE nisn=?', [nisn]);
  if (ex) await db.query('DELETE FROM users WHERE id=?', [Number(ex.user_id)]);
}

// ════════════════════════════════════════
// UPSERT GURU
// ════════════════════════════════════════
async function upsertGuru(g) {
  const nama  = String(g.nama || g.namaLengkap || '').trim();
  const nip   = String(g.nip  || '').trim();
  const email = String(g.email || '').trim() || null;
  const phone = String(g.noTelepon || g.no_hp || '').trim();
  const username = nip || nama.toLowerCase().replace(/\s+/g,'.').substring(0,20);

  if (!nama) return 'skip';

  const [ex] = await db.query('SELECT user_id FROM teachers WHERE employee_number=? OR full_name=?', [nip, nama]);
  if (ex) {
    await db.query('UPDATE teachers SET full_name=?,employee_number=?,phone=? WHERE user_id=?',
      [nama, nip, phone, Number(ex.user_id)]);
    if (email) await db.query('UPDATE users SET email=? WHERE id=?', [email, Number(ex.user_id)]);
    return 'updated';
  }

  const argon2 = require('argon2');
  const hash = await argon2.hash(nip || 'guru12345');
  try {
    await db.query('INSERT IGNORE INTO users(username,email,password_hash) VALUES(?,?,?)', [username, email, hash]);
    const [u] = await db.query('SELECT id FROM users WHERE username=?', [username]);
    if (!u) return 'skip';
    const uid = Number(u.id);
    const [role] = await db.query("SELECT id FROM roles WHERE name='guru_pembimbing'");
    if (role) await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)', [uid, Number(role.id)]);
    await db.query('INSERT IGNORE INTO teachers(user_id,full_name,employee_number,phone) VALUES(?,?,?,?)',
      [uid, nama, nip, phone]);
    log(`Guru added: ${nama}`);
    return 'added';
  } catch(e) { return 'skip'; }
}

async function deleteGuru(g) {
  const nip = g.nip || g.NIP;
  if (!nip) return;
  const [ex] = await db.query('SELECT user_id FROM teachers WHERE employee_number=?', [nip]);
  if (ex) await db.query('DELETE FROM users WHERE id=?', [Number(ex.user_id)]);
}

// ════════════════════════════════════════
// UPSERT KELAS
// ════════════════════════════════════════
async function upsertKelas(k) {
  const nama = String(k.nama || '').trim();
  if (!nama) return;
  const jurusan = String(k.jurusan || k.jurusan?.nama || '').trim();
  // tingkat bisa "X","XI","XII" atau "10","11","12" — konversi aman
  const tingkatStr = String(k.tingkat || '');
  const tingkatMap = { 'X':10,'XI':11,'XII':12,'10':10,'11':11,'12':12 };
  const grade = tingkatMap[tingkatStr.toUpperCase()] || parseInt(tingkatStr) || 0;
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
    [nama, deptId, grade]);
}
