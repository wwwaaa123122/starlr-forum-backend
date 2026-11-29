/**
 * Cloudflare Turnstile 服务端校验。
 * - 未配置 TURNSTILE_SECRET_KEY 或显式 TURNSTILE_DISABLED=true 时跳过（仅限开发/测试）
 * - 生产环境必须配置，否则注册/登录被拒绝
 */
import type { Env } from '../types';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export interface TurnstileResult {
  enforced: boolean;
  success: boolean;
  reason?: string;
}

export async function verifyTurnstile(
  env: Env,
  token: string | undefined,
  remoteIp?: string,
): Promise<TurnstileResult> {
  if (env.TURNSTILE_DISABLED === 'true') {
    return { enforced: false, success: true };
  }
  if (!env.TURNSTILE_SECRET_KEY) {
    // 配了 site key = 前端会渲染验证组件，此时缺 secret 属于配置错误：
    // 必须拒绝，否则组件看起来在工作、服务端却静默放行（历史缺陷）。
    // 两者都没配（自部署默认 / 纯 API 部署）才视为「未启用」。
    if (env.TURNSTILE_SITE_KEY) {
      return { enforced: true, success: false, reason: 'turnstile_secret_missing' };
    }
    return { enforced: false, success: true };
  }
  if (!token) {
    return { enforced: true, success: false, reason: 'missing_turnstile_token' };
  }
  try {
    const body = new URLSearchParams({
      secret: env.TURNSTILE_SECRET_KEY,
      response: token,
    });
    if (remoteIp) body.set('remoteip', remoteIp);
    const res = await fetch(VERIFY_URL, { method: 'POST', body });
    const data = (await res.json()) as { success: boolean; 'error-codes'?: string[] };
    if (data.success) return { enforced: true, success: true };
    return { enforced: true, success: false, reason: data['error-codes']?.join(',') ?? 'turnstile_failed' };
  } catch {
    // 校验服务不可达时宁可拒绝，也不能放行
    return { enforced: true, success: false, reason: 'turnstile_unavailable' };
  }
}
