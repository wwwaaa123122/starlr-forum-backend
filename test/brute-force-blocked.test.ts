/**
 * 回归：并发字典爆破无法命中密码（对应 2026-11-29 渗透报告 C2 / C4）。
 *
 * 原链路：prepare（无 Turnstile）并发爆破 → confirm → redeem → admin JWT。
 * 修复后并发请求被 D1 原子限流拦住，正确密码位于字典末尾也无法被试到。
 */
import { describe, it, expect } from 'vitest';
import { req, createUser } from './helpers';

describe('管理员账号爆破防护', () => {
  it('200 条并发字典（正确密码在最后）：全部被限流，无一命中', async () => {
    const admin = await createUser({ role: 'admin', password: 'Adm1n-Secret-2026' });
    const dict = Array.from({ length: 199 }, (_, i) => `Guess#${i}2026`);
    dict.push(admin.password); // 正确密码位于下标 199

    const attempts = await Promise.all(
      dict.map((candidate) =>
        req('/api/auth/app-login/prepare', {
          method: 'POST',
          headers: { 'cf-connecting-ip': '192.0.2.44' },
          body: { mode: 'login', identifier: admin.email, password: candidate },
        }),
      ),
    );

    const reached = attempts.filter((r) => r.status !== 429).length;
    expect(reached).toBeLessThanOrEqual(10);
    expect(attempts.findIndex((r) => r.status === 200)).toBe(-1);
  });
});
