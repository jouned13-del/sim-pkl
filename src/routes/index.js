const r=require('express').Router();
const auth=require('../middleware/auth');
const ac=require('../controllers/authController');
const dc=require('../controllers/dashboardController');
const app=require('../controllers/applicationController');
const mc=require('../controllers/masterController');
const uc=require('../controllers/userController');

r.get('/',(q,s)=>s.render('landing',{title:'Beranda'}));
r.get('/login',ac.form);r.post('/login',ac.login);
r.post('/logout',auth.requireAuth,ac.logout);
r.get('/dashboard',auth.requireAuth,dc.index);

// Applications
r.get('/applications',auth.requireAuth,app.list);
r.get('/applications/new',auth.requireAuth,app.createForm);
r.post('/applications',auth.requireAuth,app.create);
r.post('/applications/:id/status',auth.requireAuth,auth.requireRole('super_admin','admin_pkl','kepala_sekolah','wakasek','kaprodi'),app.updateStatus);

// Master
r.get('/master/departments',auth.requireAuth,auth.requireRole('super_admin','admin_pkl'),mc.departments);
r.post('/master/departments',auth.requireAuth,auth.requireRole('super_admin','admin_pkl'),mc.createDepartment);
r.post('/master/departments/:id/toggle',auth.requireAuth,auth.requireRole('super_admin','admin_pkl'),mc.toggleDepartment);

// Users
r.get('/users',auth.requireAuth,auth.requireRole('super_admin'),uc.list);
r.post('/users',auth.requireAuth,auth.requireRole('super_admin'),uc.create);
r.post('/users/:id/toggle',auth.requireAuth,auth.requireRole('super_admin'),uc.toggle);
r.post('/users/:id/reset-password',auth.requireAuth,auth.requireRole('super_admin'),uc.resetPassword);
r.post('/users/:id/change-role',auth.requireAuth,auth.requireRole('super_admin'),uc.changeRole);
r.post('/users/:id/delete',auth.requireAuth,auth.requireRole('super_admin'),uc.destroy);

r.get('/health',async(q,s)=>s.json({status:'ok',app:'SIM-PKL SMKN 1 KRAS',time:new Date().toISOString()}));
module.exports=r;
