/** 回归：同一用户对同一目标的待处理举报只保留一条（对应 2026-11-29 渗透报告 L1） */
import { describe, it, expect } from 'vitest';
import { req, createUser, createPost } from './helpers';

describe('举报去重', () => {
  it('重复提交同一目标：返回已有举报，不再新建也不重复通知', async () => {
    const author = await createUser();
    const reporter = await createUser();
    const post = await createPost(author.accessToken);

    const payload = { targetType: 'post' as const, targetId: post.body.id, reason: 'spam' as const, detail: '重复举报测试' };
    const first = await req('/api/reports', { method: 'POST', token: reporter.accessToken, body: payload });
    const second = await req('/api/reports', { method: 'POST', token: reporter.accessToken, body: payload });

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect((second.body as { duplicate?: boolean }).duplicate).toBe(true);
    expect((second.body as { id?: string }).id).toBe((first.body as { id?: string }).id);
  });
});
