/**
 * 回归：Turnstile 配置缺失时不再静默放行（对应 2026-11-29 渗透报告 M1）。
 * 配了 site key（前端会渲染组件）却没有 secret = 配置错误，必须拒绝。
 */
import { describe, it, expect } from 'vitest';
import { verifyTurnstile } from '../src/lib/turnstile';

const env = (o: Record<string, unknown>) => o as never;

describe('Turnstile 配置', () => {
  it('TURNSTILE_DISABLED=true：跳过校验', async () => {
    const r = await verifyTurnstile(env({ TURNSTILE_DISABLED: 'true' }), undefined);
    expect(r).toMatchObject({ enforced: false, success: true });
  });

  it('site key 与 secret 都没配：视为未启用', async () => {
    const r = await verifyTurnstile(env({}), undefined);
    expect(r).toMatchObject({ enforced: false, success: true });
  });

  it('配了 site key 但缺 secret：拒绝', async () => {
    const r = await verifyTurnstile(env({ TURNSTILE_SITE_KEY: '0xAAA' }), 'any-token');
    expect(r.success).toBe(false);
    expect(r.enforced).toBe(true);
    expect(r.reason).toBe('turnstile_secret_missing');
  });
});
