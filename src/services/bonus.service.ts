import { Op } from 'sequelize';
import type { Transaction } from 'sequelize';
import { BonusTransaction } from '../models/BonusTransaction';

type AppError = Error & { status?: number };

function createAppError(message: string, status: number): AppError {
  const error = new Error(message) as AppError;
  error.status = status;
  return error;
}

export async function getUserBalance(
  userId: string,
  transaction?: Transaction
): Promise<number> {
  const opts = transaction ? { transaction } : {};
  const now = new Date();

  const accruals = await BonusTransaction.findAll({
    where: {
      user_id: userId,
      type: 'accrual',
      [Op.or]: [{ expires_at: null }, { expires_at: { [Op.gt]: now } }],
    },
    ...opts,
  });

  const spends = await BonusTransaction.findAll({
    where: { user_id: userId, type: 'spend' },
    ...opts,
  });

  const sumAccruals = accruals.reduce((s, tx) => s + tx.amount, 0);
  const sumSpends = spends.reduce((s, tx) => s + tx.amount, 0);
  return sumAccruals - sumSpends;
}

export type SpendResult =
  | { success: true; duplicated: false }
  | { success: true; duplicated: true };

export async function spendBonus(
  userId: string,
  amount: number,
  requestId: string,
  transaction?: Transaction
): Promise<SpendResult> {
  const sequelize = BonusTransaction.sequelize!;
  const t = transaction ?? (await sequelize.transaction());
  const ownTransaction = !transaction;

  try {
    const existing = await BonusTransaction.findOne({
      where: { user_id: userId, type: 'spend', request_id: requestId },
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (existing) {
      if (existing.amount === amount) {
        if (ownTransaction) await t.commit();
        return { success: true, duplicated: true };
      }
      if (ownTransaction) await t.rollback();
      throw createAppError(
        'Idempotency conflict: same requestId, different payload',
        409
      );
    }

    await BonusTransaction.findAll({
      where: { user_id: userId, type: 'accrual' },
      lock: t.LOCK.UPDATE,
      transaction: t,
    });

    const balance = await getUserBalance(userId, t);
    if (balance < amount) {
      if (ownTransaction) await t.rollback();
      throw createAppError('Not enough bonus', 400);
    }

    await BonusTransaction.create(
      {
        user_id: userId,
        type: 'spend',
        amount,
        expires_at: null,
        request_id: requestId,
      },
      { transaction: t }
    );

    if (ownTransaction) await t.commit();
    return { success: true, duplicated: false };
  } catch (e) {
    if (ownTransaction) {
      try {
        await t.rollback();
      } catch (_) {}
    }
    throw e;
  }
}
