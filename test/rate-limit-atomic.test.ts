/**
 * 回归：限流器并发原子性（对应 2026-11-29 渗透报告 C1 / C3）。
 *
 * 历史实现是 KV「读 count → 判断 → 写 count+1」三步，并发请求读到同一旧计数，
 * 40 并发 40 次全部进入密码校验；账号桶又按原始 identifier 字符串聚合，
 * 用户名/邮箱各算一份预算。现已改为 D1 单条 UPSERT ... RETURNING + 按 uid 聚合。
 */
import { describe, it, expect } from 'vitest';
import { req, createUser } from './helpers';

const body = (identifier: string) => ({
  mode: 'login' as const,
  identifier,
  password: 'wrong-password-1',
});

const prepare = (identifier: string, ip: string) =>
  req('/api/auth/app-login/prepare', {
    method: 'POST',
    headers: { 'cf-connecting-ip': ip },
    body: body(identifier),
  });

describe('限流原子性', () => {
  it('单 IP 40 并发：最多 10 次进入密码校验，其余全部 429', async () => {
    const user = await createUser();
    const results = await Promise.all(Array.from({ length: 40 }, () => prepare(user.email, '203.0.113.77')));
    const reached = results.filter((r) => r.status === 401).length;
    const throttled = results.filter((r) => r.status === 429).length;
    expect(reached).toBeLessThanOrEqual(10);
    expect(throttled).toBeGreaterThanOrEqual(30);
  });

  it('代理池 + 用户名/邮箱交替：账号桶 30/10min 仍然封顶', async () => {
    const user = await createUser();
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        // 40 个不同出口 IP，identifier 在邮箱与用户名之间交替
        prepare(i % 2 === 0 ? user.email : user.username, `198.51.100.${i + 1}`),
      ),
    );
    const reached = results.filter((r) => r.status === 401).length;
    // 按原始字符串聚合时可到 40（每种写法各 30）；按 uid 聚合后封顶 30
    expect(reached).toBeLessThanOrEqual(30);
  });
});
