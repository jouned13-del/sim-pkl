require('dotenv').config();
const mariadb = require('mariadb');
const pool = mariadb.createPool({host:process.env.DB_HOST,port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME,connectionLimit:10, acquireTimeout:10000, timezone:'local', charset:'utf8mb4'});
module.exports = {pool, query: async (sql, params=[]) => {let c=await pool.getConnection();try{return await c.query(sql,params)}finally{c.release()}}, transaction: async(fn)=>{let c=await pool.getConnection();try{await c.beginTransaction();const out=await fn(c);await c.commit();return out}catch(e){await c.rollback();throw e}finally{c.release()}}};
