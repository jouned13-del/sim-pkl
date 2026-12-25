/**
 * SSO Route untuk integrasi SIM-PKL → PresensiKu
 * File: apps/api/src/routes/sso.ts
 *
 * Endpoint: GET /sso/login?token=...&sig=...&from=sim-pkl
 *
 * Alur:
 * 1. Verifikasi HMAC-SHA256 signature dari SIM-PKL
 * 2. Decode payload {id, username, role, ts}
 * 3. Cek token tidak expired (5 menit)
 * 4. Cari user di DB berdasarkan username
 *    → Ada: login langsung
 *    → Tidak ada: auto-create, lalu login
 * 5. Issue JWT tokens (pakai issueTokens yang sudah ada)
 * 6. Redirect ke frontend dengan accessToken di query string
 *    (frontend simpan ke localStorage dan set auth)
 */

import type { FastifyInstance } from 'fastify';
import crypto from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { issueTokens } from '../services/auth.js';
import { ApiError } from '../utils/errors.js';

// Secret harus sama dengan ABSENSI_SSO_SECRET di SIM-PKL .env
const SSO_SECRET = process.env.SSO_SIM_PKL_SECRET ?? 'pkl_absensi_sso_secret_2026';

// URL frontend presensiku (untuk redirect setelah login)
const FRONTEND_URL = process.env.APP_URL ?? 'https://absen.smkn1kras.sch.id';

// Map role SIM-PKL → role key di presensiku
// Sesuaikan dengan role key yang ada di tabel roles presensiku
const ROLE_MAP: Record<string, string> = {
  siswa:          'STUDENT',
  guru_pembimbing:'TEACHER',
  admin_pkl:      'ADMIN',
  super_admin:    'SUPER_ADMIN',
  kaprodi:        'TEACHER',
  wakasek:        'TEACHER',
  kepala_sekolah: 'ADMIN',
};

export async function ssoRoutes(app: FastifyInstance) {

  /**
   * GET /sso/login
   * Dipanggil dari SIM-PKL dengan token HMAC-signed
   */
  app.get('/sso/login', {
    config: { public: true }, // bypass auth plugin presensiku
  }, async (request, reply) => {

    const { token, sig, from } = request.query as {
      token?: string;
      sig?: string;
      from?: string;
    };

    // ── 1. Validasi parameter ──
    if (!token || !sig) {
      return reply.redirect(`${FRONTEND_URL}/login?error=missing_token`);
    }

    // ── 2. Verifikasi signature HMAC-SHA256 ──
    const expected = crypto
      .createHmac('sha256', SSO_SECRET)
      .update(token)
      .digest('hex');

    if (!crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(sig, 'hex'))) {
      request.log.warn({ from }, 'SSO: invalid signature');
      return reply.redirect(`${FRONTEND_URL}/login?error=invalid_signature`);
    }

    // ── 3. Decode payload ──
    let payload: { id: number; username: string; role: string; ts: number };
    try {
      payload = JSON.parse(Buffer.from(token, 'base64').toString('utf8'));
    } catch {
      return reply.redirect(`${FRONTEND_URL}/login?error=invalid_token`);
    }

    // ── 4. Cek expired (max 5 menit) ──
    if (Date.now() - payload.ts > 5 * 60 * 1000) {
      return reply.redirect(`${FRONTEND_URL}/login?error=token_expired`);
    }

    // ── 5. Cari atau buat user ──
    let user = await prisma.user.findUnique({
      where: { username: payload.username },
      include: { role: true },
    });

    if (!user) {
      // Cari role yang sesuai di DB
      const roleKey = ROLE_MAP[payload.role] ?? 'STUDENT';
      const role = await prisma.role.findFirst({ where: { key: roleKey } });

      if (!role) {
        request.log.error({ roleKey }, 'SSO: role not found in presensiku DB');
        return reply.redirect(`${FRONTEND_URL}/login?error=role_not_found`);
      }

      // Auto-create user dari data SIM-PKL
      user = await prisma.user.create({
        data: {
          username:     payload.username,
          fullName:     payload.username, // akan diupdate saat sync SDMS
          passwordHash: crypto.randomBytes(32).toString('hex'), // random, tidak bisa login manual
          roleId:       role.id,
          isActive:     true,
        },
        include: { role: true },
      });

      request.log.info({ username: payload.username }, 'SSO: auto-created user from SIM-PKL');
    }

    if (!user.isActive) {
      return reply.redirect(`${FRONTEND_URL}/login?error=inactive_user`);
    }

    // ── 6. Issue JWT tokens ──
    const tokens = await issueTokens(user.id, { request });

    request.log.info({ username: user.username, from }, 'SSO: login berhasil dari SIM-PKL');

    // ── 7. Redirect ke frontend dengan token ──
    // Frontend presensiku perlu handle /sso/callback?accessToken=...
    // dan simpan ke localStorage seperti login biasa
    const redirectUrl = new URL(`${FRONTEND_URL}/sso/callback`);
    redirectUrl.searchParams.set('accessToken',  tokens.accessToken);
    redirectUrl.searchParams.set('refreshToken', tokens.refreshToken);
    redirectUrl.searchParams.set('expiresIn',    String(tokens.expiresIn));

    return reply.redirect(redirectUrl.toString());
  });
}
