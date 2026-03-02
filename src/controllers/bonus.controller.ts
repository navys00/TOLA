import { NextFunction, Request, Response } from 'express';
import { bonusQueue } from '../queue';
import { spendBonus } from '../services/bonus.service';

type AppError = Error & { status?: number };

function createAppError(message: string, status: number): AppError {
  const error = new Error(message) as AppError;
  error.status = status;
  return error;
}

function getRequestId(req: Request): string | null {
  const header = req.get('Idempotency-Key');
  if (header) return header.trim() || null;
  const body = req.body?.requestId;
  if (body != null && typeof body === 'string') return body.trim() || null;
  return null;
}

export async function spendUserBonus(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const requestId = getRequestId(req);
    if (!requestId) {
      throw createAppError(
        'requestId (body.requestId or Idempotency-Key header) is required',
        400
      );
    }

    const amount = Number(req.body?.amount);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw createAppError('amount must be a positive integer', 400);
    }

    const result = await spendBonus(req.params.id, amount, requestId);
    res.json({ success: true, duplicated: result.duplicated });
  } catch (error) {
    next(error);
  }
}

const EXPIRE_ACCRUALS_JOB_ID = 'expire-accruals';

export async function enqueueExpireAccrualsJob(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await bonusQueue.add(
      'expireAccruals',
      { createdAt: new Date().toISOString() },
      {
        jobId: EXPIRE_ACCRUALS_JOB_ID,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
      }
    );
    res.json({ queued: true });
  } catch (error) {
    next(error);
  }
}
