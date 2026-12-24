require('dotenv').config();
const db = require('../config/database');

// Cache menu agar tidak query setiap request
let _menuCache = null;
let _menuCacheTime = 0;

async function getMenus() {
  const now = Date.now();
  if (_menuCache && (now - _menuCacheTime) < 5000) return _menuCache;
  const rows = await db.query(
    'SELECT * FROM nav_menus WHERE is_active=1 ORDER BY sort_order,id'
  );
  // Konversi BigInt
  const menus = rows.map(r => ({
    id: Number(r.id),
    parent_id: r.parent_id ? Number(r.parent_id) : null,
    label: r.label,
    url: r.url || '#',
    icon: r.icon || '',
    sort_order: Number(r.sort_order),
    target: r.target || '_self',
    is_active: Number(r.is_active),
  }));
  // Build tree
  const roots = menus.filter(m => !m.parent_id);
  roots.forEach(r => {
    r.children = menus.filter(m => m.parent_id === r.id);
  });
  _menuCache = roots;
  _menuCacheTime = now;
  return roots;
}

function invalidateCache() { _menuCache = null; _menuCacheTime = 0; }

// Middleware: inject navMenus ke res.locals
exports.navMiddleware = async (req, res, next) => {
  try {
    res.locals.navMenus = await getMenus();
  } catch (e) {
    res.locals.navMenus = [];
  }
  next();
};

// Admin: list semua menu
exports.list = async (req, res, next) => {
  try {
    const all = await db.query('SELECT n.*,p.label parent_label FROM nav_menus n LEFT JOIN nav_menus p ON p.id=n.parent_id ORDER BY n.sort_order,n.id');
    const menus = all.map(r => ({
      id: Number(r.id), parent_id: r.parent_id ? Number(r.parent_id) : null,
      label: r.label, url: r.url, icon: r.icon||'', sort_order: Number(r.sort_order),
      target: r.target||'_self', is_active: Number(r.is_active), parent_label: r.parent_label||null,
    }));
    const roots = menus.filter(m=>!m.parent_id);
    res.render('nav/index', { title:'Kelola Menu Navbar', menus, roots, query:req.query });
  } catch(e) { next(e); }
};

exports.create = async (req, res, next) => {
  try {
    const { label, url, icon, sort_order, parent_id, target } = req.body;
    await db.query(
      'INSERT INTO nav_menus(label,url,icon,sort_order,parent_id,target) VALUES(?,?,?,?,?,?)',
      [label, url||'#', icon||'', Number(sort_order)||0, parent_id?Number(parent_id):null, target||'_self']
    );
    invalidateCache();
    const back = req.query.redirect || '/admin/nav?ok=added';
    res.redirect(back + (back.includes('?') ? '&ok=nav' : '?ok=nav'));
  } catch(e) { next(e); }
};

exports.update = async (req, res, next) => {
  try {
    const { label, url, icon, sort_order, parent_id, target } = req.body;
    const id = Number(req.params.id);
    await db.query(
      'UPDATE nav_menus SET label=?,url=?,icon=?,sort_order=?,parent_id=?,target=? WHERE id=?',
      [label, url||'#', icon||'', Number(sort_order)||0, parent_id?Number(parent_id):null, target||'_self', id]
    );
    invalidateCache();
    const back = req.query.redirect || '/admin/nav?ok=updated';
    res.redirect(back + (back.includes('?') ? '&ok=nav' : '?ok=nav'));
  } catch(e) { next(e); }
};

exports.toggle = async (req, res, next) => {
  try {
    await db.query('UPDATE nav_menus SET is_active=IF(is_active=1,0,1) WHERE id=?', [Number(req.params.id)]);
    invalidateCache();
    const back = req.query.redirect || '/admin/nav';
    res.redirect(back);
  } catch(e) { next(e); }
};

exports.destroy = async (req, res, next) => {
  try {
    await db.query('DELETE FROM nav_menus WHERE id=?', [Number(req.params.id)]);
    invalidateCache();
    const back = req.query.redirect || '/admin/nav?ok=deleted';
    res.redirect(back);
  } catch(e) { next(e); }
};

exports.reorder = async (req, res, next) => {
  try {
    const { orders } = req.body; // [{id,sort_order}]
    if (Array.isArray(orders)) {
      for (const o of orders) {
        await db.query('UPDATE nav_menus SET sort_order=? WHERE id=?', [Number(o.sort_order), Number(o.id)]);
      }
    }
    invalidateCache();
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
};
