import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import { vi } from 'vitest';

import type { Env } from '../../config/env.js';
import { PlansService } from '../plans/plans.service.js';
import { BillingService } from './billing.service.js';
import type { PaddleClient } from './paddle.client.js';

it('reuses prices only for the same Paddle environment and catalog across deploys', async () => {
  const cache = new Map<string, string>();
  const redis = {
    get: async (key: string) => cache.get(key),
    set: async (key: string, value: string) => cache.set(key, value),
  } as unknown as Redis;
  const getPrice = vi.fn(async (id: string) => ({
    id,
    unit_price: { amount: '999', currency_code: 'EUR' },
  }));
  function checkout(environment: Env['PADDLE_ENV'], month: string) {
    const config = new ConfigService<Env, true>({
      EDITION: 'cloud',
      PADDLE_ENV: environment,
      PADDLE_PRICE_MONTH: month,
      PADDLE_PRICE_YEAR: 'pri_year',
      PADDLE_CLIENT_TOKEN: environment === 'sandbox' ? 'test_x' : 'live_x',
    });
    return new BillingService(
      null!,
      redis,
      config,
      null!,
      new PlansService(null!, config),
      null!,
      null!,
      { getPrice } as unknown as PaddleClient,
    ).checkoutConfig();
  }

  await checkout('sandbox', 'pri_month');
  await checkout('sandbox', 'pri_month');
  expect(getPrice).toHaveBeenCalledTimes(2);
  await checkout('production', 'pri_month');
  expect(getPrice).toHaveBeenCalledTimes(4);
  const updated = await checkout('production', 'pri_new');
  expect(updated.month.id).toBe('pri_new');
  expect(getPrice).toHaveBeenCalledTimes(6);
});

it('isolates sandbox rows from the portal, Retain and pending jobs after going live', async () => {
  const config = new ConfigService<Env, true>({
    EDITION: 'cloud',
    PADDLE_ENV: 'production',
    PADDLE_PRICE_MONTH: 'pri_month',
    PADDLE_PRICE_YEAR: 'pri_year',
    PADDLE_LEGACY_PRICE_IDS: 'pri_previous,pri_first',
  });
  const findFirst = vi.fn().mockResolvedValue(null);
  const findMany = vi.fn().mockResolvedValue([]);
  const db = { subscription: { findFirst, findMany } };
  const billing = new BillingService(
    db as never,
    null!,
    config,
    null!,
    new PlansService(null!, config),
    null!,
    null!,
    null!,
  );
  expect(await billing.subscriptionOf('user')).toBeNull();
  await expect(billing.portal({ id: 'user' } as never)).rejects.toMatchObject({
    status: 404,
  });
  await billing.cancel('sub_sandbox', 'now');
  await billing.keep('sub_sandbox');
  await billing.onAccountDeleted(db as never, 'user');
  await billing.onAccountBanned(db as never, 'user');
  await billing.onAccountUnbanned(db as never, 'user');
  expect(findFirst).toHaveBeenCalledTimes(4);
  expect(findMany).toHaveBeenCalledTimes(3);
  for (const [query] of [...findFirst.mock.calls, ...findMany.mock.calls]) {
    expect(query.where.priceId.in).toEqual([
      'pri_month',
      'pri_year',
      'pri_previous',
      'pri_first',
    ]);
  }
});
