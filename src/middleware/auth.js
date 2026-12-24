exports.requireAuth=(req,res,next)=>req.session.user?next():res.redirect('/login');
exports.requireRole=(...roles)=>(req,res,next)=>{if(!req.session.user)return res.redirect('/login');if(!roles.includes(req.session.user.role))return res.status(403).render('error',{title:'Akses ditolak',message:'Anda tidak memiliki kewenangan untuk membuka halaman ini.'});next()};
exports.attachUser=(req,res,next)=>{res.locals.user=req.session.user||null;res.locals.path=req.path;next()};

/* Inject unread notification count into res.locals for every authenticated request */
exports.attachNotifCount = async (req, res, next) => {
  res.locals.unreadNotifCount = 0;
  if (!req.session.user) return next();
  try {
    const db = require('../config/database');
    const [row] = await db.query(
      'SELECT COUNT(*) total FROM notifications WHERE user_id=? AND is_read=0',
      [req.session.user.id]
    );
    res.locals.unreadNotifCount = Number(row.total);
  } catch (_) {}
  next();
};
