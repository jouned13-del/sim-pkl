const db=require('../config/database');
exports.log=async(req,action,entity=null,entityId=null,details={})=>{try{await db.query('INSERT INTO audit_logs(user_id,action,entity,entity_id,ip_address,user_agent,details) VALUES(?,?,?,?,?,?,?)',[req.session?.user?.id||null,action,entity,entityId,req.ip,req.get('user-agent')||'',JSON.stringify(details)])}catch(e){console.error('audit log:',e.message)}};
