import mongoose from 'mongoose';
import { Request, RequestHandler, Response } from 'express';

/** Wraps an async route handler so rejected promises reach the error middleware. */
export const ah = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res, next) => { fn(req, res).catch(next); };

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Aggregation pipelines do not convert string ids the way normal queries do. This returns a copy of a
 * filter with the named id fields converted to ObjectIds so $match behaves the same as find().
 */
export function withObjectIds(filter: Record<string, any>, keys: string[]): Record<string, any> {
  const out = { ...filter };
  for (const k of keys) if (typeof out[k] === 'string') out[k] = new mongoose.Types.ObjectId(out[k]);
  return out;
}
