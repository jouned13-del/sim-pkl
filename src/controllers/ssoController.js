'use strict';

/**
 * SSO dari SDMS Application Hub.
 *
 * Alur:
 *   1. User login di SDMS, klik kartu PKL di Application Hub.
 *   2. SDMS membuat JWT short-lived (5 menit) bertanda tangan SSO_SECRET_PKL.
 *   3. Browser membuka: https://pkl.smkn1kras.sch.id/sso/callback?token=<jwt>&from=sdms
 *   4. Controller ini verifikasi token, cari/buat user PKL, set session, lalu
 *      redirect ke /dashboard — user langsung terlogin tanpa isi password.
 */

const crypto = require('crypto');
const argon2 = require('argon2');
const db = require('../config/database');
const audit = require('../services/audit');

const SSO_SECRET = process.env.SSO_SECRET_PKL || 'sso_secret_pkl_smkn1kras_2026';

// Pemetaan role SDMS → role SIM-PKL (urutan prioritas).
const ROLE_MAP = {
  super_admin:    ['super_admin'],
  admin:          ['admin_pkl'],
  kepala_sekolah: ['kepala_sekolah'],
  wakasek:        ['wakasek'],
  kaprodi:        ['kaprodi'],
  guru:           ['guru_pembimbing', 'guru'],
  wali_kelas:     ['guru_pembimbing', 'guru'],
  pegawai:        ['guru_pembimbing', 'guru'],
  petugas_piket:  ['guru_pembimbing', 'guru'],
  siswa:          ['siswa'],
};

const verifyToken = (token) => {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Format token SSO tidak valid');

  const [headerB64, payloadB64, sigB64] = parts;
  const expected = crypto.createHmac('sha256', SSO_SECRET)
    .update(`${headerB64}.${payloadB64}`)
    .digest();
  const given = Buffer.from(sigB64, 'base64url');

  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    throw new Error('Tanda tangan token SSO tidak valid');
  }

  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  if (header.alg !== 'HS256') throw new Error('Algoritma token SSO tidak didukung');

  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  const now = Math.floor(Date.now() / 1000);
  if (payload.exp && now >= Number(payload.exp)) throw new Error('Token SSO sudah kadaluarsa');
  if (payload.iss !== 'sdms-core' || payload.aud !== 'pkl') {
    throw new Error('Token SSO bukan untuk SIM-PKL');
  }
  return payload;
};

const resolveRole = async (roleNames) => {
  for (const name of roleNames) {
    const rows = await db.query('SELECT id, name FROM roles WHERE name=? LIMIT 1', [name]);
    if (rows.length) return rows[0];
  }
  return null;
};

const findUser = async (payload) => {
  const username = String(payload.username || '').trim();
  const email = String(payload.email || '').trim();
  const nisn = String(payload.nisn || payload.nis || '').trim();

  if (username) {
    const rows = await db.query('SELECT id, username, email, is_active FROM users WHERE username=? LIMIT 1', [username]);
    if (rows.length) return rows[0];
  }
  if (nisn) {
    let rows = await db.query('SELECT id, username, email, is_active FROM users WHERE nisn=? LIMIT 1', [nisn]);
    if (rows.length) return rows[0];
    rows = await db.query(
      'SELECT u.id, u.username, u.email, u.is_active FROM students s JOIN users u ON u.id=s.user_id WHERE s.nisn=? LIMIT 1',
      [nisn]
    );
    if (rows.length) return rows[0];
  }
  if (email) {
    const rows = await db.query('SELECT id, username, email, is_active FROM users WHERE email=? LIMIT 1', [email]);
    if (rows.length) return rows[0];
  }
  return null;
};

const uniqueUsername = async (base) => {
  const clean = String(base || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 60) || `user${Date.now()}`;
  let candidate = clean;
  for (let i = 1; i <= 30; i++) {
    const rows = await db.query('SELECT id FROM users WHERE username=? LIMIT 1', [candidate]);
    if (!rows.length) return candidate;
    candidate = `${clean}${i}`;
  }
  return `${clean}${Date.now()}`;
};

const ensureRole = async (userId, ssoRole) => {
  const existing = await db.query(
    'SELECT r.name FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=? LIMIT 1',
    [userId]
  );
  if (existing.length) return existing[0].name;

  const role = await resolveRole(ROLE_MAP[ssoRole] || ['siswa']);
  if (!role) throw new Error(`Role untuk '${ssoRole}' belum tersedia di SIM-PKL`);
  await db.query('INSERT IGNORE INTO user_roles(user_id,role_id) VALUES(?,?)', [userId, Number(role.id)]);
  return role.name;
};

const ensureProfile = async (userId, ssoRole, pklRole, payload) => {
  const fullName = String(payload.full_name || payload.nama_lengkap || payload.username || 'Pengguna SDMS')
    .trim().slice(0, 180);

  if (pklRole === 'siswa') {
    const rows = await db.query('SELECT user_id FROM students WHERE user_id=? LIMIT 1', [userId]);
    const nisn = String(payload.nisn || payload.nis || payload.username || '').trim().slice(0, 20);
    if (!rows.length && nisn) {
      try {
        await db.query('INSERT IGNORE INTO students(user_id, full_name, nisn) VALUES(?,?,?)', [userId, fullName, nisn]);
      } catch (e) {
        console.error('[SSO SDMS] Gagal membuat profil siswa:', e.message);
      }
    }
  } else {
    const rows = await db.query('SELECT user_id FROM teachers WHERE user_id=? LIMIT 1', [userId]);
    if (!rows.length) {
      try {
        await db.query(
          'INSERT IGNORE INTO teachers(user_id, full_name, employee_number) VALUES(?,?,?)',
          [userId, fullName, String(payload.username || '').trim().slice(0, 40) || null]
        );
      } catch (e) {
        console.error('[SSO SDMS] Gagal membuat profil guru:', e.message);
      }
    }
  }
};

exports.callback = async (req, res) => {
  try {
    const payload = verifyToken(req.query.token);
    const ssoRole = String(payload.role || 'siswa').toLowerCase();
    const isStudent = ssoRole === 'siswa';

    let user = await findUser(payload);
    let created = false;

    if (!user) {
      const baseUsername = isStudent
        ? (payload.nisn || payload.nis || payload.username)
        : (payload.username || payload.email || payload.full_name);
      const username = await uniqueUsername(baseUsername);

      let email = String(payload.email || '').trim() || null;
      if (email) {
        const dupe = await db.query('SELECT id FROM users WHERE email=? LIMIT 1', [email]);
        if (dupe.length) email = null;
      }

      const nisn = isStudent
        ? (String(payload.nisn || payload.nis || '').trim().slice(0, 20) || null)
        : null;
      const hash = await argon2.hash(crypto.randomBytes(32).toString('hex'));

      await db.query(
        'INSERT INTO users(username,email,nisn,password_hash) VALUES(?,?,?,?)',
        [username, email, nisn, hash]
      );
      const rows = await db.query('SELECT id, username, email, is_active FROM users WHERE username=? LIMIT 1', [username]);
      user = rows[0];
      created = true;
    }

    if (!user || !user.is_active) throw new Error('Akun Anda tidak aktif di SIM-PKL');

    const roleName = await ensureRole(Number(user.id), ssoRole);
    await ensureProfile(Number(user.id), ssoRole, roleName, payload);

    const fullName = payload.full_name || payload.nama_lengkap || user.username;

    await new Promise((resolve, reject) => {
      req.session.regenerate(err => (err ? reject(err) : resolve()));
    });
    req.session.user = {
      id: Number(user.id),
      username: user.username,
      role: roleName,
      fullName,
    };
    await audit.log(req, created ? 'REGISTER_SSO' : 'LOGIN_SSO', 'users', user.id, { from: 'sdms' });
    await new Promise((resolve, reject) => {
      req.session.save(err => (err ? reject(err) : resolve()));
    });

    return res.redirect('/dashboard');
  } catch (e) {
    console.error('[SSO SDMS] Gagal login otomatis:', e.message);
    return res.redirect('/login?sso=failed');
  }
};

module.exports = { callback: exports.callback, verifyToken };
