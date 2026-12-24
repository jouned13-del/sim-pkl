require('dotenv').config();
const db = require('../config/database');
const BACK_DL   = '/settings?tab=downloads';
const BACK_GD   = '/settings?tab=guides';
const BACK_INFO = '/settings?tab=info';

// ── DOWNLOADS ──
exports.downloadsList = async (req, res, next) => {
  try {
    const files = await db.query('SELECT * FROM downloads ORDER BY sort_order,created_at DESC');
    res.render('content/downloads', { title: 'Kelola Unduh File', files, query: req.query });
  } catch(e) { next(e); }
};
exports.downloadsCreate = async (req, res, next) => {
  try {
    const { title, description, file_url, category, sort_order } = req.body;
    await db.query('INSERT INTO downloads(title,description,file_url,category,sort_order) VALUES(?,?,?,?,?)',
      [title, description||'', file_url||'', category||'umum', Number(sort_order)||0]);
    res.redirect(BACK_DL + '&ok=added');
  } catch(e) { next(e); }
};
exports.downloadsUpdate = async (req, res, next) => {
  try {
    const { title, description, file_url, category, sort_order } = req.body;
    await db.query('UPDATE downloads SET title=?,description=?,file_url=?,category=?,sort_order=? WHERE id=?',
      [title, description||'', file_url||'', category||'umum', Number(sort_order)||0, Number(req.params.id)]);
    res.redirect(BACK_DL + '&ok=updated');
  } catch(e) { next(e); }
};
exports.downloadsToggle = async (req, res, next) => {
  try {
    await db.query('UPDATE downloads SET is_active=IF(is_active=1,0,1) WHERE id=?', [Number(req.params.id)]);
    res.redirect(BACK_DL);
  } catch(e) { next(e); }
};
exports.downloadsDelete = async (req, res, next) => {
  try {
    await db.query('DELETE FROM downloads WHERE id=?', [Number(req.params.id)]);
    res.redirect(BACK_DL + '&ok=deleted');
  } catch(e) { next(e); }
};

// ── GUIDES ──
exports.guidesList = async (req, res, next) => {
  try {
    const guides = await db.query('SELECT * FROM guides ORDER BY sort_order,created_at DESC');
    res.render('content/guides', { title: 'Kelola Panduan', guides, query: req.query });
  } catch(e) { next(e); }
};
exports.guidesCreate = async (req, res, next) => {
  try {
    const { title, description, url, guide_type, sort_order } = req.body;
    await db.query('INSERT INTO guides(title,description,url,guide_type,sort_order) VALUES(?,?,?,?,?)',
      [title, description||'', url||'', guide_type||'link', Number(sort_order)||0]);
    res.redirect(BACK_GD + '&ok=added');
  } catch(e) { next(e); }
};
exports.guidesUpdate = async (req, res, next) => {
  try {
    const { title, description, url, guide_type, sort_order } = req.body;
    await db.query('UPDATE guides SET title=?,description=?,url=?,guide_type=?,sort_order=? WHERE id=?',
      [title, description||'', url||'', guide_type||'link', Number(sort_order)||0, Number(req.params.id)]);
    res.redirect(BACK_GD + '&ok=updated');
  } catch(e) { next(e); }
};
exports.guidesToggle = async (req, res, next) => {
  try {
    await db.query('UPDATE guides SET is_active=IF(is_active=1,0,1) WHERE id=?', [Number(req.params.id)]);
    res.redirect(BACK_GD);
  } catch(e) { next(e); }
};
exports.guidesDelete = async (req, res, next) => {
  try {
    await db.query('DELETE FROM guides WHERE id=?', [Number(req.params.id)]);
    res.redirect(BACK_GD + '&ok=deleted');
  } catch(e) { next(e); }
};

// ── INFO ──
exports.infoEdit = async (req, res, next) => {
  try {
    const [page] = await db.query('SELECT * FROM info_pages LIMIT 1');
    res.render('content/info', { title: 'Kelola Info', page: page||null, query: req.query });
  } catch(e) { next(e); }
};
exports.infoSave = async (req, res, next) => {
  try {
    const { title, content } = req.body;
    const [existing] = await db.query('SELECT id FROM info_pages LIMIT 1');
    if (existing) {
      await db.query('UPDATE info_pages SET title=?,content=? WHERE id=?', [title, content, Number(existing.id)]);
    } else {
      await db.query('INSERT INTO info_pages(title,content) VALUES(?,?)', [title, content]);
    }
    res.redirect(BACK_INFO + '&ok=saved');
  } catch(e) { next(e); }
};
