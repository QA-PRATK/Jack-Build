import { ChildProcess, spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { MongoClient } from 'mongodb';

export interface LocalMongo { uri: string; stop(): Promise<void> }

/**
 * Starts the bundled MongoDB so that only this app can use it:
 *  - it listens on 127.0.0.1 only,
 *  - it demands a username and password, generated on first run and kept in the app's own data folder,
 *  - it runs as a single-node replica set (needed for transactions), which MongoDB only allows with a key file.
 * Starting it again later reuses the same files, so this is safe to call on every launch.
 */
export async function startLocalMongo(opts: { binary: string; dbPath: string; dataDir: string; port?: number }): Promise<LocalMongo> {
  const port = opts.port ?? 27018;
  if (!fs.existsSync(opts.binary)) throw new Error(`The database program was not found at ${opts.binary}`);
  fs.mkdirSync(opts.dbPath, { recursive: true });
  fs.mkdirSync(opts.dataDir, { recursive: true });

  const keyFile = path.join(opts.dataDir, 'db.key');
  const credFile = path.join(opts.dataDir, 'db-credentials.json');
  if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(756).toString('base64'), { mode: 0o600 });
  if (!fs.existsSync(credFile)) fs.writeFileSync(credFile, JSON.stringify({ user: 'shopbilling', password: crypto.randomBytes(24).toString('hex') }), { mode: 0o600 });
  const { user, password } = JSON.parse(fs.readFileSync(credFile, 'utf8')) as { user: string; password: string };

  const proc: ChildProcess = spawn(opts.binary, [
    '--dbpath', opts.dbPath, '--port', String(port), '--bind_ip', '127.0.0.1', '--replSet', 'rs0', '--keyFile', keyFile,
    '--wiredTigerCacheSizeGB', '0.5', '--setParameter', 'transactionLifetimeLimitSeconds=900',
  ], { windowsHide: true, stdio: 'ignore' });
  const exited = new Promise<void>((resolve) => proc.once('exit', () => resolve()));
  const stop = async () => { if (proc.exitCode === null) { proc.kill(); await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]); } };

  try {
    await waitForPort(port, proc);
    const url = `mongodb://127.0.0.1:${port}/?directConnection=true`;
    const asApp = () => new MongoClient(url, { auth: { username: user, password }, authSource: 'admin', serverSelectionTimeoutMS: 5000 });
    const ready = async () => { const c = asApp(); try { await c.connect(); await c.db('admin').command({ ping: 1 }); return true; } catch { return false; } finally { await c.close().catch(() => undefined); } };

    if (!(await ready())) {
      // First start: MongoDB lets a connection from this computer set up the first user, once.
      const bare = new MongoClient(url, { serverSelectionTimeoutMS: 5000 });
      await bare.connect();
      try {
        const admin = bare.db('admin');
        try { await admin.command({ replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: `127.0.0.1:${port}` }] } }); } catch (e: any) { if (e?.code !== 23 && !/already initialized/i.test(String(e?.message))) throw e; }
        for (let i = 0; i < 60; i++) { if ((await admin.command({ hello: 1 })).isWritablePrimary) break; await new Promise((r) => setTimeout(r, 500)); }
        await admin.command({ createUser: user, pwd: password, roles: [{ role: 'root', db: 'admin' }] });
      } catch (e: any) {
        // "Unauthorized" here means the database already has its user, and we no longer have that user's password
        if (e?.code === 13) throw new Error('The database already has a user but its password file is missing. Restore the data folder or a backup.');
        throw e;
      } finally { await bare.close().catch(() => undefined); }
      if (!(await ready())) throw new Error('The database started but would not accept its own password');
    }
    return { uri: `mongodb://${user}:${password}@127.0.0.1:${port}/shopbilling?replicaSet=rs0&authSource=admin`, stop };
  } catch (e) { await stop(); throw e; }
}

async function waitForPort(port: number, proc: ChildProcess, tries = 120): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (proc.exitCode !== null) throw new Error('The database program stopped right after starting');
    const ok = await new Promise<boolean>((resolve) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.end(); resolve(true); }); s.once('error', () => resolve(false)); });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('The database did not start in time');
}
