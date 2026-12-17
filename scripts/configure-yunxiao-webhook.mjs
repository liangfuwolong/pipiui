import {createHash,randomBytes} from 'node:crypto'
import pg from 'pg'

const secret=randomBytes(32).toString('base64url')
const hash=createHash('sha256').update(secret).digest('hex')
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1})
try{
 await pool.query(`CREATE TABLE IF NOT EXISTS webhook_integrations(provider text PRIMARY KEY,secret_hash text NOT NULL,document jsonb NOT NULL DEFAULT '{}'::jsonb,updated_at timestamptz NOT NULL DEFAULT now())`)
 await pool.query(`INSERT INTO webhook_integrations(provider,secret_hash,document) VALUES('yunxiao',$1,$2) ON CONFLICT(provider) DO UPDATE SET secret_hash=$1,document=$2,updated_at=now()`,[hash,{purpose:'temporary-http-test',createdAt:Date.now()}])
 process.stdout.write(`${secret}\n`)
}finally{await pool.end()}
