const crypto=require('crypto');
exports.sha256=(v)=>crypto.createHash('sha256').update(v).digest('hex');
exports.randomToken=(n=32)=>crypto.randomBytes(n).toString('hex');
exports.escapeHtml=(s='')=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
exports.slug=(s='')=>String(s).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/(^-|-$)/g,'');
