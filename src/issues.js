/* src/issues.js —— 演出详情问题反馈 (v14)
 *
 * 用户端 (登录用户)：
 *   POST /api/issues            提交问题反馈 (需登录 + CSRF + 频控 60s 内 5 次)
 *
 * 管理员端 (审核后台)：
 *   GET   /api/review?status=flagged  获取待处理的 flagged 反馈列表
 *   PATCH /api/review/issues/:id      管理员标记解决 (resolve) 或忽略 (dismiss)
 */

import { json, readBody, requireUser, requireAdmin, isAdminAuthed, csrfCheck, checkRateLimit, HttpError } from './db.js';

/** 用户提交问题反馈 */
export async function handleCreateIssue(request, env) {
  const user = await requireUser(request, env);
  csrfCheck(request);
  await checkRateLimit(env, 'issue:' + user.id, 'create_issue', 60, 5);

  const body = await readBody(request);
  const perfId = String(body.performance_id || '').trim();
  const issueType = String(body.issue_type || '').trim();
  const rawLinkId = body.link_id != null ? Number(body.link_id) : null;
  const linkId = Number.isFinite(rawLinkId) ? rawLinkId : null;
  const comment = String(body.comment || '').trim().slice(0, 500);

  if (!perfId) throw new HttpError(400, '缺少 performance_id');
  if (issueType !== 'broken_link' && issueType !== 'other') {
    throw new HttpError(400, '无效的 issue_type');
  }

  // 校验演出存在、已通过审核且未删除
  const { results: perfs } = await env.DB.prepare(
    'SELECT id, status, is_deleted FROM performances WHERE id = ?'
  ).bind(perfId).all();
  if (!perfs.length || Number(perfs[0].is_deleted) === 1 || perfs[0].status !== 'approved') {
    throw new HttpError(404, '演出不存在或已删除');
  }

  // 若指向具体失效链接，校验 link_id 是否隶属该演出
  if (issueType === 'broken_link' && linkId != null) {
    const { results: links } = await env.DB.prepare(
      'SELECT id FROM links WHERE id = ? AND performance_id = ?'
    ).bind(linkId, perfId).all();
    if (!links.length) {
      throw new HttpError(400, '指定的链接不存在于该演出中');
    }
  }

  const res = await env.DB.prepare(
    `INSERT INTO performance_issues (performance_id, link_id, user_id, issue_type, comment, status)
     VALUES (?, ?, ?, ?, ?, 'pending')`
  ).bind(perfId, linkId, user.id, issueType, comment).run();

  return json({ ok: true, id: res.meta ? res.meta.last_row_id : null });
}

/** 转义 SQL LIKE 通配符 */
function escapeLike(q) {
  return String(q || '').replace(/[\\%_]/g, '\\$&');
}

/** 管理员查询 Flagged 问题列表（支持 q 搜索与 paged=1 分页） */
export async function handleReviewIssues(env, url) {
  const singer = url.searchParams.get('singer') || '';
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 80);
  const paged = url.searchParams.get('paged') === '1';
  const rawLimit = Number(url.searchParams.get('limit'));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.floor(rawLimit)) : 50;
  const rawOffset = Number(url.searchParams.get('offset'));
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

  let where = " WHERE i.status = 'pending' AND p.is_deleted = 0";
  const args = [];
  if (singer) {
    where += ' AND p.singer = ?';
    args.push(singer);
  }
  if (q) {
    const like = '%' + escapeLike(q) + '%';
    where +=
      " AND (p.title LIKE ? ESCAPE '\\' OR COALESCE(p.city, '') LIKE ? ESCAPE '\\'" +
      " OR COALESCE(p.date, '') LIKE ? ESCAPE '\\' OR CAST(COALESCE(p.year, '') AS TEXT) LIKE ? ESCAPE '\\'" +
      " OR COALESCE(i.comment, '') LIKE ? ESCAPE '\\' OR COALESCE(u.username, '') LIKE ? ESCAPE '\\'" +
      " OR COALESCE(l.label, '') LIKE ? ESCAPE '\\' OR COALESCE(l.url, '') LIKE ? ESCAPE '\\')";
    for (let k = 0; k < 8; k++) args.push(like);
  }

  const fromJoin =
    ` FROM performance_issues i
      JOIN performances p ON p.id = i.performance_id
      LEFT JOIN links l ON l.id = i.link_id
      JOIN users u ON u.id = i.user_id`;

  let total = null;
  if (paged) {
    const { results: cntRows } = await env.DB.prepare('SELECT COUNT(*) AS n' + fromJoin + where).bind(...args).all();
    total = Number(cntRows[0] && cntRows[0].n ? cntRows[0].n : 0);
  }

  const sql =
    `SELECT i.id, i.performance_id, i.link_id, i.issue_type, i.comment, i.status, i.created_at,
            u.username AS reporter_name,
            p.title AS perf_title, p.singer AS perf_singer, p.year AS perf_year, p.date AS perf_date, p.city AS perf_city,
            l.label AS link_label, l.url AS link_url` +
    fromJoin +
    where +
    ` ORDER BY i.created_at DESC, i.id DESC` +
    (paged ? ' LIMIT ? OFFSET ?' : '');

  const queryArgs = paged ? args.concat([limit, offset]) : args;
  const { results } = await env.DB.prepare(sql).bind(...queryArgs).all();

  const items = results.map((r) => ({
    id: r.id,
    performance_id: r.performance_id,
    link_id: r.link_id,
    issue_type: r.issue_type,
    comment: r.comment || '',
    status: r.status,
    created_at: r.created_at,
    reporter_name: r.reporter_name || '已注销用户',
    perf: {
      id: r.performance_id,
      title: r.perf_title,
      singer: r.perf_singer,
      year: r.perf_year,
      date: r.perf_date,
      city: r.perf_city,
    },
    link: r.link_id ? {
      id: r.link_id,
      label: r.link_label,
      url: r.link_url,
    } : null,
  }));

  if (paged) {
    return json({ items, total, limit, offset, has_more: offset + items.length < total });
  }
  return json(items);
}

/** 管理员标记已处理或忽略 */
export async function handleIssueAction(request, env, user, id) {
  await checkRateLimit(env, 'issact:' + user.id, 'issue_act', 60, 30);
  const body = await readBody(request);
  const action = String(body.action || '');
  if (action !== 'resolve' && action !== 'dismiss') {
    throw new HttpError(400, 'action 必须是 resolve 或 dismiss');
  }

  const newStatus = action === 'dismiss' ? 'dismissed' : 'resolved';
  const res = await env.DB.prepare(
    `UPDATE performance_issues
     SET status = ?, resolved_at = datetime('now'), resolved_by = ?
     WHERE id = ? AND status = 'pending'`
  ).bind(newStatus, user.id, id).run();

  if (res.meta && res.meta.changes === 0) {
    throw new HttpError(404, '该问题记录不存在或已被处理');
  }

  return json({ ok: true, status: newStatus });
}

/** 管理员批量标记已处理或忽略（一次 ≤50 条） */
export async function handleIssueBatch(request, env, user) {
  await checkRateLimit(env, 'issb:' + user.id, 'issue_batch', 60, 20);
  const body = await readBody(request);
  if (body.action !== 'batch') throw new HttpError(400, 'action 必须为 batch');
  const raw = Array.isArray(body.ids) ? body.ids : [];
  const ids = [];
  const seen = new Set();
  for (const x of raw) {
    const n = Number(x);
    if (Number.isInteger(n) && n > 0 && !seen.has(n)) {
      seen.add(n);
      ids.push(n);
    }
  }
  if (!ids.length) throw new HttpError(400, 'ids 需为非空整数数组');
  if (ids.length > 50) throw new HttpError(400, '单次最多 50 条');
  const op = String(body.op || '');
  if (op !== 'resolve' && op !== 'dismiss') throw new HttpError(400, 'op 必须是 resolve 或 dismiss');

  const newStatus = op === 'dismiss' ? 'dismissed' : 'resolved';
  const ph = ids.map(() => '?').join(',');
  const res = await env.DB.prepare(
    `UPDATE performance_issues
     SET status = ?, resolved_at = datetime('now'), resolved_by = ?
     WHERE status = 'pending' AND id IN (${ph})`
  ).bind(newStatus, user.id, ...ids).run();

  return json({ ok: true, op, processed: Number(res.meta && res.meta.changes ? res.meta.changes : 0) });
}
