require('dotenv').config();
const db=require('../config/database');
const argon2=require('argon2');

exports.list=async(req,res,next)=>{try{
  const users=await db.query(`SELECT u.id,u.username,u.email,u.is_active,u.created_at,r.name role
    FROM users u LEFT JOIN user_roles ur ON ur.user_id=u.id LEFT JOIN roles r ON r.id=ur.role_id
    ORDER BY u.created_at DESC`);
  const roles=await db.query('SELECT * FROM roles ORDER BY name');
  res.render('users/index',{title:'Manajemen Pengguna',users,roles,query:req.query});
}catch(e){next(e)}};

exports.create=async(req,res,next)=>{try{
  const {username,email,password,role_id}=req.body;
  if(!username||!password||password.length<8) return res.redirect('/users?err=invalid');
  const hash=await argon2.hash(password);
  await db.query('INSERT INTO users(username,email,password_hash) VALUES(?,?,?)',[username,email||null,hash]);
  const [u]=await db.query('SELECT id FROM users WHERE username=?',[username]);
  if(role_id) await db.query('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)',[Number(u.id),Number(role_id)]);
  res.redirect('/users?ok=1');
}catch(e){if(e.code==='ER_DUP_ENTRY') return res.redirect('/users?err=dup'); next(e)}};

exports.toggle=async(req,res,next)=>{try{
  await db.query('UPDATE users SET is_active=NOT is_active WHERE id=?',[Number(req.params.id)]);
  res.redirect('/users');
}catch(e){next(e)}};

exports.resetPassword=async(req,res,next)=>{try{
  const {password}=req.body;
  if(!password||password.length<8) return res.redirect('/users?err=short');
  const hash=await argon2.hash(password);
  await db.query('UPDATE users SET password_hash=? WHERE id=?',[hash,Number(req.params.id)]);
  res.redirect('/users?ok=reset');
}catch(e){next(e)}};

exports.changeRole=async(req,res,next)=>{try{
  const {role_id}=req.body;
  const uid=Number(req.params.id);
  await db.query('DELETE FROM user_roles WHERE user_id=?',[uid]);
  if(role_id) await db.query('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)',[uid,Number(role_id)]);
  res.redirect('/users?ok=role');
}catch(e){next(e)}};

exports.destroy=async(req,res,next)=>{try{
  await db.query('DELETE FROM users WHERE id=?',[Number(req.params.id)]);
  res.redirect('/users?ok=del');
}catch(e){next(e)}};
