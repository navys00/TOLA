import { Op } from 'sequelize';
import { Queue, Worker } from 'bullmq';
import { redis } from './redis';
import { BonusTransaction } from './models/BonusTransaction';
import { spendBonus } from './services/bonus.service';

const queueConnection = redis.duplicate();

export const bonusQueue = new Queue('bonusQueue', {
  connection: queueConnection,
});

export async function processExpireAccruals(): Promise<void> {
  const now = new Date();
  const expired = await BonusTransaction.findAll({
    where: {
      type: 'accrual',
      expires_at: { [Op.lt]: now },
    },
  });

  for (const accrual of expired) {
    const requestId = `expire:${accrual.id}`;
    try {
      await spendBonus(accrual.user_id, accrual.amount, requestId);
    } catch (e: unknown) {
      const err = e as { status?: number };
      if (err.status === 409) continue;
      throw e;
    }
  }
}

let expireAccrualsWorker: Worker | null = null;

export function startExpireAccrualsWorker(): Worker {
  if (expireAccrualsWorker) {
    return expireAccrualsWorker;
  }

  expireAccrualsWorker = new Worker(
    'bonusQueue',
    async (job) => {
      if (job.name === 'expireAccruals') {
        await processExpireAccruals();
      }
    },
    {
      connection: redis.duplicate(),
    }
  );

  expireAccrualsWorker.on('failed', (job, err) => {
    console.error(`[worker] failed, jobId=${job?.id}`, err);
  });

  return expireAccrualsWorker;
}
