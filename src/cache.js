/* src/cache.js —— 公共读边缘缓存配置、规范化键与写后本节点精准失效
 *
 * 策略(方案 A - 均衡):
 *   - 核心变动接口(/api/singers, /api/performances, /api/tags, /api/contributors): 300s (5 分钟)
 *   - 低频接口(/api/cities, /api/singer-intros, /api/video-meta, /api/comments/counts): 900s (15 分钟)
 *   - 那年今日(/api/today-in-history): 3600s (1 小时)
 *   - 反应兜底(/api/reactions): 180s (3 分钟; 歌手页主计数已并入 /api/performances)
 *   - 写/审核 2xx 成功后通过 ctx.waitUntil 主动清除本节点(POP)关联缓存键,保证操作者立即可见。
 */

export const PUBLIC_CACHE_TTL = {
  '/api/performances': 300,
  '/api/tags': 300,
  '/api/singers': 300,
  '/api/contributors': 300,
  '/api/cities': 900,
  '/api/singer-intros': 900,
  '/api/video-meta': 900,
  '/api/comments/counts': 900,
  '/api/reactions': 180,
  '/api/today-in-history': 3600,
};

/** 包含会话私有字段(mine/favorited)的端点:仅未登录(无 sid)走 index.js 顶层快照 */
export const SESSION_SENSITIVE_ENDPOINTS = new Set(['/api/performances', '/api/reactions']);

/** 规范化缓存键 URL:对查询参数按 key + value 排序,消除同义参数不同顺序造成的重复缓存槽。 */
export function canonicalCacheUrl(input) {
  const u = input instanceof URL ? new URL(input.toString()) : new URL(String(input));
  const entries = [...u.searchParams.entries()].sort((a, b) => {
    if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
    if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
    return 0;
  });
  u.search = '';
  for (const [k, v] of entries) u.searchParams.append(k, v);
  return u.toString();
}

export function buildCacheKey(input) {
  return new Request(canonicalCacheUrl(input), { method: 'GET' });
}

export function buildCacheControl(cacheTtl, isSessionSensitive) {
  const clientMaxAge = cacheTtl <= 180 ? 30 : (isSessionSensitive ? 60 : 120);
  const swr = Math.min(cacheTtl, 300);
  return `public, max-age=${clientMaxAge}, s-maxage=${cacheTtl}, stale-while-revalidate=${swr}`;
}

/** 批量删除本节点 CF Cache API 缓存键(静默吞错,绝不影响主流程) */
export async function deleteCacheUrls(urls) {
  if (typeof caches === 'undefined' || !caches.default || !urls.length) return;
  const uniq = [...new Set(urls.map((u) => canonicalCacheUrl(u)))];
  await Promise.allSettled(
    uniq.map((u) => caches.default.delete(new Request(u, { method: 'GET' })))
  );
}

async function listSingerIds(env) {
  try {
    const { results } = await env.DB.prepare('SELECT id FROM singers').all();
    return (results || []).map((r) => r.id).filter(Boolean);
  } catch {
    return [];
  }
}

async function lookupPerfSinger(env, perfId) {
  if (!perfId) return null;
  try {
    const row = await env.DB.prepare('SELECT singer FROM performances WHERE id = ?').bind(perfId).first();
    return row && row.singer ? row.singer : null;
  } catch {
    return null;
  }
}

/** 根据写请求路径与上下文,异步清除受影响的本节点公开缓存。 */
export async function purgePublicCacheForWrite(env, origin, pathname, meta = {}) {
  if (typeof caches === 'undefined' || !caches.default) return;

  const isPerfMutation =
    pathname.startsWith('/api/review') ||
    pathname.startsWith('/api/submissions') ||
    pathname === '/api/my-submissions' ||
    /^\/api\/performances\/[^/]+\/tags$/.test(pathname);
  const isTagMutation = pathname === '/api/tags' || pathname === '/api/tags/proposals';
  const isSingerMutation =
    pathname === '/api/singers' ||
    pathname.startsWith('/api/singers/') ||
    pathname === '/api/singer-requests' ||
    pathname.startsWith('/api/singer-requests/');
  const isIntroMutation = pathname === '/api/singer-intros' || pathname.startsWith('/api/singer-intros/');
  const isReactionMutation = pathname === '/api/reactions';
  const isCommentMutation = pathname === '/api/comments' || pathname.startsWith('/api/comments/');
  const isProfileMutation = pathname === '/api/auth/username' || pathname === '/api/auth/avatar';

  if (
    !isPerfMutation &&
    !isTagMutation &&
    !isSingerMutation &&
    !isIntroMutation &&
    !isReactionMutation &&
    !isCommentMutation &&
    !isProfileMutation
  ) {
    return;
  }

  const urls = [];
  if (isProfileMutation) {
    urls.push(`${origin}/api/contributors`);
    await deleteCacheUrls(urls);
    return;
  }

  if (isReactionMutation || isCommentMutation) {
    let singer = meta.singer || null;
    if (!singer && meta.perfId) {
      singer = await lookupPerfSinger(env, meta.perfId);
    }
    if (singer) {
      urls.push(`${origin}/api/performances?singer=${encodeURIComponent(singer)}`);
    } else {
      const sids = await listSingerIds(env);
      for (const sid of sids) urls.push(`${origin}/api/performances?singer=${encodeURIComponent(sid)}`);
    }
    if (meta.perfId) {
      urls.push(`${origin}/api/performances?id=${encodeURIComponent(meta.perfId)}`);
    }
    await deleteCacheUrls(urls);
    return;
  }

  if (isIntroMutation) {
    const sids = meta.singer ? [meta.singer] : await listSingerIds(env);
    for (const sid of sids) {
      urls.push(`${origin}/api/singer-intros?singer=${encodeURIComponent(sid)}`);
    }
    await deleteCacheUrls(urls);
    return;
  }

  if (isSingerMutation) {
    urls.push(`${origin}/api/singers`, `${origin}/api/contributors`);
    await deleteCacheUrls(urls);
    return;
  }

  // 演出/审核/标签变更:清理全局聚合与受影响歌手的主列表/标签/那年今日
  urls.push(
    `${origin}/api/singers`,
    `${origin}/api/contributors`,
    `${origin}/api/performances`,
    `${origin}/api/performances?limit=5&order=approved`,
    `${origin}/api/tags`,
    `${origin}/api/cities`,
    `${origin}/api/today-in-history`
  );
  const sids = await listSingerIds(env);
  for (const sid of sids) {
    const q = encodeURIComponent(sid);
    urls.push(
      `${origin}/api/performances?singer=${q}`,
      `${origin}/api/tags?singer=${q}`,
      `${origin}/api/today-in-history?singer=${q}`
    );
  }
  if (meta.perfId) {
    urls.push(`${origin}/api/performances?id=${encodeURIComponent(meta.perfId)}`);
  }
  await deleteCacheUrls(urls);
}
