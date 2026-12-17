import pg from 'pg'

const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1})
try{
 const rows=(await pool.query(`SELECT id,received_at,document-'payload' AS document FROM webhook_events WHERE provider='yunxiao' ORDER BY received_at DESC LIMIT 10`)).rows
 process.stdout.write(`${JSON.stringify(rows,null,2)}\n`)
}finally{await pool.end()}
