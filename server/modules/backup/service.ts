import crypto from 'crypto';
import fs from 'fs';
import mongoose from 'mongoose';
import path from 'path';
import { AppError } from '../../middleware/error';
import {
  AuditLog, Buyer, CustomerPayment, InvoiceTemplate, Owner, Product, Purchase, PurchaseItem, PurchaseReturn, Sale, SalesItem, SalesReturn, Seller, Shop, ShopSettings, StockTransaction, SupplierPayment,
} from '../../models';
import { audit } from '../../utils/audit';
import { Counter } from '../../utils/numbering';
import { BackupHeader, FORMAT_NAME, FORMAT_VERSION, isEncrypted, parseLine, readLines, verifyBackupFile, writeBackupFile } from './format';

const APP_VERSION = '0.1.0';
export type Kind = 'manual' | 'auto' | 'pre-restore';
type Ctx = { shopId: string; uid: string };

interface Part { model: any; filter: (shopId: mongoose.Types.ObjectId) => Record<string, unknown>; owns: (doc: any, shopId: string) => boolean }
const scoped = (model: any): Part => ({ model, filter: (shopId) => ({ shopId }), owns: (d, id) => String(d.shopId) === id });

/** Everything that belongs to one shop. Restores can only ever touch these, and only rows carrying this shop's id. */
const PARTS: Part[] = [
  { model: Shop, filter: (id) => ({ _id: id }), owns: (d, id) => String(d._id) === id },
  scoped(Owner), scoped(Seller), scoped(Buyer), scoped(Product), scoped(Purchase), scoped(PurchaseItem), scoped(Sale), scoped(SalesItem),
  scoped(CustomerPayment), scoped(SupplierPayment), scoped(SalesReturn), scoped(PurchaseReturn), scoped(StockTransaction), scoped(InvoiceTemplate), scoped(ShopSettings), scoped(AuditLog),
  { model: Counter, filter: (id) => ({ _id: { $regex: `^${id}:` } }), owns: (d, id) => typeof d._id === 'string' && d._id.startsWith(`${id}:`) },
];
const BY_NAME = new Map(PARTS.map((p) => [p.model.collection.name as string, p]));
const owns = (collection: string, doc: any, shopId: string) => !!BY_NAME.get(collection)?.owns(doc, shopId);

const dataRoot = () => process.env.APP_DATA_DIR ?? path.join(process.cwd(), '.devdata');
export const backupDir = (shopCode: string) => path.join(dataRoot(), 'backups', shopCode);
const NAME = /^(\d{4})_(\d{8}-\d{6}(?:-[0-9a-f]{3})?)_(manual|auto|pre-restore)\.sbbackup$/;
const stamp = () => new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }).replace(/[^\d]/g, '').replace(/^(\d{8})(\d{6})$/, '$1-$2');

export interface BackupInfo { name: string; kind: Kind; size: number; createdAt: Date; encrypted: boolean }

/** A backup name from the outside is only ever used if it is this shop's, in the expected shape. */
function pathOf(shopCode: string, name: string): string {
  const m = NAME.exec(name);
  if (!m || m[1] !== shopCode) throw new AppError(404, 'Backup not found');
  const file = path.join(backupDir(shopCode), name);
  if (!fs.existsSync(file)) throw new AppError(404, 'Backup not found');
  return file;
}

async function shopOf(shopId: string) {
  const shop = await Shop.findById(shopId, { shopCode: 1, shopName: 1 }).lean();
  if (!shop) throw new AppError(404, 'Shop not found');
  return shop;
}

// ---------- create ----------
export async function createBackup(shopId: string, kind: Kind, password?: string): Promise<BackupInfo> {
  const shop = await shopOf(shopId);
  const dir = backupDir(shop.shopCode);
  await fs.promises.mkdir(dir, { recursive: true });
  let name = `${shop.shopCode}_${stamp()}_${kind}.sbbackup`;
  while (fs.existsSync(path.join(dir, name))) name = `${shop.shopCode}_${stamp()}-${crypto.randomBytes(2).toString('hex').slice(0, 3)}_${kind}.sbbackup`;
  const file = path.join(dir, name);
  const sid = new mongoose.Types.ObjectId(shopId);

  // One snapshot of the database, so a sale saved while the backup runs cannot appear without its items
  const session = await mongoose.startSession();
  session.startTransaction({ readConcern: { level: 'snapshot' } });
  try {
    const counts: Record<string, number> = {};
    for (const p of PARTS) counts[p.model.collection.name] = await p.model.collection.countDocuments(p.filter(sid), { session });
    async function* records() {
      const header: BackupHeader = { t: 'header', format: FORMAT_NAME, version: FORMAT_VERSION, createdAt: new Date(), appVersion: APP_VERSION, kind, shopId, shopCode: shop!.shopCode, shopName: shop!.shopName, counts };
      yield header as unknown as Record<string, unknown>;
      for (const p of PARTS) {
        for await (const d of p.model.collection.find(p.filter(sid), { session })) yield { t: 'doc', c: p.model.collection.name, d };
      }
    }
    await writeBackupFile(file, records(), password || undefined);
  } finally {
    await session.abortTransaction().catch(() => undefined);
    await session.endSession();
  }
  const st = await fs.promises.stat(file);
  return { name, kind, size: st.size, createdAt: st.mtime, encrypted: !!password };
}

export async function list(shopId: string): Promise<BackupInfo[]> {
  const shop = await shopOf(shopId);
  const dir = backupDir(shop.shopCode);
  if (!fs.existsSync(dir)) return [];
  const out: BackupInfo[] = [];
  for (const name of await fs.promises.readdir(dir)) {
    const m = NAME.exec(name);
    if (!m || m[1] !== shop.shopCode) continue;
    const file = path.join(dir, name), st = await fs.promises.stat(file);
    out.push({ name, kind: m[3] as Kind, size: st.size, createdAt: st.mtime, encrypted: await isEncrypted(file).catch(() => false) });
  }
  return out.sort((a, b) => +b.createdAt - +a.createdAt);
}

export async function fileFor(shopId: string, name: string) { return pathOf((await shopOf(shopId)).shopCode, name); }

export async function remove(ctx: Ctx, name: string) {
  const file = await fileFor(ctx.shopId, name);
  await fs.promises.rm(file);
  await audit(ctx, 'DELETE_BACKUP', 'Backup', ctx.shopId, { after: { name } });
}

// ---------- restore ----------
async function applyFile(session: mongoose.ClientSession, file: string, password: string | undefined): Promise<{ owners: string[] }> {
  const owners: string[] = [];
  let batch: any[] = [], current = '';
  const flush = async () => {
    if (batch.length) { await BY_NAME.get(current)!.model.collection.insertMany(batch, { session, ordered: true }); batch = []; }
  };
  for await (const line of readLines(file, password)) {
    if (!line) continue;
    const rec = parseLine(line);
    if (rec.t !== 'doc') continue;
    if (rec.c !== current || batch.length >= 1000) { await flush(); current = rec.c; }
    if (rec.c === 'owners') owners.push(rec.d.email);
    batch.push(rec.d);
  }
  await flush();
  return { owners };
}

const mapWriteError = (e: any) => {
  if (e?.code === 11000) return new AppError(409, 'The backup cannot be restored because some of its records clash with data already on this computer (for example an email address used by another shop).');
  return e;
};

/** Replaces this shop's data with the contents of a backup, all at once or not at all. */
export async function restoreFromFile(ctx: Ctx, file: string, password: string | undefined, confirmShopCode: string) {
  const shop = await shopOf(ctx.shopId);
  if (confirmShopCode !== shop.shopCode) throw new AppError(400, 'The shop ID you typed does not match. Nothing was changed.');
  const { header, docs } = await verifyBackupFile(file, password, owns);   // nothing is touched until the whole file checks out
  if (header.shopId !== ctx.shopId) throw new AppError(409, `This backup belongs to shop ${header.shopCode} (${header.shopName}) and cannot be restored into shop ${shop.shopCode}.`);

  const safety = await createBackup(ctx.shopId, 'pre-restore');   // so a restore made by mistake can itself be undone
  const sid = new mongoose.Types.ObjectId(ctx.shopId);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      for (const p of PARTS) await p.model.collection.deleteMany(p.filter(sid), { session });
      await applyFile(session, file, password);
    });
  } catch (e) { throw mapWriteError(e); } finally { await session.endSession(); }

  await audit(ctx, 'RESTORE_BACKUP', 'Backup', ctx.shopId, { after: { backupFrom: header.createdAt, records: docs, safetyCopy: safety.name } });
  await pruneKind(shop.shopCode, 'pre-restore', 5);
  return { restored: docs, backupCreatedAt: header.createdAt, safetyCopy: safety.name };
}

/** For a new or wiped computer: creates the shop from a backup. Refuses if that shop already exists here. */
export async function restoreAsNewShop(file: string, password: string | undefined) {
  const { header, docs } = await verifyBackupFile(file, password, owns);
  if (await Shop.exists({ $or: [{ _id: header.shopId }, { shopCode: header.shopCode }] })) {
    throw new AppError(409, `Shop ${header.shopCode} already exists on this computer. Sign in to it and restore from the Backup page instead.`);
  }
  const session = await mongoose.startSession();
  let owners: string[] = [];
  try {
    await session.withTransaction(async () => { owners = (await applyFile(session, file, password)).owners; });
  } catch (e) { throw mapWriteError(e); } finally { await session.endSession(); }
  return { restored: docs, shopCode: header.shopCode, shopName: header.shopName, owners };
}

// ---------- housekeeping ----------
async function pruneKind(shopCode: string, kind: Kind, keep: number) {
  const dir = backupDir(shopCode);
  const files = (await fs.promises.readdir(dir)).filter((n) => NAME.exec(n)?.[1] === shopCode && NAME.exec(n)?.[3] === kind);
  const dated = await Promise.all(files.map(async (n) => ({ n, t: (await fs.promises.stat(path.join(dir, n))).mtimeMs })));
  for (const f of dated.sort((a, b) => b.t - a.t).slice(keep)) await fs.promises.rm(path.join(dir, f.n), { force: true });
}

/** Makes an automatic backup for every shop that is due one. Returns the files it made. */
export async function runDueBackups(now = new Date()): Promise<string[]> {
  const made: string[] = [];
  for (const shop of await Shop.find({}, { shopCode: 1 }).lean()) {
    const s = await ShopSettings.findOne({ shopId: shop._id }).lean();
    const cfg = { autoEnabled: true, intervalHours: 24, keepLast: 10, ...(s?.backup ?? {}) };
    if (!cfg.autoEnabled) continue;
    try {
      const last = (await list(String(shop._id))).find((b) => b.kind === 'auto');
      if (last && +now - +last.createdAt < cfg.intervalHours * 3_600_000) continue;
      made.push((await createBackup(String(shop._id), 'auto')).name);
      await pruneKind(shop.shopCode, 'auto', cfg.keepLast);
    } catch (e: any) {
      await audit({ shopId: String(shop._id), uid: undefined as any }, 'AUTO_BACKUP_FAILED', 'Backup', shop._id, { after: { reason: String(e?.message ?? e).slice(0, 200) } }).catch(() => undefined);
    }
  }
  return made;
}

/** Checks every 10 minutes whether an automatic backup is due. The timer never keeps the app alive on its own. */
export function startBackupScheduler(): () => void {
  const tick = () => runDueBackups().catch((e) => console.error('Automatic backup check failed:', e.message));
  const first = setTimeout(tick, 60_000);
  const every = setInterval(tick, 10 * 60_000);
  first.unref(); every.unref();
  return () => { clearTimeout(first); clearInterval(every); };
}

export async function updateSettings(ctx: Ctx, input: { autoEnabled: boolean; intervalHours: number; keepLast: number }) {
  const s = await ShopSettings.findOneAndUpdate({ shopId: ctx.shopId }, { backup: input }, { new: true, upsert: true }).lean();
  await audit(ctx, 'UPDATE_BACKUP_SETTINGS', 'ShopSettings', s!._id, { after: input });
  return s!.backup;
}
export async function getSettings(shopId: string) {
  const s = await ShopSettings.findOne({ shopId }).lean();
  return { autoEnabled: true, intervalHours: 24, keepLast: 10, ...(s?.backup ?? {}) };
}

/** Streams an uploaded request body to a temporary file, refusing anything over the limit. */
export async function saveUpload(req: NodeJS.ReadableStream, tag: string, limit = 1024 * 1024 * 1024): Promise<string> {
  const dir = path.join(dataRoot(), 'backups', '.uploads');
  await fs.promises.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `${tag}-${crypto.randomBytes(6).toString('hex')}.upload`);
  const out = fs.createWriteStream(tmp);
  let size = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      req.on('data', (c: Buffer) => { size += c.length; if (size > limit) { reject(new AppError(413, 'That file is too large to be a backup')); (req as any).destroy?.(); } });
      req.on('error', reject); out.on('error', reject); out.on('finish', resolve);
      req.pipe(out);
    });
    if (size === 0) throw new AppError(400, 'No file was received');
    return tmp;
  } catch (e) { out.destroy(); await fs.promises.rm(tmp, { force: true }); throw e; }
}
