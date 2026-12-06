-- v17: D1 读路径复合索引优化（纯加法，严格遵循 database-guidelines.md CLI-first 规范）
-- 执行前检查: wrangler d1 execute map-concerts-db --remote --command "SELECT value FROM schema_meta WHERE key='version'"
-- 执行命令:   wrangler d1 execute map-concerts-db --remote --file=migrations/v17_d1_read_indexes.sql

CREATE INDEX IF NOT EXISTS idx_perf_singer_status_del
  ON performances(singer, status, is_deleted);

CREATE INDEX IF NOT EXISTS idx_perf_status_del_reviewed
  ON performances(status, is_deleted, reviewed_at DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_perf_user_singer_del
  ON performances(user_id, singer, is_deleted);

CREATE INDEX IF NOT EXISTS idx_reactions_perf_type
  ON reactions(performance_id, type);

CREATE INDEX IF NOT EXISTS idx_perf_credits_user
  ON performance_credits(user_id, performance_id);

INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('version', '17');
