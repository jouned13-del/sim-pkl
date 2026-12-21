const db=require('../config/database');const audit=require('../services/audit');
exports.list=async(req,res,next)=>{try{let rows;if(req.session.user.role==='siswa')rows=await db.query('SELECT a.*,c.name company_name FROM pkl_applications a LEFT JOIN companies c ON c.id=a.company_id WHERE a.student_user_id=? ORDER BY a.created_at DESC',[req.session.user.id]);else rows=await db.query('SELECT a.*,s.full_name student_name,c.name company_name FROM pkl_applications a JOIN students s ON s.user_id=a.student_user_id LEFT JOIN companies c ON c.id=a.company_id ORDER BY a.created_at DESC LIMIT 200');res.render('applications/index',{title:'Pengajuan PKL',rows,query:req.query})}catch(e){next(e)}};
exports.createForm=async(req,res,next)=>{try{const companies=await db.query('SELECT id,name FROM companies WHERE is_active=1 ORDER BY name');res.render('applications/new',{title:'Ajukan PKL',companies})}catch(e){next(e)}};
exports.create=async(req,res,next)=>{try{const {company_id,company_name,company_address,contact_person,reason}=req.body;const r=await db.query('INSERT INTO pkl_applications(student_user_id,company_id,proposed_company_name,proposed_company_address,contact_person,reason,status) VALUES(?,?,?,?,?,?,?)',[req.session.user.id,company_id||null,company_name||null,company_address||null,contact_person||null,reason||null,'diajukan']);await db.query('INSERT INTO application_status_histories(application_id,from_status,to_status,changed_by,note) VALUES(?,?,?,?,?)',[Number(r.insertId),null,'diajukan',req.session.user.id,'Pengajuan dibuat']);await audit.log(req,'CREATE','pkl_applications',r.insertId);res.redirect('/applications')}catch(e){next(e)}};
exports.updateStatus=async(req,res,next)=>{try{const {status,note}=req.body;const allowed=['menunggu_verifikasi','perlu_revisi','disetujui','ditolak'];if(!allowed.includes(status))return res.status(400).send('Status tidak valid');await db.transaction(async c=>{const old=await c.query('SELECT status FROM pkl_applications WHERE id=? FOR UPDATE',[req.params.id]);if(!old.length)throw new Error('Pengajuan tidak ditemukan');await c.query('UPDATE pkl_applications SET status=?,updated_at=NOW() WHERE id=?',[status,req.params.id]);await c.query('INSERT INTO application_status_histories(application_id,from_status,to_status,changed_by,note) VALUES(?,?,?,?,?)',[req.params.id,old[0].status,status,req.session.user.id,note||null])});await audit.log(req,'STATUS_CHANGE','pkl_applications',req.params.id,{status});res.redirect('/applications')}catch(e){next(e)}};

exports.destroy=async(req,res,next)=>{try{
  const id=Number(req.params.id);
  const uid=req.session.user.id;
  const role=req.session.user.role;
  // Siswa hanya bisa hapus pengajuan miliknya sendiri yg belum disetujui
  const [app]=await db.query('SELECT * FROM pkl_applications WHERE id=?',[id]);
  if(!app) return res.redirect('/applications?err=notfound');
  if(role==='siswa' && Number(app.student_user_id)!==Number(uid))
    return res.redirect('/applications?err=forbidden');
  if(role==='siswa' && app.status==='disetujui')
    return res.redirect('/applications?err=approved');
  await db.query('DELETE FROM application_status_histories WHERE application_id=?',[id]);
  await db.query('DELETE FROM pkl_applications WHERE id=?',[id]);
  await audit.log(req,'DELETE','pkl_applications',id);
  res.redirect('/applications?ok=deleted');
}catch(e){next(e)}};
