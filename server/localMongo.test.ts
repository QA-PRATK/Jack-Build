/**
 * Starts the real MongoDB binary the way the installed app does. Skipped unless MONGOD_BIN points at one:
 *   MONGOD_BIN=/path/to/mongod npm test
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { MongoClient } from 'mongodb';
import { afterAll, describe, expect, it } from 'vitest';
import { LocalMongo, startLocalMongo } from './db/localMongo';

const BIN = process.env.MONGOD_BIN;
const PORT = 27041;

describe.skipIf(!BIN)('locked-down local database', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-localmongo-'));
  const opts = { binary: BIN!, dbPath: path.join(dir, 'db'), dataDir: dir, port: PORT };
  let first: LocalMongo | undefined, second: LocalMongo | undefined;
  afterAll(async () => { await first?.stop(); await second?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

  it('starts, sets itself up, and refuses anyone without the password', async () => {
    first = await startLocalMongo(opts);
    expect(first.uri).toMatch(/^mongodb:\/\/shopbilling:[0-9a-f]{48}@127\.0\.0\.1:27041\/shopbilling\?replicaSet=rs0&authSource=admin$/);

    const stranger = new MongoClient(`mongodb://127.0.0.1:${PORT}/?directConnection=true`, { serverSelectionTimeoutMS: 4000 });
    await stranger.connect();
    await expect(stranger.db('shopbilling').collection('sales').insertOne({ x: 1 })).rejects.toMatchObject({ code: 13 });      // not authorized
    await expect(stranger.db('admin').admin().listDatabases()).rejects.toMatchObject({ code: 13 });
    await stranger.close();

    const wrong = new MongoClient(`mongodb://shopbilling:not-the-password@127.0.0.1:${PORT}/?directConnection=true&authSource=admin`, { serverSelectionTimeoutMS: 4000 });
    await expect(wrong.connect().then(() => wrong.db('admin').command({ ping: 1 }))).rejects.toBeTruthy();
    await wrong.close().catch(() => undefined);
  }, 90_000);

  it('works for the app, including transactions, and keeps its secrets private', async () => {
    const c = new MongoClient(first!.uri);
    await c.connect();
    const col = c.db('shopbilling').collection('probe');
    await col.insertOne({ _id: 'a' as any, n: 1 });
    const session = c.startSession();
    await session.withTransaction(async () => { await col.insertOne({ _id: 'b' as any, n: 2 }, { session }); await col.updateOne({ _id: 'a' as any }, { $inc: { n: 10 } }, { session }); });
    await session.endSession();
    expect((await col.findOne({ _id: 'a' as any }))!.n).toBe(11);
    expect(await col.countDocuments()).toBe(2);
    await c.close();

    expect(fs.readFileSync(path.join(dir, 'db.key'), 'utf8').length).toBeLessThanOrEqual(1024);
    if (process.platform !== 'win32') {
      expect(fs.statSync(path.join(dir, 'db.key')).mode & 0o077).toBe(0);                  // not readable by other users
      expect(fs.statSync(path.join(dir, 'db-credentials.json')).mode & 0o077).toBe(0);
    }
  }, 60_000);

  it('can be stopped and started again, keeping the same password and the data', async () => {
    const uri = first!.uri;
    await first!.stop(); first = undefined;
    second = await startLocalMongo(opts);
    expect(second.uri).toBe(uri);
    const c = new MongoClient(second.uri);
    await c.connect();
    expect(await c.db('shopbilling').collection('probe').countDocuments()).toBe(2);
    await c.close();
  }, 90_000);

  it('explains itself if its password file has gone missing', async () => {
    await second!.stop(); second = undefined;
    fs.rmSync(path.join(dir, 'db-credentials.json'));
    await expect(startLocalMongo(opts)).rejects.toThrow(/password file is missing|would not accept/);
  }, 90_000);
});
