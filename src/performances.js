/* src/performances.js —— 公开只读:演出(带过滤 + 单条精确查询 + 边缘公开快照复用)。
 * 歌手列表已迁至 src/singers.js(handleSingers,过滤 active=1)。 */
import {
  json,
  getSessionUser,
  attachLinks,
  attachTags,
  attachTracks,
  canonicalizeTracksFromTags,
  attachCredits,
  attachCommentCounts,
  attachReactionCounts,
} from './db.js';
import { normalizeGeoOut, hasValidYear } from './cities.js';
import { PUBLIC_CACHE_TTL, buildCacheKey, buildCacheControl } from './cache.js';

export async function handlePerformances(request, env, url, ctx) {
  const q = url.searchParams;
  const conds = ["status = 'approved'", 'is_deleted = 0'];
  const args = [];
  const idParam = (q.get('id') || '').trim();
  if (idParam) { conds.push('id = ?'); args.push(idParam); }
  const singer = q.get('singer');
  if (singer) { conds.push('singer = ?'); args.push(singer); }
  const year = q.get('year');
  if (year && /^\d{4}$/.test(year)) { conds.push('year = ?'); args.push(Number(year)); }
  const type = q.get('type');
  if (type) { conds.push('type = ?'); args.push(type); }

  const mineParam = q.get('mine');
  const order = q.get('order');
  const limitParam = q.get('limit');
  let limit = null;
  if (limitParam && /^\d+$/.test(limitParam)) {
    limit = Math.min(Math.max(parseInt(limitParam, 10), 1), 50);
  }

  // 登录态快路径: 公共演出主数据(含 reaction_counts 与 order=approved 最近更新)不随用户变化,
  // 仅 mine/favorited 与用户绑定。命中 CF Edge Cache 时直接复用公开快照,仅按最小范围补个人布尔。
  const canCache = typeof caches !== 'undefined' && !!ctx && typeof ctx.waitUntil === 'function' && mineParam !== '1';
  const baseCacheKey = canCache ? buildCacheKey(url) : null;

  const mePromise = getSessionUser(request, env);
  const cacheHitPromise = baseCacheKey ? caches.default.match(baseCacheKey).catch(() => null) : Promise.resolve(null);
  const [me, cacheHit] = await Promise.all([mePromise, cacheHitPromise]);

  if (mineParam === '1') {
    if (!me) return json([]);
    conds.push('user_id = ?');
    args.push(me.id);
  }

  if (cacheHit && cacheHit.status === 200) {
    try {
      const perfs = await cacheHit.json();
      if (Array.isArray(perfs)) {
        if (me && perfs.length) {
          if (order === 'approved') {
            // 首页最近更新至多 50 条(通常 5 条): 按主键 IN 精准判断 mine, 仅读 ≤5 行
            const pIds = perfs.map((p) => p.id).filter(Boolean);
            const ph = pIds.map(() => '?').join(',');
            const mineRes = pIds.length
              ? await env.DB.prepare(`SELECT id FROM performances WHERE id IN (${ph}) AND user_id = ?`).bind(...pIds, me.id).all()
              : { results: [] };
            const mineSet = new Set((mineRes.results || []).map((r) => r.id));
            perfs.forEach((p) => { p.mine = mineSet.has(p.id); });
          } else {
            // 读优化(v17): 带 id 或 singer 时收窄 user_id 扫描范围, 命中 idx_perf_user_singer_del / 主键
            const mineQuery = idParam
              ? env.DB.prepare('SELECT id FROM performances WHERE id = ? AND user_id = ?').bind(idParam, me.id).all()
              : (singer
                ? env.DB.prepare('SELECT id FROM performances WHERE user_id = ? AND singer = ? AND is_deleted = 0').bind(me.id, singer).all()
                : env.DB.prepare('SELECT id FROM performances WHERE user_id = ? AND is_deleted = 0').bind(me.id).all());
            const favQuery = idParam
              ? env.DB.prepare('SELECT performance_id FROM favorites WHERE user_id = ? AND performance_id = ?').bind(me.id, idParam).all()
              : env.DB.prepare('SELECT performance_id FROM favorites WHERE user_id = ?').bind(me.id).all();
            const [mineRes, favRes] = await Promise.all([mineQuery, favQuery]);
            const mineSet = new Set((mineRes.results || []).map((r) => r.id));
            const favSet = new Set((favRes.results || []).map((r) => r.performance_id));
            perfs.forEach((p) => {
              p.mine = mineSet.has(p.id);
              p.favorited = favSet.has(p.id);
            });
          }
        }
        return json(perfs);
      }
    } catch (e) { /* ignore cache parse error */ }
  }

  // 排序 1: order=approved (首页 Recent Updates 专用): 按审核上线时间倒序，仅含已公开歌手(active=1)
  // 命中 idx_perf_status_del_reviewed(status, is_deleted, reviewed_at DESC, created_at DESC)
  if (order === 'approved') {
    let fastSql =
      'SELECT p.id, p.singer, p.year, p.date, p.title, p.type, p.venue, p.city, ' +
      "COALESCE(NULLIF(u.display_name, ''), u.username) AS submitted_by, p.user_id " +
      'FROM performances p ' +
      'JOIN singers s ON s.id = p.singer AND s.active = 1 ' +
      'LEFT JOIN users u ON u.id = p.user_id ' +
      'WHERE ' + conds.map((c) => 'p.' + c).join(' AND ') +
      ' ORDER BY p.reviewed_at DESC, p.created_at DESC LIMIT ?';

    args.push(limit || 5);

    const { results } = await env.DB.prepare(fastSql).bind(...args).all();
    const list = (results || []).map((p) => ({
      id: p.id,
      singer: p.singer,
      year: hasValidYear(p.year) ? Number(p.year) : null,
      date: p.date,
      title: p.title,
      type: p.type,
      venue: p.venue,
      city: p.city,
      submitted_by: p.submitted_by || null,
      mine: me ? (p.user_id === me.id) : false,
    }));
    if (baseCacheKey) {
      const publicSnapshot = list.map((p) => ({ ...p, mine: false }));
      const cacheRes = new Response(JSON.stringify(publicSnapshot), {
        status: 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'Cache-Control': buildCacheControl(PUBLIC_CACHE_TTL['/api/performances'], true),
        },
      });
      ctx.waitUntil(caches.default.put(baseCacheKey, cacheRes).catch(() => {}));
    }
    return json(list);
  }

  // 排序 2: 默认按卡片显示的演出时间降序，仅含已公开歌手(active=1)；LEFT JOIN users 直接带出 submitted_by
  let orderSql =
    ' ORDER BY CASE' +
    "   WHEN p.date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' THEN p.date" +
    "   WHEN p.date GLOB '[0-9][0-9][0-9][0-9]' THEN p.date || '-00-00'" +
    "   ELSE printf('%04d-00-00', p.year) END DESC";

  let sql =
    'SELECT p.id, p.singer, p.year, p.date, p.title, p.type, p.venue, p.city, p.lat, p.lng, p.verified, p.note, ' +
    'p.created_at, p.reviewed_at, p.user_id, ' +
    "COALESCE(NULLIF(u.display_name, ''), u.username) AS submitted_by " +
    'FROM performances p ' +
    'JOIN singers s ON s.id = p.singer AND s.active = 1 ' +
    'LEFT JOIN users u ON u.id = p.user_id ' +
    'WHERE ' + conds.map((c) => 'p.' + c).join(' AND ') + orderSql;

  if (limit) {
    sql += ' LIMIT ?';
    args.push(limit);
  }

  const { results } = await env.DB.prepare(sql).bind(...args).all();

  const perfs = results.map((p) => {
    const out = {
      ...normalizeGeoOut(p),
      verified: !!p.verified,
      links: [],
      tags: [],
      tracks: [],
      comment_count: 0,
      submitted_by: p.submitted_by || null,
      mine: me ? (p.user_id === me.id) : false,
      favorited: false,
    };
    delete out.user_id; // 严禁对外泄露 user_id
    return out;
  });

  const favQuery = (me && perfs.length)
    ? (idParam
      ? env.DB.prepare('SELECT performance_id FROM favorites WHERE user_id = ? AND performance_id = ?').bind(me.id, idParam).all()
      : env.DB.prepare('SELECT performance_id FROM favorites WHERE user_id = ?').bind(me.id).all())
    : Promise.resolve(null);

  const [, , , , , , favRes] = await Promise.all([
    attachLinks(env, perfs),
    attachTags(env, perfs),
    attachTracks(env, perfs, { deferCanonical: true }),
    attachCredits(env, perfs, { hasAuthor: true }),
    attachCommentCounts(env, perfs),
    attachReactionCounts(env, perfs),
    favQuery,
  ]);
  canonicalizeTracksFromTags(perfs);

  if (me && favRes) {
    const favSet = new Set((favRes.results || []).map((r) => r.performance_id));
    perfs.forEach((p) => { p.favorited = favSet.has(p.id); });
  }

  // 公开快照落入边缘缓存(不含个人 mine/favorited),供后续登录/匿名请求复用
  if (baseCacheKey) {
    const publicSnapshot = perfs.map((p) => ({ ...p, mine: false, favorited: false }));
    const cacheRes = new Response(JSON.stringify(publicSnapshot), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'Cache-Control': buildCacheControl(PUBLIC_CACHE_TTL['/api/performances'], true),
      },
    });
    ctx.waitUntil(caches.default.put(baseCacheKey, cacheRes).catch(() => {}));
  }

  return json(perfs);
}
