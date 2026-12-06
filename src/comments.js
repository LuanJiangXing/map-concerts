/* src/comments.js —— 演出评论与回复 (v15/v16)
 *
 * 策略: 方案 A (批量预取评论数 + 展开按需分页) + 先发后审 (频控 + 本人/管理员软删) + 二级扁平回复。
 *
 * 路由:
 *   GET    /api/comments/counts?ids=a,b,c           批量读取评论数 (<=50)
 *   GET    /api/comments?performance_id=...         分页读取单场评论列表 (含 replies)
 *   POST   /api/comments                            登录 + CSRF + 频控发表评论/回复
 *   DELETE /api/comments/:id                        登录 + CSRF 软删除 (本人或管理员；删一级联动删回复)
 */

import {
  json,
  readBody,
  getSessionUser,
  requireUser,
  isAdminAuthed,
  csrfCheck,
  checkRateLimit,
  nowStr,
  HttpError,
} from './db.js';

const MAX_IDS = 50;
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_COMMENT_LEN = 500;

function mapCommentRow(r, me, admin) {
  return {
    id: r.id,
    performance_id: r.performance_id,
    user_id: r.user_id,
    parent_id: r.parent_id == null ? null : Number(r.parent_id),
    reply_to_name: r.reply_to_name || '',
    username: r.display_name || r.username,
    handle: r.username,
    avatar_url: r.avatar_url || '',
    content: r.content,
    created_at: r.created_at,
    can_delete: !!(me && (me.id === r.user_id || admin)),
  };
}

async function getCommentCounts(env, perfId) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS total_all,
            SUM(CASE WHEN parent_id IS NULL THEN 1 ELSE 0 END) AS total_roots
     FROM performance_comments
     WHERE performance_id = ? AND is_deleted = 0`
  ).bind(perfId).first();
  return {
    total: Number(row && row.total_roots ? row.total_roots : 0) || 0,
    total_all: Number(row && row.total_all ? row.total_all : 0) || 0,
  };
}

async function readCounts(url, env) {
  const raw = String(url.searchParams.get('ids') || url.searchParams.get('id') || '');
  const ids = Array.from(new Set(raw.split(',').map((s) => s.trim()).filter(Boolean)));
  if (ids.length > MAX_IDS) throw new HttpError(400, '单次最多 ' + MAX_IDS + ' 场演出');
  for (const id of ids) {
    if (!ID_RE.test(id)) throw new HttpError(400, '非法演出 id');
  }
  const counts = {};
  for (const id of ids) counts[id] = 0;
  if (!ids.length) return json({ counts });

  const ph = ids.map(() => '?').join(',');
  const { results } = await env.DB.prepare(
    `SELECT performance_id, COUNT(*) AS n
     FROM performance_comments
     WHERE performance_id IN (${ph}) AND is_deleted = 0
     GROUP BY performance_id`
  ).bind(...ids).all();
  for (const r of results) {
    counts[r.performance_id] = Number(r.n) || 0;
  }
  return json({ counts });
}

async function listComments(request, env, url) {
  const perfId = String(url.searchParams.get('performance_id') || '').trim();
  if (!ID_RE.test(perfId)) throw new HttpError(400, '非法演出 id');

  const rawLimit = Number(url.searchParams.get('limit') || 20);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), 50) : 20;
  const rawOffset = Number(url.searchParams.get('offset') || 0);
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;

  const me = await getSessionUser(request, env);
  const admin = !!(me && me.role === 'admin' && (await isAdminAuthed(request, env, me.id)));

  const [cnt, rootsRes] = await Promise.all([
    getCommentCounts(env, perfId),
    env.DB.prepare(
      `SELECT c.id, c.performance_id, c.user_id, c.parent_id, c.reply_to_name, c.content, c.created_at,
              u.username, COALESCE(u.display_name, '') AS display_name, COALESCE(u.avatar_url, '') AS avatar_url
       FROM performance_comments c
       JOIN users u ON u.id = c.user_id
       WHERE c.performance_id = ? AND c.is_deleted = 0 AND c.parent_id IS NULL
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT ? OFFSET ?`
    ).bind(perfId, limit, offset).all(),
  ]);

  const roots = (rootsRes.results || []).map((r) => ({
    ...mapCommentRow(r, me, admin),
    replies: [],
  }));

  if (roots.length) {
    const rootIds = roots.map((r) => r.id);
    const ph = rootIds.map(() => '?').join(',');
    const { results: replyRows } = await env.DB.prepare(
      `SELECT c.id, c.performance_id, c.user_id, c.parent_id, c.reply_to_name, c.content, c.created_at,
              u.username, COALESCE(u.display_name, '') AS display_name, COALESCE(u.avatar_url, '') AS avatar_url
       FROM performance_comments c
       JOIN users u ON u.id = c.user_id
       WHERE c.parent_id IN (${ph}) AND c.is_deleted = 0
       ORDER BY c.created_at ASC, c.id ASC`
    ).bind(...rootIds).all();
    const byParent = new Map(roots.map((r) => [r.id, r]));
    for (const rr of replyRows || []) {
      const parent = byParent.get(Number(rr.parent_id));
      if (parent) parent.replies.push(mapCommentRow(rr, me, admin));
    }
  }

  return json({ total: cnt.total, total_all: cnt.total_all, comments: roots });
}

async function createComment(request, env) {
  const user = await requireUser(request, env);
  csrfCheck(request);
  await checkRateLimit(env, 'comment:' + user.id, 'create_comment', 60, 5);

  const body = await readBody(request);
  const perfId = String(body.performance_id || '').trim();
  const content = String(body.content || '').trim();
  const rawParentId = body.parent_id != null && body.parent_id !== '' ? Number(body.parent_id) : null;

  if (!ID_RE.test(perfId)) throw new HttpError(400, '非法演出 id');
  if (!content) throw new HttpError(400, '评论内容不能为空');
  if (content.length > MAX_COMMENT_LEN) {
    throw new HttpError(400, '评论最多 ' + MAX_COMMENT_LEN + ' 字');
  }
  if (rawParentId !== null && (!Number.isInteger(rawParentId) || rawParentId <= 0)) {
    throw new HttpError(400, '非法回复目标');
  }

  const perf = await env.DB.prepare(
    'SELECT id, status, is_deleted FROM performances WHERE id = ?'
  ).bind(perfId).first();
  if (!perf || perf.is_deleted === 1 || perf.status !== 'approved') {
    throw new HttpError(404, '演出不存在或暂未上线');
  }

  let rootParentId = null;
  let replyToName = '';
  if (rawParentId !== null) {
    const target = await env.DB.prepare(
      `SELECT c.id, c.performance_id, c.parent_id, c.is_deleted,
              u.username, COALESCE(u.display_name, '') AS display_name
       FROM performance_comments c
       JOIN users u ON u.id = c.user_id
       WHERE c.id = ?`
    ).bind(rawParentId).first();
    if (!target || target.is_deleted === 1 || target.performance_id !== perfId) {
      throw new HttpError(404, '要回复的评论不存在或已删除');
    }
    if (target.parent_id != null) {
      rootParentId = Number(target.parent_id);
      replyToName = target.display_name || target.username || '';
    } else {
      rootParentId = Number(target.id);
    }
  }

  const createdAt = nowStr();
  const res = await env.DB.prepare(
    `INSERT INTO performance_comments (performance_id, user_id, parent_id, reply_to_name, content, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(perfId, user.id, rootParentId, replyToName, content, createdAt).run();
  const newId = res.meta ? res.meta.last_row_id : null;

  const cnt = await getCommentCounts(env, perfId);

  return json({
    ok: true,
    total: cnt.total,
    total_all: cnt.total_all,
    comment: {
      id: newId,
      performance_id: perfId,
      user_id: user.id,
      parent_id: rootParentId,
      reply_to_name: replyToName,
      username: user.display_name || user.username,
      handle: user.username,
      avatar_url: user.avatar_url || '',
      content,
      created_at: createdAt,
      can_delete: true,
      replies: rootParentId == null ? [] : undefined,
    },
  }, 201);
}

async function deleteComment(request, env, idStr) {
  const user = await requireUser(request, env);
  csrfCheck(request);
  const id = Number(idStr);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, '非法评论 id');

  const row = await env.DB.prepare(
    'SELECT id, performance_id, user_id, parent_id, is_deleted FROM performance_comments WHERE id = ?'
  ).bind(id).first();
  if (!row || row.is_deleted === 1) throw new HttpError(404, '评论不存在或已删除');

  const admin = user.role === 'admin' && (await isAdminAuthed(request, env, user.id));
  if (row.user_id !== user.id && !admin) {
    throw new HttpError(403, '无权删除此评论');
  }

  if (row.parent_id == null) {
    await env.DB.prepare(
      'UPDATE performance_comments SET is_deleted = 1 WHERE id = ? OR parent_id = ?'
    ).bind(id, id).run();
  } else {
    await env.DB.prepare(
      'UPDATE performance_comments SET is_deleted = 1 WHERE id = ?'
    ).bind(id).run();
  }

  const cnt = await getCommentCounts(env, row.performance_id);

  return json({ ok: true, total: cnt.total, total_all: cnt.total_all, performance_id: row.performance_id });
}

export async function handleReviewComments(env, url) {
  const singer = String(url.searchParams.get('singer') || '').trim();
  const cond = singer ? ' AND p.singer = ?' : '';
  const args = singer ? [singer] : [];
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.performance_id, c.user_id, c.parent_id, c.reply_to_name, c.content, c.created_at,
            u.username, COALESCE(u.display_name, '') AS display_name,
            p.title AS perf_title, p.singer AS perf_singer, p.year AS perf_year, p.city AS perf_city, p.date AS perf_date
     FROM performance_comments c
     JOIN users u ON u.id = c.user_id
     JOIN performances p ON p.id = c.performance_id
     WHERE c.is_deleted = 0 AND p.is_deleted = 0${cond}
     ORDER BY c.created_at DESC, c.id DESC
     LIMIT 100`
  ).bind(...args).all();

  return json({
    comments: (results || []).map((r) => ({
      id: r.id,
      performance_id: r.performance_id,
      parent_id: r.parent_id == null ? null : Number(r.parent_id),
      reply_to_name: r.reply_to_name || '',
      username: r.display_name || r.username,
      handle: r.username,
      content: r.content,
      created_at: r.created_at,
      perf: {
        id: r.performance_id,
        title: r.perf_title,
        singer: r.perf_singer,
        year: r.perf_year,
        city: r.perf_city,
        date: r.perf_date,
      },
    })),
  });
}

export async function handleComments(request, env, url) {
  const { pathname } = url;
  if (pathname === '/api/comments/counts' && request.method === 'GET') {
    return readCounts(url, env);
  }
  if (pathname === '/api/comments' && request.method === 'GET') {
    return listComments(request, env, url);
  }
  if (pathname === '/api/comments' && request.method === 'POST') {
    return createComment(request, env);
  }
  const m = pathname.match(/^\/api\/comments\/(\d+)$/);
  if (m && request.method === 'DELETE') {
    return deleteComment(request, env, m[1]);
  }
  throw new HttpError(405, '不支持的方法');
}
