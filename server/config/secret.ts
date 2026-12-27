import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

let cached: string | undefined;

/** JWT signing key, generated once per installation and stored in the app data folder. */
export function jwtSecret(): string {
  if (cached) return cached;
  const dir = process.env.APP_DATA_DIR ?? path.join(process.cwd(), '.devdata');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'jwt.key');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
  cached = fs.readFileSync(file, 'utf8');
  return cached;
}
