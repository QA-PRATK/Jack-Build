import crypto from 'crypto';
import fs from 'fs';
import { PassThrough, Readable, Transform, TransformCallback, pipeline } from 'stream';
import { promisify } from 'util';
import zlib from 'zlib';
import { BSON } from 'mongodb';
import { AppError } from '../../middleware/error';

const { EJSON } = BSON;
const pipe = promisify(pipeline);

/**
 * Backup file layout:
 *   "SBBK" | version (1 byte) | encrypted flag (1 byte) | 2 spare bytes
 *   [if encrypted: salt (16) | iv (12)]
 *   gzip( one JSON document per line: a header, then every record, then an "end" line with a checksum )
 *   [if encrypted: the whole gzip stream is AES-256-GCM encrypted, followed by a 16-byte authentication tag]
 * The key comes from the person's password with scrypt. A wrong password, or any change to the file, fails the tag.
 *
 * Records keep their exact database types (ids, dates, whole numbers vs decimals). The header and end lines are
 * plain JSON, so they can be read by anything.
 */
const MAGIC = Buffer.from('SBBK');
export const FORMAT_VERSION = 1;
export const FORMAT_NAME = 'shopbilling-backup';

class GcmEncrypt extends Transform {
  private c: crypto.CipherGCM;
  constructor(key: Buffer, iv: Buffer) { super(); this.c = crypto.createCipheriv('aes-256-gcm', key, iv); }
  _transform(chunk: Buffer, _e: BufferEncoding, cb: TransformCallback) { cb(null, this.c.update(chunk)); }
  _flush(cb: TransformCallback) { this.push(this.c.final()); this.push(this.c.getAuthTag()); cb(); }
}

/** Holds back the last 16 bytes (the tag) until the end, then checks them. Nothing is trusted until that check passes. */
class GcmDecrypt extends Transform {
  private d: crypto.DecipherGCM;
  private tail = Buffer.alloc(0);
  constructor(key: Buffer, iv: Buffer) { super(); this.d = crypto.createDecipheriv('aes-256-gcm', key, iv); }
  _transform(chunk: Buffer, _e: BufferEncoding, cb: TransformCallback) {
    const all = Buffer.concat([this.tail, chunk]);
    const keep = Math.min(16, all.length);
    this.tail = all.subarray(all.length - keep);
    const body = all.subarray(0, all.length - keep);
    cb(null, body.length ? this.d.update(body) : undefined);
  }
  _flush(cb: TransformCallback) {
    try { this.d.setAuthTag(this.tail); this.push(this.d.final()); cb(); } catch (e) { cb(e as Error); }
  }
}

const deriveKey = (password: string, salt: Buffer) => crypto.scryptSync(password, salt, 32);
const isDoc = (line: string) => line.startsWith('{"t":"doc"');

/** Writes a backup file. `records` are the header and one entry per record; the checksum line is added here. */
export async function writeBackupFile(filePath: string, records: AsyncIterable<Record<string, unknown>>, password?: string): Promise<void> {
  const hash = crypto.createHash('sha256');
  let docs = 0;
  async function* lines() {
    for await (const rec of records) {
      const line = EJSON.stringify(rec, { relaxed: rec.t !== 'doc' }) + '\n';
      hash.update(line);
      if (rec.t === 'doc') docs++;
      yield line;
    }
    yield EJSON.stringify({ t: 'end', docs, sha256: hash.digest('hex') }) + '\n';
  }

  const tmp = `${filePath}.partial`;
  const out = fs.createWriteStream(tmp);
  const head = Buffer.alloc(8);
  MAGIC.copy(head); head[4] = FORMAT_VERSION; head[5] = password ? 1 : 0;
  try {
    await new Promise<void>((res, rej) => out.write(head, (e) => (e ? rej(e) : res())));
    const stages: any[] = [Readable.from(lines()), zlib.createGzip()];
    if (password) {
      const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
      await new Promise<void>((res, rej) => out.write(Buffer.concat([salt, iv]), (e) => (e ? rej(e) : res())));
      stages.push(new GcmEncrypt(deriveKey(password, salt), iv));
    }
    await (pipe as any)(...stages, out);
    await fs.promises.rename(tmp, filePath);   // a crash never leaves a half-written file with the real name
  } catch (e) {
    out.destroy();
    await fs.promises.rm(tmp, { force: true });
    throw e;
  }
}

export async function isEncrypted(filePath: string): Promise<boolean> {
  const fd = await fs.promises.open(filePath, 'r');
  try { const b = Buffer.alloc(8); await fd.read(b, 0, 8, 0); return b.subarray(0, 4).equals(MAGIC) && b[5] === 1; } finally { await fd.close(); }
}

/** Yields the raw text of each line. Throws a plain-language error if the password is wrong or the file is damaged. */
export async function* readLines(filePath: string, password?: string): AsyncGenerator<string> {
  const fd = await fs.promises.open(filePath, 'r');
  const head = Buffer.alloc(8), extra = Buffer.alloc(28);
  let encrypted = false;
  try {
    const { bytesRead } = await fd.read(head, 0, 8, 0);
    if (bytesRead < 8 || !head.subarray(0, 4).equals(MAGIC)) throw new AppError(400, 'This is not a Shop Billing backup file');
    if (head[4] > FORMAT_VERSION) throw new AppError(400, 'This backup was made by a newer version of the app. Update the app, then try again.');
    encrypted = head[5] === 1;
    if (encrypted) {
      if (!password) throw new AppError(400, 'This backup is protected by a password. Enter it to continue.', 'PASSWORD_REQUIRED');
      const r = await fd.read(extra, 0, 28, 8);
      if (r.bytesRead < 28) throw new AppError(400, 'The backup file is damaged or incomplete');
    }
  } finally { await fd.close(); }

  const stages: any[] = [fs.createReadStream(filePath, { start: encrypted ? 36 : 8 })];
  if (encrypted) stages.push(new GcmDecrypt(deriveKey(password!, extra.subarray(0, 16)), extra.subarray(16, 28)));
  stages.push(zlib.createGunzip());
  const out = new PassThrough();
  out.setEncoding('utf8');
  (pipeline as any)(...stages, out, () => undefined);

  try {
    let buf = '';
    for await (const chunk of out) {
      buf += chunk;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) { yield buf.slice(0, i); buf = buf.slice(i + 1); }
    }
    if (buf.trim()) throw new AppError(400, 'The backup file is damaged or incomplete');
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError(400, encrypted ? 'The password is wrong, or the file is damaged' : 'The backup file is damaged or incomplete');
  }
}

/** Records are read with their exact database types; the header and end lines as ordinary JSON. */
export const parseLine = (line: string): any => {
  try { return EJSON.parse(line, { relaxed: !isDoc(line) }); } catch { throw new AppError(400, 'The backup file is damaged or incomplete'); }
};

export interface BackupHeader {
  t: 'header'; format: string; version: number; createdAt: Date | string; appVersion: string; kind: string;
  shopId: string; shopCode: string; shopName: string; counts: Record<string, number>;
}

export interface Verified { header: BackupHeader; docs: number }

/**
 * Reads the whole file and checks it end to end: header, checksum and record count, and that every record
 * belongs to the shop named in the header. Nothing in the database is touched by this.
 */
export async function verifyBackupFile(filePath: string, password: string | undefined, owns: (collection: string, doc: any, shopId: string) => boolean): Promise<Verified> {
  const encrypted = await isEncrypted(filePath);
  try { return await verify(filePath, password, owns); }
  catch (e) {
    // Garbled data from a wrong key or a changed byte can look like a half-readable file before the check
    // at the end of an encrypted file catches it. Say the same thing in every such case.
    if (encrypted && e instanceof AppError && e.status === 400 && /damaged or incomplete/.test(e.message)) throw new AppError(400, 'The password is wrong, or the file is damaged');
    throw e;
  }
}

async function verify(filePath: string, password: string | undefined, owns: (collection: string, doc: any, shopId: string) => boolean): Promise<Verified> {
  const hash = crypto.createHash('sha256');
  let header: BackupHeader | undefined, docs = 0, end: any, n = 0;
  for await (const line of readLines(filePath, password)) {
    if (!line) continue;
    if (end) throw new AppError(400, 'The backup file is damaged or incomplete');
    const rec = parseLine(line);
    if (n++ === 0) {
      if (rec?.t !== 'header' || rec.format !== FORMAT_NAME) throw new AppError(400, 'This is not a Shop Billing backup file');
      header = rec as BackupHeader;
      header.shopId = String(header.shopId);
    } else if (rec?.t === 'doc') {
      if (!rec.c || typeof rec.d !== 'object' || !owns(rec.c, rec.d, header!.shopId)) throw new AppError(400, 'This backup contains records that do not belong to its shop, so it was not restored.');
      docs++;
    } else if (rec?.t === 'end') {
      end = rec;
      continue;
    } else throw new AppError(400, 'The backup file is damaged or incomplete');
    hash.update(line + '\n');
  }
  if (!header || !end || end.docs !== docs || end.sha256 !== hash.digest('hex')) throw new AppError(400, 'The backup file is damaged or incomplete');
  return { header, docs };
}
