const db=require('../config/database');const audit=require('../services/audit');
exports.departments=async(req,res,next)=>{try{const rows=await db.query('SELECT * FROM departments ORDER BY name');res.render('master/departments',{title:'Program Keahlian',rows})}catch(e){next(e)}};
exports.createDepartment=async(req,res,next)=>{try{const {code,name}=req.body;await db.query('INSERT INTO departments(code,name,is_active) VALUES(?,?,1)',[code,name]);await audit.log(req,'CREATE','departments',null,{code,name});res.redirect('/master/departments')}catch(e){next(e)}};
exports.toggleDepartment=async(req,res,next)=>{try{await db.query('UPDATE departments SET is_active=IF(is_active=1,0,1) WHERE id=?',[req.params.id]);res.redirect('/master/departments')}catch(e){next(e)}};
