/* src/contributors.js —— 首页现场统计与贡献者星图公开端点
 *
 * GET /api/contributors:
 *   - 公开只读，免鉴权
 *   - 返回全站已审核演出总数 total_performances
 *   - 返回 Top 20 贡献者（按通过场次降序），含主贡献歌手列表
 *   - 读优化(v17): 将原 3 次全表扫描 performances 合并为 1 次 GROUP BY (user_id, singer) +
 *     1 次 performance_credits 关联，在 Worker 内存同时归并 total_performances / Top 20 / 每人 Top 3 歌手。
 */
import { json } from './db.js';

export async function handleContributors(request, env) {
  if (request.method !== 'GET') {
    return json({ error: 'method not allowed' }, 405);
  }

  const [singersRes, perfAggRes, editAggRes] = await env.DB.batch([
    env.DB.prepare('SELECT id, name_zh, portrait FROM singers WHERE active = 1'),
    env.DB.prepare(
      `SELECT p.user_id, p.singer, COUNT(*) AS cnt
       FROM performances p
       JOIN singers s ON s.id = p.singer AND s.active = 1
       WHERE p.status = 'approved' AND p.is_deleted = 0
       GROUP BY p.user_id, p.singer`
    ),
    env.DB.prepare(
      `SELECT c.user_id, p.singer, COUNT(DISTINCT c.performance_id) AS cnt
       FROM performance_credits c
       JOIN performances p ON p.id = c.performance_id
       JOIN singers s ON s.id = p.singer AND s.active = 1
       WHERE p.status = 'approved' AND p.is_deleted = 0
       GROUP BY c.user_id, p.singer`
    ),
  ]);

  const singerInfo = new Map();
  for (const s of singersRes.results || []) {
    singerInfo.set(s.id, { name: s.name_zh || s.id, portrait: s.portrait || '' });
  }

  let totalPerformances = 0;
  // user_id -> { submit_count, edit_count, singerCounts: Map<singerId, number> }
  const userStats = new Map();
  const ensureStat = (uid) => {
    let st = userStats.get(uid);
    if (!st) {
      st = { submit_count: 0, edit_count: 0, singerCounts: new Map() };
      userStats.set(uid, st);
    }
    return st;
  };

  for (const r of perfAggRes.results || []) {
    const cnt = Number(r.cnt) || 0;
    totalPerformances += cnt;
    const uid = r.user_id ? String(r.user_id) : '';
    if (!uid) continue;
    const st = ensureStat(uid);
    st.submit_count += cnt;
    st.singerCounts.set(r.singer, (st.singerCounts.get(r.singer) || 0) + cnt);
  }

  for (const r of editAggRes.results || []) {
    const cnt = Number(r.cnt) || 0;
    const uid = r.user_id ? String(r.user_id) : '';
    if (!uid || !cnt) continue;
    const st = ensureStat(uid);
    st.edit_count += cnt;
    st.singerCounts.set(r.singer, (st.singerCounts.get(r.singer) || 0) + cnt);
  }

  const ranked = [...userStats.entries()]
    .map(([user_id, st]) => ({
      user_id,
      submit_count: st.submit_count,
      edit_count: st.edit_count,
      count: st.submit_count + st.edit_count,
      singerCounts: st.singerCounts,
    }))
    .filter((u) => u.count > 0)
    .sort((a, b) => (b.count - a.count) || (b.submit_count - a.submit_count))
    .slice(0, 30);

  const userProfile = new Map();
  if (ranked.length) {
    const ph = ranked.map(() => '?').join(',');
    const { results: uRows } = await env.DB.prepare(
      `SELECT id,
              COALESCE(NULLIF(display_name, ''), username, '匿名乐迷') AS name,
              COALESCE(avatar_url, '') AS avatar_url
       FROM users
       WHERE id IN (${ph})`
    ).bind(...ranked.map((u) => u.user_id)).all();
    for (const u of uRows || []) userProfile.set(u.id, u);
  }

  // 只保留在 users 表中存在的真实用户(与原 FROM users u LEFT JOIN 语义一致)
  const contributors = ranked
    .filter((u) => userProfile.has(u.user_id))
    .slice(0, 20)
    .map((u) => {
      const prof = userProfile.get(u.user_id);
      const topSingers = [...u.singerCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([sid, cnt]) => {
          const info = singerInfo.get(sid) || { name: sid, portrait: '' };
          return { id: sid, name: info.name, portrait: info.portrait, count: cnt };
        });
      return {
        user_id: u.user_id,
        name: prof.name,
        avatar_url: prof.avatar_url,
        count: u.count,
        submit_count: u.submit_count,
        edit_count: u.edit_count,
        singers: topSingers,
      };
    });

  return json({
    total_performances: totalPerformances,
    contributors,
  });
}
