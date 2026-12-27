import mongoose from 'mongoose';

export type DbStatus = 'connected' | 'connecting' | 'disconnected';
let status: DbStatus = 'disconnected';
export const getDbStatus = (): DbStatus => status;

export async function connectDb(uri: string): Promise<void> {
  mongoose.set('strictQuery', true);
  mongoose.connection.on('connected', () => (status = 'connected'));
  mongoose.connection.on('reconnected', () => (status = 'connected'));
  mongoose.connection.on('disconnected', () => (status = 'disconnected'));
  status = 'connecting';
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000, autoIndex: true });
  status = 'connected';
}

/** Runs `fn` inside a MongoDB transaction (requires a replica set). */
export async function withTransaction<T>(fn: (session: mongoose.ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
