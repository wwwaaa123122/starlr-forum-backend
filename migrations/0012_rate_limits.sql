-- 0012_rate_limits.sql
-- 原子限流计数表。
--
-- 背景：lib/rate-limit.ts 原先用 KV 做「读 count → 判断 → 写 count+1」，
-- 三步之间没有原子性。并发请求会同时读到同一个旧 count，
-- 于是 login / login-acct 等桶在并发下完全失效（实测 200 并发 200 次全部进入密码校验）。
--
-- 改为 D1 单条 UPSERT ... RETURNING：计数自增与读取在同一条 SQL 内完成，
-- D1 对同一数据库的写入串行执行，因此不存在读-改-写竞态。
--
-- 过期行由 consumeRateLimit 惰性清理（expires_at < now），
-- 也可在每日 cron 里 DELETE 一次。

CREATE TABLE IF NOT EXISTS rate_limits (
  key        TEXT PRIMARY KEY,
  count      INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_expires ON rate_limits (expires_at);
