import { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    return res.status(400).json({
      message: 'Please correct the highlighted fields',
      fields: Object.fromEntries(err.issues.map((i) => [i.path.join('.'), i.message])),
    });
  }
  if (err instanceof AppError) return res.status(err.status).json({ message: err.message, ...(err.code ? { code: err.code } : {}) });
  if (err?.code === 11000) {
    const keys = Object.keys(err.keyPattern ?? {});
    const message = keys.includes('productNo') ? 'This product number already exists with the same color and size'
      : keys.includes('code') ? 'This ID is already in use'
      : keys.includes('invoiceNo') || keys.includes('entryNo') ? 'This document number is already used'
      : 'This record already exists';
    return res.status(409).json({ message });
  }
  if (err?.name === 'ValidationError') return res.status(400).json({ message: err.message });
  console.error(err);
  res.status(500).json({ message: 'Something went wrong. Please try again.' });
};
