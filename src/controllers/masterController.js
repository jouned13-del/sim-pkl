const db = require('../config/database');
const db    = require('../config/database');
const audit = require('../services/audit');

// ── COMPANIES (DU/DI) ──
exports.companies = async (req, res, next) => {
  try {
    const rows = await db.query(`
      SELECT c.*, COUNT(sp.id) active_students
      FROM companies c
      LEFT JOIN student_placements sp ON sp.company_id=c.id AND sp.status='aktif'
      GROUP BY c.id ORDER BY c.name
    `);
    res.render('master/companies', { title: 'Mitra DU/DI', rows, query: req.query });
  } catch(e) { next(e); }
};

exports.createCompany = async (req, res, next) => {
  try {
    const { name, address, phone, business_field, quota } = req.body;
    await db.query('INSERT INTO companies(name,address,phone,business_field,quota) VALUES(?,?,?,?,?)',
      [name, address||'', phone||'', business_field||'', Number(quota)||0]);
    res.redirect('/master/companies?ok=added');
  } catch(e) {
    if (e.code==='ER_DUP_ENTRY') return res.redirect('/master/companies?err=dup');
    next(e);
  }
};

exports.updateCompany = async (req, res, next) => {
  try {
    const { name, address, phone, business_field, quota } = req.body;
    await db.query('UPDATE companies SET name=?,address=?,phone=?,business_field=?,quota=? WHERE id=?',
      [name, address||'', phone||'', business_field||'', Number(quota)||0, Number(req.params.id)]);
    res.redirect('/master/companies?ok=updated');
  } catch(e) { next(e); }
};

exports.toggleCompany = async (req, res, next) => {
  try {
    await db.query('UPDATE companies SET is_active=IF(is_active=1,0,1) WHERE id=?', [Number(req.params.id)]);
    res.redirect('/master/companies');
  } catch(e) { next(e); }
};

exports.deleteCompany = async (req, res, next) => {
  try {
    await db.query('DELETE FROM companies WHERE id=?', [Number(req.params.id)]);
    res.redirect('/master/companies?ok=deleted');
  } catch(e) {
    if (e.code==='ER_ROW_IS_REFERENCED_2') return res.redirect('/master/companies?err=fk');
    next(e);
  }
};

exports.departments = async (req, res, next) => {
  try {
    const rows = await db.query('SELECT * FROM departments ORDER BY name');
    res.render('master/departments', { title: 'Program Keahlian', rows, query: req.query });
  } catch (e) { next(e); }
};

exports.createDepartment = async (req, res, next) => {
  try {
    const { code, name } = req.body;
    await db.query('INSERT INTO departments(code,name,is_active) VALUES(?,?,1)', [code, name]);
    await audit.log(req, 'CREATE', 'departments', null, { code, name });
    res.redirect('/master/departments?ok=added');
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.redirect('/master/departments?err=dup');
    next(e);
  }
};

exports.toggleDepartment = async (req, res, next) => {
  try {
    await db.query('UPDATE departments SET is_active=IF(is_active=1,0,1) WHERE id=?', [Number(req.params.id)]);
    res.redirect('/master/departments');
  } catch (e) { next(e); }
};

exports.updateDepartment = async (req, res, next) => {
  try {
    const { code, name } = req.body;
    await db.query('UPDATE departments SET code=?,name=? WHERE id=?', [code, name, Number(req.params.id)]);
    await audit.log(req, 'UPDATE', 'departments', req.params.id, { code, name });
    res.redirect('/master/departments?ok=updated');
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.redirect('/master/departments?err=dup');
    next(e);
  }
};

exports.deleteDepartment = async (req, res, next) => {
  try {
    await db.query('DELETE FROM departments WHERE id=?', [Number(req.params.id)]);
    await audit.log(req, 'DELETE', 'departments', req.params.id);
    res.redirect('/master/departments?ok=deleted');
  } catch (e) {
    // FK constraint — ada data terkait
    if (e.code === 'ER_ROW_IS_REFERENCED_2') return res.redirect('/master/departments?err=fk');
    next(e);
  }
};
