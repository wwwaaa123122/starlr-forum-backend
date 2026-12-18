/**
 * Starlr Forum — Cloudflare Worker 入口
 *
 * 职责分层：
 *   middleware/  认证与权限
 *   lib/         JWT、密码、限流、Turnstile、审计等基础设施
 *   routes/      REST API
 *   静态资源     frontend/dist（React + shadcn/ui，前后端分离构建）
 */
import { getSetupConfig, getSiteInfo } from './lib/setup';
import { Hono } from 'hono';
import type { AppEnv, Env } from './types';
import { ApiError, jsonError } from './lib/http';
import { optionalAuth } from './middleware/auth';

import authRoutes from './routes/auth';
import { meRoutes } from './routes/me';
import categoryRoutes from './routes/categories';
import postRoutes from './routes/posts';
import replyRoutes from './routes/replies';
import searchRoutes from './routes/search';
import userRoutes from './routes/users';
import notificationRoutes from './routes/notifications';
import reportRoutes from './routes/reports';
import { uploadRoutes, fileRoutes } from './routes/upload';
import seoRoutes, { seoFallback } from './routes/seo';
import adminRoutes from './routes/admin';
import adminServiceRoutes from './routes/admin-services';
import wellKnownRoutes from './routes/well-known';
import oauthRoutes from './routes/oauth';
import siteLoginRoutes from './routes/site-login';
import appLoginRoutes from './routes/app-login';
import appUpdateRoutes from './routes/app-update';
import adminSsoRoutes from './routes/admin-sso';
import githubOauthRoutes from './routes/oauth-consumer';

const app = new Hono<AppEnv>();

// ---------- 通用中间件 ----------
app.use('*', async (c, next) => {
  const requestId = crypto.randomUUID().slice(0, 8);
  c.set('requestId', requestId);
  c.header('X-Request-Id', requestId);
  await next();
});

// www → 根域：同一内容只保留一个规范域名（canonical 与 sitemap 都用根域）。
// 用 **302 临时重定向**（不用 301）：域名策略可能随时调整，301 会被浏览器/爬虫长期缓存，
// 改回来很麻烦。API 路径不跳转（重定向会改变方法、丢请求体）。
app.use('*', async (c, next) => {
  const url = new URL(c.req.url);
  const isRead = c.req.method === 'GET' || c.req.method === 'HEAD';
  const isApiLike = url.pathname.startsWith('/api/') || url.pathname.startsWith('/.well-known/') || url.pathname.startsWith('/oauth/');
  if (isRead && !isApiLike && url.hostname.startsWith('www.')) {
    url.hostname = url.hostname.slice(4);
    return c.redirect(url.toString(), 302);
  }
  await next();
});

// 安全响应头（全局，挂在 requestId 旁）：nosniff 防 MIME 嗅探、DENY 防点击劫持、
// Referrer-Policy 限制外泄完整 URL。刻意不加 CSP（避免破坏 SPA/静态资源），
// 也不触碰 API 的 Cache-Control 逻辑（由下方 /api/* 中间件与各路由自理）。
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
});

// CORS：默认同域部署无需开启；独立域名部署时配置 ALLOWED_ORIGINS（逗号分隔）
app.use('/api/*', async (c, next) => {
  const origin = c.req.header('origin');
  const allowed = (c.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (origin && (allowed.includes(origin) || allowed.includes('*'))) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Credentials', 'false');
    c.header('Vary', 'Origin');
    if (c.req.method === 'OPTIONS') {
      c.header('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
      c.header('Access-Control-Allow-Headers', 'Content-Type,Authorization');
      c.header('Access-Control-Max-Age', '86400');
      return c.body(null, 204);
    }
  }
  await next();
});

// API 响应默认禁止缓存：登录/令牌/资料等响应不得进入任何共享缓存
// （个别公开端点如 /api/auth/site-login/origins 在路由内显式覆盖为短缓存）
app.use('/api/*', async (c, next) => {
  await next();
  if (!c.res.headers.get('Cache-Control')) {
    c.header('Cache-Control', 'no-store');
  }
});

app.use('/api/*', optionalAuth);

// ---------- 路由 ----------
app.route('/', seoRoutes); // robots/sitemap/feed + 爬虫动态渲染（真人转发 ASSETS）
app.route('/api/auth', authRoutes);
app.route('/api/auth/oauth', githubOauthRoutes); // POST /exchange（GitHub 登录一次性码兑换）
app.route('/api/auth/site-login', siteLoginRoutes); // 第三方站点登录状态同步（一次性 ticket）
app.route('/api/auth/app-login', appLoginRoutes); // 手机应用登录凭据预交接（App 校验密码 → 浏览器 Turnstile 确认 → ticket）
app.route('/api/app', appUpdateRoutes); // Android 版本信息（启动静默更新检测）
app.route('/api/admin/sso', adminSsoRoutes); // SSO 登录同步管理（白名单/总开关，仅 admin）
app.route('/api/categories', categoryRoutes);
app.route('/api/posts', postRoutes);
app.route('/api/replies', replyRoutes);
app.route('/api/search', searchRoutes);
app.route('/api/users', userRoutes);
app.route('/api/notifications', notificationRoutes);
app.route('/api/reports', reportRoutes);
app.route('/api/upload', uploadRoutes);
app.route('/api', fileRoutes); // GET /api/files/*（R2 图片）、GET /api/avatars/:uid（KV 头像）
app.route('/api/admin', adminRoutes);
app.route('/api/admin/services', adminServiceRoutes); // 第三方服务配置（邮件/S3/GitHub OAuth）
app.route('/.well-known', wellKnownRoutes);
app.route('/oauth', oauthRoutes);
app.route('/oauth', githubOauthRoutes); // GET /start/:provider、/callback/:provider

// 当前用户资料
app.route('/api/me', meRoutes);

app.get('/api/health', (c) => c.json({ status: 'ok', time: new Date().toISOString() }));

// 公开站点配置（前端启动时获取 Turnstile site key 等）
// TURNSTILE_DISABLED=true（本地开发）时不下发 site key，前端也就不渲染验证组件
app.get('/api/config', async (c) => {
  // 两个 KV 读取互不依赖，并行以降低首屏配置接口延迟
  const [setup, site] = await Promise.all([getSetupConfig(c.env), getSiteInfo(c.env)]);
  return c.json({
    siteName: site.siteName,
    siteTagline: site.siteTagline,
    siteDescription: site.siteDescription,
    siteFooter: site.siteFooter,
    turnstileSiteKey:
      (!c.env.TURNSTILE_DISABLED && c.env.TURNSTILE_SITE_KEY) || null,
    registrationEnabled: setup.registrationEnabled,
    emailRequired: setup.emailRequired,
  });
});

// ---------- 错误处理 ----------
app.onError((err, c) => {
  if (err instanceof ApiError) {
    return jsonError(c, err);
  }
  // 内部错误：记录日志（Workers 实时日志可见），不向客户端泄露堆栈
  console.error(`[unhandled] ${c.get('requestId')}`, err);
  return c.json({ error: { code: 'INTERNAL_ERROR', message: '服务器内部错误' } }, 500);
});

app.notFound(async (c) => {
  if (c.req.path.startsWith('/api/') || c.req.path.startsWith('/oauth/')) {
    return c.json({ error: { code: 'NOT_FOUND', message: '接口不存在' } }, 404);
  }
  // 爬虫 UA 的未知 HTML 页面：渲染 noindex 提示页（真人继续走 SPA fallback）
  const botPage = await seoFallback(c);
  if (botPage) return botPage;
  // 非 API 路径交给静态资源层（SPA fallback → index.html）；
  // 纯 API 部署（如 forum-backend，无 assets 绑定）：根路径与任何未定义页面一律空 404，
  // 不返回任何 JSON/版本/接口线索，避免被扫描与逆向。
  if (!c.env.ASSETS) {
    return c.body(null, 404);
  }
  return c.env.ASSETS.fetch(c.req.raw);
});

// ---------- Cron：每日全量 SEO 推送校验（仅 x Worker 配置了触发器） ----------
export default Object.assign(app, {
  async scheduled(_event: ScheduledController, env: AppEnv['Bindings'], ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        try {
          const { pushAllPosts } = await import('./lib/seo-push');
          const n = await pushAllPosts(env);
          console.log(`[cron] SEO 全量校验完成：重推 ${n} 篇`);
        } catch (e) {
          console.error('[cron] SEO 全量校验失败:', e instanceof Error ? e.message : e);
        }
      })(),
    );
  },
});
