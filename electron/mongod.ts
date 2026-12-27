import { spawn, ChildProcess } from 'child_process';
import { app } from 'electron';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { MongoClient } from 'mongodb';

const PORT = 27018; // not the default 27017, so it never clashes with a MongoDB the user may already have
let proc: ChildProcess | null = null;

export async function startMongo(dbPath: string): Promise<string> {
  fs.mkdirSync(dbPath, { recursive: true });
  const bin = app.isPackaged
    ? path.join(process.resourcesPath, 'mongod', 'mongod.exe')
    : path.join(__dirname, '../../resources/mongod/mongod.exe');
  if (!fs.existsSync(bin)) throw new Error(`mongod.exe not found at ${bin}`);

  proc = spawn(bin, [
    '--dbpath', dbPath, '--port', String(PORT), '--bind_ip', '127.0.0.1',
    '--replSet', 'rs0', '--wiredTigerCacheSizeGB', '0.5',
  ], { windowsHide: true });
  proc.on('exit', (code) => console.log('mongod exited', code));

  await waitForPort();

  // A single-node replica set is required for transactions. Initiate it once (idempotent).
  const direct = new MongoClient(`mongodb://127.0.0.1:${PORT}/?directConnection=true`);
  await direct.connect();
  try {
    await direct.db('admin').command({ replSetGetStatus: 1 });
  } catch {
    await direct.db('admin').command({
      replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: `127.0.0.1:${PORT}` }] },
    });
  }
  await direct.close();
  return `mongodb://127.0.0.1:${PORT}/shopbilling?replicaSet=rs0`;
}

export function stopMongo(): void {
  proc?.kill();
  proc = null;
}

async function waitForPort(retries = 60): Promise<void> {
  for (let i = 0; i < retries; i++) {
    const ok = await new Promise<boolean>((resolve) => {
      const s = net.connect(PORT, '127.0.0.1');
      s.once('connect', () => { s.end(); resolve(true); });
      s.once('error', () => resolve(false));
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('The local database did not start in time');
}
