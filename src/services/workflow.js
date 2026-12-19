const db=require('../config/database');
// Approval steps are copied to document_approvals so later edits do not rewrite active approvals.
exports.submit=async(conn,{documentId,workflowId})=>{
 const wf=await conn.query('SELECT id,version FROM approval_workflows WHERE id=? AND is_active=1 FOR UPDATE',[workflowId]);
 if(!wf.length) throw new Error('Workflow aktif tidak ditemukan');
 const steps=await conn.query('SELECT step_order,approver_role,approver_user_id,is_required FROM approval_workflow_steps WHERE workflow_id=? ORDER BY step_order',[workflowId]);
 if(!steps.length) throw new Error('Workflow belum memiliki tahapan');
 await conn.query("UPDATE generated_documents SET status='menunggu_persetujuan',workflow_id=?,workflow_version=? WHERE id=?",[workflowId,wf[0].version,documentId]);
 for(const s of steps) await conn.query('INSERT INTO document_approvals(document_id,step_order,approver_role,approver_user_id,is_required,status) VALUES(?,?,?,?,?,?)',[documentId,s.step_order,s.approver_role,s.approver_user_id,s.is_required,'menunggu']);
 await conn.query("UPDATE document_approvals SET status='diproses' WHERE document_id=? AND step_order=(SELECT min_step FROM (SELECT MIN(step_order) min_step FROM document_approvals WHERE document_id=?) x",[documentId,documentId]);
};
exports.approve=async({documentId,actor,decision,note})=>db.transaction(async c=>{
 if(!['disetujui','ditolak'].includes(decision)) throw new Error('Keputusan tidak valid');
 const docs=await c.query('SELECT id,status FROM generated_documents WHERE id=? FOR UPDATE',[documentId]);
 if(!docs.length) throw new Error('Dokumen tidak ditemukan');
 const rows=await c.query("SELECT * FROM document_approvals WHERE document_id=? AND status='diproses' ORDER BY step_order LIMIT 1 FOR UPDATE",[documentId]);
 if(!rows.length) throw new Error('Tidak ada tahapan aktif');
 const step=rows[0];
 if(step.approver_role!==actor.role && Number(step.approver_user_id)!==Number(actor.id)) throw new Error('Anda bukan penyetuju pada tahapan aktif');
 await c.query('UPDATE document_approvals SET status=?,note=?,acted_by=?,acted_at=NOW() WHERE id=?',[decision,note||null,actor.id,step.id]);
 if(decision==='ditolak'){await c.query("UPDATE generated_documents SET status='ditolak' WHERE id=?",[documentId]);return;}
 const next=await c.query("SELECT id FROM document_approvals WHERE document_id=? AND status='menunggu' ORDER BY step_order LIMIT 1 FOR UPDATE",[documentId]);
 if(next.length) await c.query("UPDATE document_approvals SET status='diproses' WHERE id=?",[next[0].id]);
 else await c.query("UPDATE generated_documents SET status='disetujui' WHERE id=?",[documentId]);
});
