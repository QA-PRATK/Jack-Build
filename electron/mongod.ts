import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import { LocalMongo, startLocalMongo } from '../server/db/localMongo';

let running: LocalMongo | undefined;

export async function startMongo(dataDir: string): Promise<string> {
  const binary = app.isPackaged ? path.join(process.resourcesPath, 'mongod', 'mongod.exe') : path.join(__dirname, '../../resources/mongod/mongod.exe');
  if (!fs.existsSync(binary)) throw new Error(`mongod.exe not found at ${binary}`);
  running = await startLocalMongo({ binary, dbPath: path.join(dataDir, 'db'), dataDir });
  return running.uri;
}

export async function stopMongo(): Promise<void> { await running?.stop(); running = undefined; }
