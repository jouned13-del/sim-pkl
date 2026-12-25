const r = require('express').Router();
const sso = require('../controllers/ssoController');

// Callback SSO dari SDMS Application Hub:
// GET /sso/callback?token=<jwt>&from=sdms
r.get('/sso/callback', sso.callback);

module.exports = r;
