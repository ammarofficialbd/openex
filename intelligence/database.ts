import mysql, { type Pool, type RowDataPacket } from 'mysql2/promise';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { deleteCaseVectors, retrieveSemanticMemory, startLocalVectorMemory, vectorMemoryStatus } from './vector-memory';
import { BD_CATEGORIES, BD_CURRICULUM, BD_SOURCES, isRegisteredBangladeshSource } from './bangladesh';
import { extractEvidenceFile, type EvidenceDocument } from './evidence-files';
import { tryAcquireBackground, type Progress } from './ox-core';
import { hybridIndex, type IndexDocument } from './hybrid-rag';

const deriveKey = promisify(scrypt);
let pool: Pool;
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
const sessionCookie = 'openex_session';
const guestCookie = 'openex_guest';
const defaultPreferences = { theme: 'light', defaultMode: 'quick', defaultModel: 'argus', plan: 'free' };
const idSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,120}$/);
const kinds = z.enum(['conversations', 'messages', 'spaces', 'documents', 'library']);
type Kind = z.infer<typeof kinds>;
type Session = { owner: string; user: { uid: string; email: string; displayName: string; photoURL: null } | null };

export async function initializeDatabase() {
  pool = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306),
    database: process.env.DB_NAME || 'openex_intelligence', user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, connectTimeout: 5000, charset: 'utf8mb4', connectionLimit: 5,
  });
  const migrations = [
    `CREATE TABLE IF NOT EXISTS ox_users (id VARCHAR(120) PRIMARY KEY, email VARCHAR(254) NOT NULL UNIQUE, display_name VARCHAR(100) NOT NULL, password_hash VARCHAR(200) NOT NULL, preferences JSON NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
    `CREATE TABLE IF NOT EXISTS ox_sessions (token_hash CHAR(64) PRIMARY KEY, owner_id VARCHAR(120) NOT NULL, user_id VARCHAR(120) NULL, expires_at DATETIME NOT NULL, INDEX (expires_at))`,
    `CREATE TABLE IF NOT EXISTS ox_records (owner_id VARCHAR(120) NOT NULL, kind VARCHAR(24) NOT NULL, parent_id VARCHAR(120) NOT NULL DEFAULT '', id VARCHAR(120) NOT NULL, payload JSON NOT NULL, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY(owner_id, kind, parent_id, id))`,
    `CREATE TABLE IF NOT EXISTS ox_evidence (id CHAR(36) PRIMARY KEY, owner_id VARCHAR(120) NOT NULL, case_id VARCHAR(120) NOT NULL, name VARCHAR(160) NOT NULL, content MEDIUMTEXT NOT NULL, sha256 CHAR(64) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY evidence_version(owner_id, case_id, sha256), INDEX case_evidence(owner_id, case_id))`,
    `CREATE TABLE IF NOT EXISTS ox_intelligence_runs (id CHAR(36) PRIMARY KEY, owner_id VARCHAR(120) NOT NULL, case_id VARCHAR(120) NOT NULL, agent VARCHAR(24) NOT NULL, objective TEXT NOT NULL, assessment MEDIUMTEXT NULL, evidence_refs JSON NOT NULL, status VARCHAR(24) NOT NULL DEFAULT 'running', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, finished_at DATETIME NULL, INDEX case_runs(owner_id, case_id, created_at))`,
    `CREATE TABLE IF NOT EXISTS ox_run_passes (id BIGINT AUTO_INCREMENT PRIMARY KEY, run_id CHAR(36) NOT NULL, owner_id VARCHAR(120) NOT NULL, case_id VARCHAR(120) NOT NULL, agent VARCHAR(24) NOT NULL, model VARCHAR(120) NOT NULL, assessment MEDIUMTEXT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, INDEX case_passes(owner_id,case_id,run_id))`,
    `CREATE TABLE IF NOT EXISTS ox_experiences (id CHAR(36) PRIMARY KEY, owner_id VARCHAR(120) NOT NULL, case_id VARCHAR(120) NOT NULL, run_id CHAR(36) NOT NULL, lesson TEXT NOT NULL, source_refs JSON NOT NULL, review_status VARCHAR(24) NOT NULL DEFAULT 'pending', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, INDEX case_experience(owner_id, case_id, review_status))`,
    `CREATE TABLE IF NOT EXISTS ox_task_checkpoints (run_id CHAR(36), owner_id VARCHAR(120), case_id VARCHAR(120), phase VARCHAR(100), input_hash CHAR(64), model VARCHAR(120), assessment MEDIUMTEXT, PRIMARY KEY(run_id,phase), INDEX checkpoint_lookup(owner_id,case_id,input_hash))`,
    `CREATE TABLE IF NOT EXISTS ox_knowledge_proposals (run_id CHAR(36) PRIMARY KEY, owner_id VARCHAR(120), case_id VARCHAR(120), proposal MEDIUMTEXT, status VARCHAR(24) DEFAULT 'pending', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
    `CREATE TABLE IF NOT EXISTS ox_vector_cleanup (owner_id VARCHAR(120) NOT NULL, case_id VARCHAR(120) NOT NULL, PRIMARY KEY(owner_id,case_id))`,
    `CREATE TABLE IF NOT EXISTS ox_bd_cases (id VARCHAR(120) PRIMARY KEY, owner_id VARCHAR(120) NOT NULL, title VARCHAR(200) NOT NULL, category VARCHAR(80) NOT NULL, objective TEXT NOT NULL, authorization TEXT NOT NULL, permitted_scope TEXT NOT NULL, agent VARCHAR(24) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, INDEX bd_case_owner(owner_id))`,
    `CREATE TABLE IF NOT EXISTS ox_bd_studies (id VARCHAR(120) PRIMARY KEY, owner_id VARCHAR(120) NOT NULL, title VARCHAR(200) NOT NULL, category VARCHAR(80) NOT NULL, source_kind VARCHAR(24) NOT NULL, source_url VARCHAR(600) NOT NULL, source_date VARCHAR(40) NOT NULL, evidence_text MEDIUMTEXT NOT NULL, reference_outcome TEXT NOT NULL, appeal_status VARCHAR(40) NOT NULL, review_lesson TEXT NULL, reviewed_run_id CHAR(36) NULL, privacy_review VARCHAR(24) NOT NULL DEFAULT 'pending', verification_status VARCHAR(24) NOT NULL DEFAULT 'pending', training_eligible BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, INDEX bd_study_owner(owner_id,category))`,
    `CREATE TABLE IF NOT EXISTS ox_evidence_files (id CHAR(36) PRIMARY KEY, owner_id VARCHAR(120) NOT NULL, case_id VARCHAR(120) NOT NULL, evidence_id CHAR(36) NOT NULL, name VARCHAR(160) NOT NULL, mime_type VARCHAR(100) NOT NULL, sha256 CHAR(64) NOT NULL, content MEDIUMBLOB NOT NULL, extraction VARCHAR(40) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY original_file(owner_id,case_id,evidence_id,sha256))`,
  ];
  for (const sql of migrations) await pool.query(sql);
  // Future ownership fields are additive; existing records retain private scope.
  for(const table of ['ox_records','ox_evidence','ox_evidence_files','ox_bd_cases','ox_bd_studies']){
    for(const [column,definition] of [['organization_id','VARCHAR(120) NULL'],['access_scope',"VARCHAR(24) NOT NULL DEFAULT 'private'"]]){
      const [existing]=await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM "+table+" LIKE ?",[column]);
      if(!existing.length)try{await pool.query("ALTER TABLE "+table+" ADD COLUMN "+column+" "+definition);}
      catch(error){if((error as {code?:string}).code!=='ER_DUP_FIELDNAME')throw error;}
    }
  }
  const [columns] = await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM ox_intelligence_runs LIKE 'retrieval_mode'");
  if (!columns.length) await pool.query("ALTER TABLE ox_intelligence_runs ADD COLUMN retrieval_mode VARCHAR(80) NOT NULL DEFAULT 'MySQL keyword memory'");
  const [metricsColumns] = await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM ox_intelligence_runs LIKE 'performance_metrics'");
  if(!metricsColumns.length) await pool.query('ALTER TABLE ox_intelligence_runs ADD COLUMN performance_metrics JSON NULL');
  console.log('OpenEx MySQL intelligence database ready.');
  if (await startLocalVectorMemory()) {
    console.log('OpenEx Qdrant vector memory ready.');
    await flushVectorCleanup();
  } else console.warn('Qdrant unavailable; local hybrid retrieval remains active.');
  if(process.env.OPENEX_BACKGROUND_INDEX!=='false'){
    let backfillCursor='';
    const timer=setInterval(async()=>{
      const signal=AbortSignal.timeout(15000);const slot=tryAcquireBackground(signal);if(!slot)return;
      const release=await slot;try{
        const [rows]=await pool.execute<RowDataPacket[]>('SELECT e.id,e.owner_id,e.case_id,e.name,e.content,s.source_url,s.source_date FROM ox_evidence e LEFT JOIN ox_bd_studies s ON s.id=e.case_id AND s.owner_id=e.owner_id WHERE e.id>? ORDER BY e.id LIMIT 2',[backfillCursor]);
        const index=hybridIndex();
        for(const row of rows){signal.throwIfAborted();index.index(row.owner_id,row.case_id,[{id:row.id,name:row.name,text:row.content,type:row.name.includes('.')?row.name.split('.').at(-1)?.toLowerCase():'text',jurisdiction:row.case_id.startsWith('bd-')?'Bangladesh':undefined,...(row.name.startsWith('BD study ')?{source:row.source_url||undefined,date:row.source_date||undefined}:{})}]);backfillCursor=row.id;}
        if(rows.length<2)backfillCursor='';
        await index.embedBatch(signal);
      }catch(error){console.warn('Background indexing deferred:',error instanceof Error?error.message:error);}finally{release();}
    },30000);timer.unref();
  }
}

async function flushVectorCleanup() {
  try {
    const [rows] = await pool.execute<RowDataPacket[]>('SELECT owner_id,case_id FROM ox_vector_cleanup LIMIT 50');
    for (const row of rows) {
      await deleteCaseVectors(row.owner_id, row.case_id);
      await pool.execute('DELETE FROM ox_vector_cleanup WHERE owner_id=? AND case_id=?', [row.owner_id, row.case_id]);
    }
  } catch { /* Deletion remains queued until Qdrant is reachable. */ }
}

function readCookie(req: Request, name: string) {
  return req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith(`${name}=`))?.slice(name.length + 1);
}

async function readSession(req: Request): Promise<Session | null> {
  const token = readCookie(req, sessionCookie) || readCookie(req, guestCookie);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const [rows] = await pool.execute<RowDataPacket[]>(`SELECT s.owner_id, u.id, u.email, u.display_name FROM ox_sessions s LEFT JOIN ox_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>NOW()`, [tokenHash(token)]);
  const row = rows[0];
  if (!row) return null;
  return { owner: row.owner_id, user: row.id ? { uid: row.id, email: row.email, displayName: row.display_name, photoURL: null } : null };
}

async function createSession(res: Response, user: Session['user'] = null): Promise<Session> {
  const token = randomBytes(32).toString('hex');
  const owner = user?.uid || `guest_${randomUUID()}`;
  await pool.execute('INSERT INTO ox_sessions(token_hash, owner_id, user_id, expires_at) VALUES(?,?,?,DATE_ADD(NOW(), INTERVAL 30 DAY))', [tokenHash(token), owner, user?.uid || null]);
  res.cookie(user ? sessionCookie : guestCookie, token, { httpOnly: true, sameSite: 'strict', secure: res.req.secure, maxAge: 30 * 86400000, path: '/' });
  return { owner, user };
}

export async function getDatabaseSession(req: Request, res: Response): Promise<Session> {
  const existing = await readSession(req);
  if (existing) return existing;
  res.clearCookie(sessionCookie, { path: '/' });
  return await createSession(res);
}

async function revokeSession(req: Request) {
  const token = readCookie(req, sessionCookie);
  if (token) await pool.execute('DELETE FROM ox_sessions WHERE token_hash=?', [tokenHash(token)]);
}

function decodeJson(value: unknown) { return typeof value === 'string' ? JSON.parse(value) : value; }
const credentials = z.object({ email: z.string().email().max(254), password: z.string().min(8).max(128) });
const registration = credentials.extend({ name: z.string().trim().min(1).max(100) });

async function createBdConversation(connection: mysql.PoolConnection, owner: string, id: string, title: string, agent: string, kind: 'investigation' | 'study') {
  const now = new Date().toISOString();
  const conversation = { id, title, mode: 'research', model: agent, spaceId: '', pinned: false, bookmarked: false, messages: [], localOnly: true, jurisdiction: 'Bangladesh', bdKind: kind, createdAt: now, updatedAt: now };
  await connection.execute('INSERT INTO ox_records(owner_id,kind,parent_id,id,payload) VALUES(?,?,?,?,?)', [owner,'conversations','',id,JSON.stringify(conversation)]);
  return conversation;
}

export function installDatabaseRoutes(app: Express) {
  const route = (method: 'get' | 'post' | 'put' | 'delete', path: string, handler: (req: Request, res: Response) => Promise<void>) => {
    app[method](path, (req, res) => {
      handler(req, res).catch(error => {
        if (res.headersSent) return;
        if (error instanceof z.ZodError) { res.status(400).json({ error: 'Invalid database request.' }); return; }
        console.error('Local database request failed:', error instanceof Error ? error.message : error);
        res.status(503).json({ error: 'Local database request failed.' });
      });
    });
  };
  app.use(['/api/auth', '/api/data', '/api/brain', '/api/bd'], (req, res, next) => {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '')) { res.status(403).json({ error: 'Local database is available on this computer only.' }); return; }
    const origin = req.get('origin');
    if (origin && origin !== `${req.protocol}://${req.get('host')}`) { res.status(403).json({ error: 'Invalid origin.' }); return; }
    next();
  });
  route('get', '/api/auth/session', async (req, res) => { const session = await getDatabaseSession(req, res); res.json(session.user); });
  route('post', '/api/auth/register', async (req, res) => {
    const parsed = registration.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Enter a valid name, email and password (8â€“128 characters).' }); return; }
    const { name, email, password } = parsed.data;
    const salt = randomBytes(16).toString('hex');
    const hash = (await deriveKey(password, salt, 64) as Buffer).toString('hex');
    const user = { uid: randomUUID(), email: email.toLowerCase(), displayName: name, photoURL: null };
    try {
      await pool.execute('INSERT INTO ox_users(id,email,display_name,password_hash,preferences) VALUES(?,?,?,?,?)', [user.uid, user.email, name, `${salt}:${hash}`, JSON.stringify(defaultPreferences)]);
    } catch (err) {
      if ((err as { code?: string }).code === 'ER_DUP_ENTRY') { res.status(409).json({ error: 'Email is already registered.' }); return; }
      throw err;
    }
    await revokeSession(req);
    await createSession(res, user);
    res.json(user);
  });
  route('post', '/api/auth/login', async (req, res) => {
    const parsed = credentials.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid email or password.' }); return; }
    const [rows] = await pool.execute<RowDataPacket[]>('SELECT id,email,display_name,password_hash FROM ox_users WHERE email=?', [parsed.data.email.toLowerCase()]);
    const row = rows[0];
    const [salt, hash] = row ? row.password_hash.split(':') : ['00000000000000000000000000000000', '0'.repeat(128)];
    const actual = await deriveKey(parsed.data.password, salt, 64) as Buffer;
    if (!row || !timingSafeEqual(actual, Buffer.from(hash, 'hex'))) { res.status(401).json({ error: 'Invalid email or password.' }); return; }
    const user = { uid: row.id, email: row.email, displayName: row.display_name, photoURL: null };
    await revokeSession(req);
    await createSession(res, user);
    res.json(user);
  });
  route('post', '/api/auth/logout', async (req, res) => { await revokeSession(req); res.clearCookie(sessionCookie, { path: '/' }); res.json({ ok: true }); });
  route('get', '/api/data/preferences', async (req, res) => {
    const { user } = await getDatabaseSession(req, res);
    if (!user) { res.json(defaultPreferences); return; }
    const [rows] = await pool.execute<RowDataPacket[]>('SELECT preferences FROM ox_users WHERE id=?', [user.uid]);
    res.json(rows[0] ? decodeJson(rows[0].preferences) : defaultPreferences);
  });
  route('put', '/api/data/preferences', async (req, res) => {
    const { user } = await getDatabaseSession(req, res);
    if (!user) { res.status(401).json({ error: 'Sign in to save preferences.' }); return; }
    const parsed = z.object({ theme: z.enum(['light','dark','system']).optional(), defaultMode: z.enum(['quick','focus','research','academic','writing','coding']).optional(), defaultModel: z.string().max(64).optional() }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid preferences.' }); return; }
    await pool.execute('UPDATE ox_users SET preferences=JSON_MERGE_PATCH(preferences,?) WHERE id=?', [JSON.stringify(parsed.data), user.uid]);
    res.json({ ok: true });
  });
  route('get', '/api/data/:kind', async (req, res) => {
    const kind = kinds.parse(req.params.kind);
    const parent = req.query.parent ? idSchema.parse(req.query.parent) : '';
    const { owner } = await getDatabaseSession(req, res);
    const [rows] = await pool.execute<RowDataPacket[]>('SELECT payload FROM ox_records WHERE owner_id=? AND kind=? AND parent_id=? ORDER BY updated_at DESC', [owner, kind, parent]);
    res.json(rows.map(row => decodeJson(row.payload)));
  });
  route('put', '/api/data/:kind/:id', async (req, res) => {
    const kind = kinds.parse(req.params.kind);
    const id = idSchema.parse(req.params.id);
    const parent = req.query.parent ? idSchema.parse(req.query.parent) : '';
    const payload = z.object({ id: idSchema }).passthrough().parse(req.body);
    if (payload.id !== id) { res.status(400).json({ error: 'Record ID mismatch.' }); return; }
    const { owner } = await getDatabaseSession(req, res);
    await pool.execute('INSERT INTO ox_records(owner_id,kind,parent_id,id,payload) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE payload=VALUES(payload)', [owner, kind, parent, id, JSON.stringify(payload)]);
    res.json({ ok: true });
  });
  route('delete', '/api/data/:kind/:id', async (req, res) => {
    const kind = kinds.parse(req.params.kind);
    const id = idSchema.parse(req.params.id);
    const parent = req.query.parent ? idSchema.parse(req.query.parent) : '';
    const { owner } = await getDatabaseSession(req, res);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute('DELETE FROM ox_records WHERE owner_id=? AND kind=? AND parent_id=? AND id=?', [owner, kind, parent, id]);
      const child: Kind | null = kind === 'conversations' ? 'messages' : kind === 'spaces' ? 'documents' : null;
      if (child) await connection.execute('DELETE FROM ox_records WHERE owner_id=? AND kind=? AND parent_id=?', [owner, child, id]);
      if (kind === 'conversations') {
        for (const table of ['ox_task_checkpoints','ox_knowledge_proposals','ox_experiences','ox_run_passes','ox_intelligence_runs','ox_evidence_files','ox_evidence']) await connection.execute(`DELETE FROM ${table} WHERE owner_id=? AND case_id=?`, [owner, id]);
        for (const table of ['ox_bd_cases','ox_bd_studies']) await connection.execute(`DELETE FROM ${table} WHERE owner_id=? AND id=?`, [owner,id]);
        await connection.execute('INSERT IGNORE INTO ox_vector_cleanup(owner_id,case_id) VALUES(?,?)', [owner,id]);
      }
      await connection.commit();
    } catch (err) { await connection.rollback(); throw err; }
    finally { connection.release(); }
    if (kind === 'conversations') { try{hybridIndex().removeCase(owner,id);}catch(error){console.warn('Local index cleanup failed:',error);} await flushVectorCleanup(); }
    res.json({ ok: true });
  });
  route('get', '/api/brain/:caseId', async (req, res) => {
    const { owner } = await getDatabaseSession(req, res);
    const caseId = idSchema.parse(req.params.caseId);
    const [evidence] = await pool.execute<RowDataPacket[]>('SELECT id,name,sha256,created_at FROM ox_evidence WHERE owner_id=? AND case_id=? ORDER BY created_at', [owner,caseId]);
    const [runs] = await pool.execute<RowDataPacket[]>('SELECT id,agent,objective,assessment,evidence_refs,retrieval_mode,status,created_at,finished_at,performance_metrics FROM ox_intelligence_runs WHERE owner_id=? AND case_id=? ORDER BY created_at DESC', [owner,caseId]);
    const [passes] = await pool.execute<RowDataPacket[]>('SELECT run_id,agent,model,assessment FROM ox_run_passes WHERE owner_id=? AND case_id=? ORDER BY id', [owner,caseId]);
    const [experiences] = await pool.execute<RowDataPacket[]>('SELECT id,run_id,lesson,source_refs,review_status,created_at FROM ox_experiences WHERE owner_id=? AND case_id=? ORDER BY created_at DESC', [owner,caseId]);
    const [files] = await pool.execute<RowDataPacket[]>('SELECT id,evidence_id,name,mime_type,sha256,OCTET_LENGTH(content) AS size_bytes,extraction FROM ox_evidence_files WHERE owner_id=? AND case_id=? ORDER BY created_at DESC',[owner,caseId]);
    const [proposals]=await pool.execute<RowDataPacket[]>('SELECT run_id,proposal,status FROM ox_knowledge_proposals WHERE owner_id=? AND case_id=? ORDER BY created_at DESC LIMIT 10',[owner,caseId]);
    res.json({ proposals, hybrid:hybridIndex().stats(owner,caseId), evidence, runs: runs.map(run => ({ ...run, performance_metrics: decodeJson(run.performance_metrics), passes: passes.filter(pass => pass.run_id === run.id) })), experiences, files, vector: await vectorMemoryStatus(owner,caseId) });
  });
  route('get','/api/brain/:caseId/files/:id',async(req,res)=>{
    const {owner}=await getDatabaseSession(req,res);
    const caseId=idSchema.parse(req.params.caseId);const id=z.string().uuid().parse(req.params.id);
    const [rows]=await pool.execute<RowDataPacket[]>('SELECT name,content FROM ox_evidence_files WHERE owner_id=? AND case_id=? AND id=?',[owner,caseId,id]);
    if(!rows[0]){res.status(404).json({error:'Evidence file not found.'});return;}
    res.attachment(rows[0].name);res.type('application/octet-stream');res.send(rows[0].content);
  });
  route('post', '/api/brain/:caseId/experience', async (req, res) => {
    const { owner } = await getDatabaseSession(req, res);
    const caseId = idSchema.parse(req.params.caseId);
    const input = z.object({ runId: z.string().uuid(), lesson: z.string().trim().min(10).max(2000) }).parse(req.body);
    const [runs] = await pool.execute<RowDataPacket[]>('SELECT evidence_refs FROM ox_intelligence_runs WHERE owner_id=? AND case_id=? AND id=? AND status=\'completed\'', [owner,caseId,input.runId]);
    if (!runs[0]) { res.status(404).json({ error: 'Completed assessment not found in this case.' }); return; }
    const id = randomUUID();
    await pool.execute('INSERT INTO ox_experiences(id,owner_id,case_id,run_id,lesson,source_refs,review_status) VALUES(?,?,?,?,?,?,?)', [id,owner,caseId,input.runId,input.lesson,JSON.stringify(decodeJson(runs[0].evidence_refs)),'human_reviewed']);
    await pool.execute("UPDATE ox_knowledge_proposals SET status='human_reviewed' WHERE owner_id=? AND case_id=? AND run_id=?",[owner,caseId,input.runId]);
    res.json({ id });
  });
  route('get', '/api/bd', async (req, res) => {
    const { owner } = await getDatabaseSession(req,res);
    const [cases] = await pool.execute<RowDataPacket[]>('SELECT id,title,category,objective,agent,created_at FROM ox_bd_cases WHERE owner_id=? ORDER BY created_at DESC', [owner]);
    const [studies] = await pool.execute<RowDataPacket[]>(`SELECT s.id,s.title,s.category,s.source_kind,s.source_url,s.source_date,s.appeal_status,s.reference_outcome,s.review_lesson,s.privacy_review,s.verification_status,s.training_eligible,s.created_at,
      (SELECT r.id FROM ox_intelligence_runs r WHERE r.owner_id=s.owner_id AND r.case_id=s.id AND r.status='completed' AND r.agent='dual' ORDER BY r.finished_at DESC,r.id DESC LIMIT 1) AS completed_run_id,
      (SELECT r.assessment FROM ox_intelligence_runs r WHERE r.owner_id=s.owner_id AND r.case_id=s.id AND r.status='completed' AND r.agent='dual' ORDER BY r.finished_at DESC,r.id DESC LIMIT 1) AS assessment
      FROM ox_bd_studies s WHERE s.owner_id=? ORDER BY s.created_at DESC`,[owner]);
    res.json({ cases, studies, sources: BD_SOURCES, curriculum: BD_CURRICULUM });
  });
  route('post', '/api/bd/cases', async (req,res) => {
    const { owner } = await getDatabaseSession(req,res);
    const input = z.object({ title:z.string().trim().min(3).max(200), category:z.enum(BD_CATEGORIES), objective:z.string().trim().min(10).max(4000), authorization:z.string().trim().min(10).max(2000), scope:z.string().trim().min(10).max(2000), agent:z.enum(['argus','spectra','dual']), confirmed:z.literal(true) }).parse(req.body);
    const id = `bd-case-${randomUUID()}`;
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute('INSERT INTO ox_bd_cases(id,owner_id,title,category,objective,authorization,permitted_scope,agent) VALUES(?,?,?,?,?,?,?,?)',[id,owner,input.title,input.category,input.objective,input.authorization,input.scope,input.agent]);
      const conversation = await createBdConversation(connection,owner,id,input.title,input.agent,'investigation');
      await connection.commit();
      res.json({ conversation, prompt: input.objective });
    } catch (err) { await connection.rollback(); throw err; } finally { connection.release(); }
  });
  route('post', '/api/bd/studies', async (req,res) => {
    const { owner } = await getDatabaseSession(req,res);
    const input = z.object({ title:z.string().trim().min(3).max(200),category:z.enum(BD_CATEGORIES),sourceKind:z.enum(['public','synthetic']),sourceUrl:z.string().max(600),sourceDate:z.string().max(40),evidence:z.string().trim().max(60000),files:z.array(z.object({name:z.string().max(160),mimeType:z.string().max(100),kind:z.literal('binary'),content:z.string().max(8000000)})).max(4).default([]),referenceOutcome:z.string().trim().min(10).max(5000),appealStatus:z.enum(['unknown','pending','final','not applicable']),rightsConfirmed:z.literal(true),redacted:z.literal(true) }).parse(req.body);
    if (input.sourceKind === 'public' && !isRegisteredBangladeshSource(input.sourceUrl)) { res.status(400).json({error:'Use an HTTPS document link from the Bangladesh source registry.'}); return; }
    if(input.evidence.length < 30 && !input.files.length) {res.status(400).json({error:'Provide evidence text or at least one file.'});return;}
    const documents = await Promise.all(input.files.map(file=>extractEvidenceFile(file,owner)));
    const id = `bd-study-${randomUUID()}`;
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute('INSERT INTO ox_bd_studies(id,owner_id,title,category,source_kind,source_url,source_date,evidence_text,reference_outcome,appeal_status) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,owner,input.title,input.category,input.sourceKind,input.sourceKind==='public'?input.sourceUrl:'',input.sourceDate,input.evidence,input.referenceOutcome,input.appealStatus]);
      const conversation = await createBdConversation(connection,owner,id,input.title,'dual','study');
      for (const document of documents) {
        const evidenceId = randomUUID();
        await connection.execute('INSERT IGNORE INTO ox_evidence(id,owner_id,case_id,name,content,sha256) VALUES(?,?,?,?,?,?)',[evidenceId,owner,id,document.name,document.text,tokenHash(document.name+'\n'+document.text)]);
        if(document.original) {
          const [records]=await connection.execute<RowDataPacket[]>('SELECT id FROM ox_evidence WHERE owner_id=? AND case_id=? AND sha256=?',[owner,id,tokenHash(document.name+'\n'+document.text)]);
          await connection.execute('INSERT IGNORE INTO ox_evidence_files(id,owner_id,case_id,evidence_id,name,mime_type,sha256,content,extraction) VALUES(?,?,?,?,?,?,?,?,?)',[randomUUID(),owner,id,records[0].id,document.name,document.original.mimeType,createHash('sha256').update(document.original.bytes).digest('hex'),document.original.bytes,document.original.extraction]);
        }
      }
      await connection.commit();
      res.json({ conversation, prompt:'Study the supplied case evidence, identify reliable findings, competing explanations and missing information. Compare the findings with the reference outcome during final review.' });
    } catch(err) { await connection.rollback(); throw err; } finally { connection.release(); }
  });
  route('post', '/api/bd/studies/:id/review', async (req,res) => {
    const { owner } = await getDatabaseSession(req,res);
    const id = idSchema.parse(req.params.id);
    const input = z.object({ runId:z.string().uuid(), lesson:z.string().trim().min(20).max(4000), sourceChecked:z.literal(true), privacyChecked:z.literal(true), trainingEligible:z.boolean() }).parse(req.body);
    const [runs] = await pool.execute<RowDataPacket[]>("SELECT id FROM ox_intelligence_runs WHERE id=? AND case_id=? AND owner_id=? AND status='completed' AND agent='dual'",[input.runId,id,owner]);
    if (!runs[0]) { res.status(400).json({error:'Complete a Dual Intelligence study before reviewing it.'}); return; }
    await pool.execute("UPDATE ox_bd_studies SET review_lesson=?,reviewed_run_id=?,privacy_review='human_reviewed',verification_status='human_reviewed',training_eligible=? WHERE owner_id=? AND id=?",[input.lesson,input.runId,input.trainingEligible,owner,id]);
    res.json({ok:true});
  });
  route('get','/api/bd/dataset',async(req,res)=>{
    const {owner}=await getDatabaseSession(req,res);
    const [rows]=await pool.execute<RowDataPacket[]>("SELECT id,title,category,source_kind,source_url,source_date,evidence_text,reference_outcome,review_lesson,reviewed_run_id FROM ox_bd_studies WHERE owner_id=? AND training_eligible=TRUE AND verification_status='human_reviewed' AND privacy_review='human_reviewed'",[owner]);
    const jsonl=rows.map(row=>JSON.stringify({id:row.id,jurisdiction:'Bangladesh',category:row.category,instruction:`Review ${row.title} and extract an evidence-based investigation method.`,input:row.evidence_text,output:row.review_lesson,reference_outcome:row.reference_outcome,source:{kind:row.source_kind,url:row.source_url,date:row.source_date},reviewed_run_id:row.reviewed_run_id})).join('\n');
    res.setHeader('Content-Type','application/x-ndjson; charset=utf-8');
    res.setHeader('Content-Disposition','attachment; filename="openex-bd-reviewed.jsonl"');
    res.send(jsonl ? `${jsonl}\n` : '');
  });
}

async function relatedStudyMethods(owner:string,caseId:string,category:string) {
  const [rows]=await pool.execute<RowDataPacket[]>("SELECT id,title,review_lesson FROM ox_bd_studies WHERE owner_id=? AND id<>? AND category=? AND privacy_review='human_reviewed' AND verification_status='human_reviewed' ORDER BY created_at DESC LIMIT 5",[owner,caseId,category]);
  return rows.map(row=>`Related study ${row.title} [${row.id}]: ${row.review_lesson}`);
}

export async function getBangladeshContext(owner:string,caseId:string) {
  if (caseId.startsWith('bd-study-')) {
    const [rows]=await pool.execute<RowDataPacket[]>('SELECT * FROM ox_bd_studies WHERE owner_id=? AND id=?',[owner,caseId]);
    const row=rows[0];
    if (!row) throw new Error('Bangladesh study scope not found.');
    return {kind:'study' as const,category:String(row.category),scope:'Study only the de-identified material supplied for this registered study.',objective:String(row.title),authorization:'Document-use and redaction attested by the owner.',sourceUrl:String(row.source_url),sourceDate:String(row.source_date),sourceKind:String(row.source_kind),evidence:String(row.evidence_text),referenceOutcome:String(row.reference_outcome),appealStatus:String(row.appeal_status),lessons:await relatedStudyMethods(owner,caseId,String(row.category))};
  }
  if (caseId.startsWith('bd-case-')) {
    const [rows]=await pool.execute<RowDataPacket[]>('SELECT * FROM ox_bd_cases WHERE owner_id=? AND id=?',[owner,caseId]);
    const row=rows[0];
    if(!row) throw new Error('Bangladesh investigation intake not found.');
    const [lessons]=await pool.execute<RowDataPacket[]>("SELECT review_lesson,source_url,source_kind FROM ox_bd_studies WHERE owner_id=? AND category=? AND privacy_review='human_reviewed' AND verification_status='human_reviewed' ORDER BY created_at DESC LIMIT 3",[owner,row.category]);
    return {kind:'investigation' as const,category:String(row.category),scope:String(row.permitted_scope),objective:String(row.objective),authorization:String(row.authorization),sourceUrl:'',sourceDate:'',sourceKind:'',evidence:'',referenceOutcome:'',appealStatus:'unknown',lessons:[...await relatedStudyMethods(owner,caseId,String(row.category)),...lessons.map(x=>`${x.review_lesson} (${x.source_kind==='synthetic'?'synthetic practice':x.source_url})`)]};
  }
  return null;
}

export async function prepareBrainRun(owner: string, caseId: string, agent: string, objective: string, documents: EvidenceDocument[], signal?: AbortSignal, id: string = randomUUID(), semantic = false, metadata?:{source?:string;date?:string;jurisdiction?:string}) {
  signal?.throwIfAborted();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    for (const document of documents) {
      const hash = tokenHash(`${document.name}\n${document.text}`);
      await connection.execute('INSERT IGNORE INTO ox_evidence(id,owner_id,case_id,name,content,sha256) VALUES(?,?,?,?,?,?)', [randomUUID(),owner,caseId,document.name,document.text,hash]);
      if(document.original){
        const [rows]=await connection.execute<RowDataPacket[]>('SELECT id FROM ox_evidence WHERE owner_id=? AND case_id=? AND sha256=?',[owner,caseId,hash]);
        if(rows[0])await connection.execute('INSERT IGNORE INTO ox_evidence_files(id,owner_id,case_id,evidence_id,name,mime_type,sha256,content,extraction) VALUES(?,?,?,?,?,?,?,?,?)',[randomUUID(),owner,caseId,rows[0].id,document.name,document.original.mimeType,createHash('sha256').update(document.original.bytes).digest('hex'),document.original.bytes,document.original.extraction]);
      }
    }
    const [rows] = await connection.execute<RowDataPacket[]>('SELECT id,name,content,sha256 FROM ox_evidence WHERE owner_id=? AND case_id=? ORDER BY created_at DESC LIMIT 100', [owner,caseId]);
    const words = objective.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
    const supplied = new Set(documents.map(document=>tokenHash(document.name+'\n'+document.text)));
    const scored=rows.map(row=>{
      const content=(row.name+' '+row.content).toLowerCase();
      return {row,score:words.filter(word=>content.includes(word)).length,supplied:supplied.has(row.sha256)};
    });
    const candidates=scored.sort((a,b)=>Number(b.supplied)-Number(a.supplied)||b.score-a.score).map(({row})=>({id:String(row.id),name:String(row.name),text:String(row.content),kind:'evidence' as const}));
    const [reviewed] = await connection.execute<RowDataPacket[]>('SELECT id,lesson FROM ox_experiences WHERE owner_id=? AND case_id=? AND review_status=\'human_reviewed\' ORDER BY created_at DESC LIMIT 100', [owner,caseId]);
    const experiences = reviewed.map(row => ({ id: String(row.id), name: 'Reviewed lesson', text: String(row.lesson), kind: 'experience' as const }));
    // Commit archived evidence before potentially slow optional inference.
    await connection.commit();
    let ranked: {id: string; name: string; text: string}[] = candidates.slice(0,Math.max(5,documents.length));
    let lessons = experiences.slice(0,3).map(row => row.text);
    let retrieval = 'MySQL keyword memory';
    let rag:Progress['rag'];
    try {
      const local=hybridIndex();
      const indexed=local.index(owner,caseId,candidates.map(row=>({id:row.id,name:row.name,text:row.text,type:row.name.includes('.')?row.name.split('.').at(-1)?.toLowerCase():'text',jurisdiction:metadata?.jurisdiction,...(row.name.startsWith('BD study ') ? {source:metadata?.source,date:metadata?.date}: {})})));
      const [knowledge]=await pool.execute<RowDataPacket[]>("SELECT id,case_id,lesson FROM ox_experiences WHERE owner_id=? AND review_status='human_reviewed' UNION ALL SELECT id,id AS case_id,review_lesson AS lesson FROM ox_bd_studies WHERE owner_id=? AND privacy_review='human_reviewed' AND verification_status='human_reviewed' AND review_lesson IS NOT NULL LIMIT 500",[owner,owner]);
      for(const item of knowledge)local.index(owner,item.case_id,[{id:item.id,name:'Reviewed investigation method',text:item.lesson,classification:'reviewed_method',verification:'human_reviewed'}]);
      const result=await local.retrieve(owner,caseId,objective,semantic,signal);
      const grouped=new Map<string,{id:string;name:string;text:string}>();
      const currentEvidence=new Set(candidates.map(candidate=>candidate.id));
      for(const hit of result.hits.filter(item=>currentEvidence.has(item.document_id))){const citation='[Document '+hit.document_id+(hit.page?' page '+hit.page:'')+' offset '+hit.offset+(hit.source!==hit.document_id?' source '+hit.source:'')+(hit.publication_date?' date '+hit.publication_date:'')+'] '+hit.body;const existing=grouped.get(hit.document_id);if(!existing)grouped.set(hit.document_id,{id:hit.document_id,name:hit.title,text:citation});else if(existing.text.length<2200)existing.text+='\n'+citation;}
      const selected=new Map(grouped);
      for(const candidate of candidates)if(supplied.has(rows.find(row=>row.id===candidate.id)?.sha256)&&!selected.has(candidate.id))selected.set(candidate.id,candidate);
      if(selected.size)ranked=[...selected.values()].slice(0,Math.max(5,documents.length));
      const reviewedIds=new Set(knowledge.map(item=>String(item.id)));
      lessons=[...lessons,...result.knowledge.filter(hit=>reviewedIds.has(hit.document_id)).slice(0,3).map(hit=>'Reviewed method from case '+hit.case_id+' [document '+hit.document_id+']: '+hit.body)];
      retrieval=result.semantic?'SQLite FTS5 + EmbeddingGemma RRF':'SQLite FTS5 lexical memory';
      rag={...local.stats(owner,caseId),...indexed,latencyMs:result.latencyMs,semantic:result.semantic,cacheHit:result.cacheHit};
    }catch(error){signal?.throwIfAborted();console.warn('Hybrid index unavailable, using archive:',error instanceof Error?error.message:error);}
    try {
      const semantic = process.env.OPENEX_INLINE_SEMANTIC === "true" ? await retrieveSemanticMemory(owner, caseId, objective, [...experiences, ...candidates],signal) : null;
      if (semantic) {
        const selected = new Map(semantic.documents.slice(0,4).map(row => [row.id,row] as const));
        ranked = [...selected.values(), ...candidates.filter(row => !selected.has(row.id))].slice(0,5);
        if (semantic.lessons.length) lessons = semantic.lessons;
        retrieval = 'MySQL + Qdrant semantic memory';
      }
    } catch (err) {
      console.warn('Semantic retrieval unavailable; using MySQL:', err instanceof Error ? err.message : err);
    }
    signal?.throwIfAborted();
    await connection.execute('INSERT INTO ox_intelligence_runs(id,owner_id,case_id,agent,objective,evidence_refs,retrieval_mode) VALUES(?,?,?,?,?,?,?)', [id,owner,caseId,agent,objective,JSON.stringify(ranked.map(row => row.id)),retrieval]);
    return { id, documents: ranked, lessons, retrieval, rag };
  } catch (err) { await connection.rollback(); throw err; }
  finally { connection.release(); }
}

export async function finishBrainRun(id: string, status: 'completed' | 'failed' | 'cancelled', assessment: string | null, metrics?: Progress) {
  await pool.execute('UPDATE ox_intelligence_runs SET status=?, assessment=?, finished_at=NOW(), performance_metrics=? WHERE id=?', [status, assessment, metrics?JSON.stringify(metrics):null, id]);
  if(status==='completed'&&assessment){const lesson=assessment.match(/#{1,6}\s*Lessons learned[^\n]*\n([\s\S]*?)(?=\n#{1,6}\s|$)/i)?.[1]?.trim();const proposal=lesson||assessment;await pool.execute("INSERT IGNORE INTO ox_knowledge_proposals(run_id,owner_id,case_id,proposal) SELECT id,owner_id,case_id,? FROM ox_intelligence_runs WHERE id=?",[proposal.slice(0,8000),id]);}
}

export async function saveBrainPass(runId: string, agent: string, model: string, assessment: string) {
  await pool.execute(`INSERT INTO ox_run_passes(run_id,owner_id,case_id,agent,model,assessment) SELECT id,owner_id,case_id,?,?,? FROM ox_intelligence_runs WHERE id=? AND status='running'`, [agent,model,assessment,runId]);
}


export async function loadCheckpoint(owner:string,caseId:string,phase:string,inputHash:string,model:string){
  const [rows]=await pool.execute<RowDataPacket[]>("SELECT c.assessment,c.model FROM ox_task_checkpoints c JOIN ox_intelligence_runs r ON r.id=c.run_id WHERE c.owner_id=? AND c.case_id=? AND c.phase=? AND c.input_hash=? AND c.model=? AND (r.status IN ('failed','cancelled') OR (r.status='running' AND r.created_at<DATE_SUB(NOW(),INTERVAL 10 MINUTE))) ORDER BY r.created_at DESC LIMIT 1",[owner,caseId,phase,inputHash,model]);
  return rows[0] as {assessment:string;model:string}|undefined;
}
export async function saveCheckpoint(runId:string,phase:string,inputHash:string,model:string,assessment:string){
  await pool.execute('INSERT IGNORE INTO ox_task_checkpoints(run_id,owner_id,case_id,phase,input_hash,model,assessment) SELECT id,owner_id,case_id,?,?,?,? FROM ox_intelligence_runs WHERE id=?',[phase,inputHash,model,assessment,runId]);
}

export async function findArchivedEvidence(owner:string,caseId:string,attachment:{name:string;kind:string;content:string;mimeType:string}):Promise<EvidenceDocument|undefined>{
  const bytes=Buffer.from(attachment.content,attachment.kind==='text'?'utf8':'base64');
  const hash=createHash('sha256').update(bytes).digest('hex');
  const [rows]=await pool.execute<RowDataPacket[]>('SELECT e.content,f.extraction FROM ox_evidence_files f JOIN ox_evidence e ON e.id=f.evidence_id WHERE f.owner_id=? AND f.case_id=? AND f.sha256=? AND f.name=? AND f.mime_type=? LIMIT 1',[owner,caseId,hash,attachment.name,attachment.mimeType]);
  return rows[0]?{name:attachment.name,text:String(rows[0].content),original:{bytes,mimeType:attachment.mimeType,extraction:String(rows[0].extraction)}}:undefined;
}

export async function isPrivateCase(owner:string,caseId:string){
  const [records]=await pool.execute<RowDataPacket[]>("SELECT payload FROM ox_records WHERE owner_id=? AND kind='conversations' AND id=? LIMIT 1",[owner,caseId]);
  if(records[0]&&decodeJson(records[0].payload)?.localOnly)return true;
  const [evidence]=await pool.execute<RowDataPacket[]>('SELECT 1 FROM ox_evidence WHERE owner_id=? AND case_id=? LIMIT 1',[owner,caseId]);
  return evidence.length>0;
}
