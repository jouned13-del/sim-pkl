require('dotenv').config();
const crypto = require('crypto');
const db     = require('../config/database');
const sync   = require('../services/sdmsSync');
const axios  = require('axios');

// ════════════════════════════════════════
// HALAMAN STATUS SINKRONISASI
// ════════════════════════════════════════
exports.showPage = async (req, res, next) => {
  try {
    const logs  = await db.query(
      'SELECT * FROM sync_logs ORDER BY created_at DESC LIMIT 20'
    );
    const [sCount] = await db.query('SELECT COUNT(*) total FROM students');
    const [gCount] = await db.query('SELECT COUNT(*) total FROM teachers');
    res.render('sync/index', {
      title: 'Sinkronisasi SDMS',
      logs: logs.map(l => ({ ...l, id: Number(l.id) })),
      sdmsUrl: sync.SDMS_API_URL,
      webhookUrl: (process.env.APP_URL || 'https://pkl.smkn1kras.sch.id') + '/api/webhooks/sdms',
      webhookSecret: sync.PKL_WEBHOOK_SECRET,
      sCount: Number(sCount.total),
      gCount: Number(gCount.total),
      query: req.query,
    });
  } catch(e) { next(e); }
};

// ════════════════════════════════════════
// A. PULL API
// ════════════════════════════════════════
exports.pullAPI = async (req, res, next) => {
  try {
    const result = await sync.pullFromAPI();
    await _logSync('pull_api', 'success', result);
    res.redirect('/sync?ok=api&siswa=' + result.siswa.added + '&guru=' + result.guru.added +
      '&updated=' + (result.siswa.updated + result.guru.updated));
  } catch(e) {
    await _logSync('pull_api', 'error', { error: e.message });
    res.redirect('/sync?err=' + encodeURIComponent(e.message));
  }
};

// ════════════════════════════════════════
// B. DIRECT DB
// ════════════════════════════════════════
exports.pullDB = async (req, res, next) => {
  try {
    const result = await sync.pullFromDirectDB();
    await _logSync('direct_db', 'success', result);
    res.redirect('/sync?ok=db&siswa=' + result.siswa.added + '&guru=' + result.guru.added +
      '&updated=' + (result.siswa.updated + result.guru.updated));
  } catch(e) {
    await _logSync('direct_db', 'error', { error: e.message });
    res.redirect('/sync?err=' + encodeURIComponent(e.message));
  }
};

// ════════════════════════════════════════
// C. DAFTARKAN KE SDMS APIHUB (Webhook)
// ════════════════════════════════════════
exports.registerWebhook = async (req, res, next) => {
  try {
    const webhookUrl = (process.env.APP_URL || 'https://pkl.smkn1kras.sch.id') + '/webhook/sdms';
    // Login ke SDMS dulu (pakai akun admin)
    const { sdms_user, sdms_pass } = req.body;
    // Login
    const loginResp = await axios.post(sync.SDMS_API_URL + '/api/v1/auth/login', {
      username: sdms_user, password: sdms_pass
    }, { timeout: 10000 });
    const token = loginResp.data?.data?.accessToken || loginResp.data?.token;
    if (!token) throw new Error('Login SDMS gagal — cek username/password');

    // Daftarkan webhook
    const regResp = await axios.post(sync.SDMS_API_URL + '/api/v1/apihub/clients', {
      name: 'SIM-PKL SMKN 1 Kras',
      webhook_url: webhookUrl,
      events: ['siswa.created','siswa.updated','siswa.deleted','guru.created','guru.updated','guru.deleted','bulk.sync'],
      description: 'Sinkronisasi otomatis data siswa & guru ke SIM-PKL',
    }, {
      headers: { Authorization: 'Bearer ' + token },
      timeout: 10000,
    });

    const clientData = regResp.data?.data?.client || regResp.data?.data || {};
    // Simpan api_key & secret ke settings
    await db.query(
      'INSERT INTO system_settings(setting_key,setting_value) VALUES(?,?) ON DUPLICATE KEY UPDATE setting_value=?',
      ['sdms_webhook_api_key', clientData.api_key || '', clientData.api_key || '']
    );
    await db.query(
      'INSERT INTO system_settings(setting_key,setting_value) VALUES(?,?) ON DUPLICATE KEY UPDATE setting_value=?',
      ['sdms_webhook_api_secret', clientData.api_secret || '', clientData.api_secret || '']
    );

    await _logSync('webhook_register', 'success', { webhook_url: webhookUrl, client: clientData.name });
    res.redirect('/sync?ok=webhook&url=' + encodeURIComponent(webhookUrl));
  } catch(e) {
    const msg = e.response?.data?.message || e.message;
    await _logSync('webhook_register', 'error', { error: msg });
    res.redirect('/sync?err=' + encodeURIComponent(msg));
  }
};

// ════════════════════════════════════════
// WEBHOOK RECEIVER — POST /api/webhooks/sdms  (sama persis seperti LMS/Jurnal/Piket)
// ════════════════════════════════════════
exports.receiveWebhook = async (req, res) => {
  try {
    // SDMS kirim dengan 2 cara: X-SDMS-Secret (plain) atau X-API-Signature (HMAC)
    const sdmsSecret   = req.headers['x-sdms-secret'];
    const apiSignature = req.headers['x-api-signature'];
    const event        = req.headers['x-sdms-event'] || req.body?.event;

    // Verifikasi — coba plain secret dulu (cara lama, sama seperti LMS/Jurnal)
    const expectedSecret = process.env.PKL_WEBHOOK_SECRET || 'pkl_webhook_secret_smkn1kras_2026';
    let verified = false;

    if (sdmsSecret && sdmsSecret === expectedSecret) {
      verified = true;
    } else if (apiSignature) {
      // Coba HMAC (cara baru via APIHub)
      const [secretRow] = await db.query(
        "SELECT setting_value FROM system_settings WHERE setting_key='sdms_webhook_api_secret'"
      );
      const secret = secretRow?.setting_value || expectedSecret;
      const expected = crypto.createHmac('sha256', secret)
        .update(JSON.stringify(req.body)).digest('hex');
      if (expected === apiSignature) verified = true;
    } else {
      // Tidak ada secret sama sekali — tolak
      return res.status(401).json({ ok: false, message: 'Unauthorized: no secret' });
    }

    if (!verified) {
      return res.status(401).json({ ok: false, message: 'Unauthorized: invalid secret' });
    }

    // Proses payload
    const payload = req.body?.payload || req.body?.data || req.body;
    const result  = await sync.handleWebhook(event, payload);
    await _logSync('webhook_receive', 'success', { event, ...result });

    res.json({ ok: true, event, result });
  } catch(e) {
    await _logSync('webhook_receive', 'error', { error: e.message });
    res.status(500).json({ ok: false, error: e.message });
  }
};

// ── Log helper ──
async function _logSync(method, status, detail) {
  try {
    await db.query(
      'INSERT INTO sync_logs(method,status,detail) VALUES(?,?,?)',
      [method, status, JSON.stringify(detail)]
    );
  } catch(e) { /* silent */ }
}
