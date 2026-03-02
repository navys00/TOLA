import 'dotenv/config';
import request from 'supertest';
import app from '../src/app';
import { sequelize } from '../src/db';
import { User } from '../src/models/User';
import { BonusTransaction } from '../src/models/BonusTransaction';
import { getUserBalance } from '../src/services/bonus.service';
import { processExpireAccruals } from '../src/queue';

describe('Bonus', () => {
  let userId: string;

  beforeAll(async () => {
    await sequelize.authenticate();
    const [user] = await User.findOrCreate({
      where: { name: 'TestUser' },
      defaults: { name: 'TestUser' },
    });
    userId = user.id;
  });

  afterEach(async () => {
    await BonusTransaction.destroy({ where: {}, force: true });
  });

  afterAll(async () => {
    await sequelize.close();
  });

  it('same requestId does not create second spend', async () => {
    await BonusTransaction.create({
      user_id: userId,
      type: 'accrual',
      amount: 100,
      expires_at: null,
      request_id: null,
    });

    const body = { amount: 50, requestId: 'idem-1' };
    const first = await request(app)
      .post(`/users/${userId}/spend`)
      .send(body)
      .expect(200);
    expect(first.body).toEqual({ success: true, duplicated: false });

    const second = await request(app)
      .post(`/users/${userId}/spend`)
      .send(body)
      .expect(200);
    expect(second.body).toEqual({ success: true, duplicated: true });

    const spends = await BonusTransaction.findAll({
      where: { user_id: userId, type: 'spend', request_id: 'idem-1' },
    });
    expect(spends).toHaveLength(1);
    expect(spends[0].amount).toBe(50);
  });

  it('expired accrual is not in balance', async () => {
    const past = new Date(Date.now() - 60000);
    await BonusTransaction.create({
      user_id: userId,
      type: 'accrual',
      amount: 100,
      expires_at: past,
      request_id: null,
    });

    const balance = await getUserBalance(userId);
    expect(balance).toBe(0);

    await request(app)
      .post(`/users/${userId}/spend`)
      .send({ amount: 1, requestId: 'r1' })
      .expect(400);
  });

  it('concurrent spends do not lead to negative balance', async () => {
    await BonusTransaction.create({
      user_id: userId,
      type: 'accrual',
      amount: 100,
      expires_at: null,
      request_id: null,
    });

    await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        request(app)
          .post(`/users/${userId}/spend`)
          .send({ amount: 30, requestId: `concurrent-${i}` })
      )
    );

    const totalSpent = await BonusTransaction.sum('amount', {
      where: { user_id: userId, type: 'spend' },
    });
    expect(totalSpent).toBeLessThanOrEqual(100);
    const balance = await getUserBalance(userId);
    expect(balance).toBeGreaterThanOrEqual(0);
  });

  it('repeated expire processing does not duplicate spend', async () => {
    const past = new Date(Date.now() - 60000);
    const accrual = await BonusTransaction.create({
      user_id: userId,
      type: 'accrual',
      amount: 50,
      expires_at: past,
      request_id: null,
    });

    await processExpireAccruals();
    await processExpireAccruals();

    const spends = await BonusTransaction.findAll({
      where: {
        user_id: userId,
        type: 'spend',
        request_id: `expire:${accrual.id}`,
      },
    });
    expect(spends).toHaveLength(1);
    expect(spends[0].amount).toBe(50);
  });
});
