// Development database: a persistent single-node replica set, no MongoDB installation needed.
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import fs from 'fs';
import path from 'path';

const dbPath = path.join(process.cwd(), '.devdb');
fs.mkdirSync(dbPath, { recursive: true });

(async () => {
  const rs = await MongoMemoryReplSet.create({
    replSet: { name: 'rs0', count: 1, dbName: 'shopbilling', storageEngine: 'wiredTiger' },
    instanceOpts: [{ port: 27018, ip: '127.0.0.1', dbPath, storageEngine: 'wiredTiger', args: ['--setParameter', 'transactionLifetimeLimitSeconds=900'] }],
  });
  console.log('Dev MongoDB ready:', rs.getUri('shopbilling'));
  const stop = async () => { await rs.stop({ doCleanup: false }); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
})();
