import type { FastifyInstance } from 'fastify';
import crypto from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { issueTokens } from '../services/auth.js';

const SSO_SECRET = process.env.SSO_SIM_PKL_SECRET ?? 'pkl_absensi_sso_secret_2026';
const FRONTEND_URL = process.env.APP_URL ?? 'https://absen.smkn1kras.sch.id';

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
  app.get('/sso/login', { config: { public: true } }, async (request, reply) => {
    const { token, sig } = request.query as { token?: string; sig?: string };

    if (!token || !sig) {
      return reply.redirect(`${FRONTEND_URL}/login?error=missing_token`);
    }

    // Verifikasi signature
    const expected = crypto.createHmac('sha256', SSO_SECRET).update(token).digest('hex');
    if (!crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(sig, 'hex'))) {
      return reply.redirect(`${FRONTEND_URL}/login?error=invalid_signature`);
    }

    // Decode payload
    let payload: { id: number; username: string; role: string; ts: number };
    try {
      payload = JSON.parse(Buffer.from(token, 'base64').toString('utf8'));
    } catch {
      return reply.redirect(`${FRONTEND_URL}/login?error=invalid_token`);
    }

    // Cek expired 5 menit
    if (Date.now() - payload.ts > 5 * 60 * 1000) {
      return reply.redirect(`${FRONTEND_URL}/login?error=token_expired`);
    }

    // Cari atau buat user
    let user = await prisma.user.findUnique({
      where: { username: payload.username },
      include: { role: true },
    });

    if (!user) {
      const roleKey = ROLE_MAP[payload.role] ?? 'STUDENT';
      const role = await prisma.role.findFirst({ where: { key: roleKey } });
      if (!role) return reply.redirect(`${FRONTEND_URL}/login?error=role_not_found`);

      user = await prisma.user.create({
        data: {
          username:     payload.username,
          fullName:     payload.username,
          passwordHash: crypto.randomBytes(32).toString('hex'),
          roleId:       role.id,
          isActive:     true,
        },
        include: { role: true },
      });
      request.log.info({ username: payload.username }, 'SSO: auto-created user');
    }

    if (!user.isActive) {
      return reply.redirect(`${FRONTEND_URL}/login?error=inactive_user`);
    }

    // Issue JWT
    const tokens = await issueTokens(user.id, { request });

    // Redirect ke frontend dengan token
    const url = new URL(`${FRONTEND_URL}/sso/callback`);
    url.searchParams.set('accessToken',  tokens.accessToken);
    url.searchParams.set('refreshToken', tokens.refreshToken);
    url.searchParams.set('expiresIn',    String(tokens.expiresIn));

    return reply.redirect(url.toString());
  });
}
