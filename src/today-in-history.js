/* src/today-in-history.js —— 首页及歌手页「那年今日」演出回顾 API
 *
 * 1. 优先查询与「今天」(MM-DD) 同月同日、且年份早于当年的历史现场演出；
 * 2. 支持通过 ?singer={singerId} 过滤指定歌手；
 * 3. 若今天在历史上轮空 (0 场)，自动启动智能近邻回溯：
 *    回溯至多 5 场，时间窗口最早至「大前天」(前 1~3 天)，按日期由近及远、年份正序排列。
 */
import { json } from './db.js';

export async function handleTodayInHistory(request, env, url) {
  if (request.method !== 'GET') {
    return json({ error: 'Method not allowed' }, 405);
  }

  const q = url.searchParams;

  // 1. 获取目标月份、日期与歌手（优先入参，缺省时取东八区当前日期）
  let month = q.get('month');
  let day = q.get('day');
  const singer = q.get('singer');

  const now = new Date();
  // 东八区 (UTC+8) 时间基准
  const utc8Time = new Date(now.getTime() + (now.getTimezoneOffset() + 480) * 60000);
  const currentYear = utc8Time.getFullYear();

  if (!month || !/^\d{1,2}$/.test(month)) {
    month = String(utc8Time.getMonth() + 1).padStart(2, '0');
  } else {
    month = String(parseInt(month, 10)).padStart(2, '0');
  }

  if (!day || !/^\d{1,2}$/.test(day)) {
    day = String(utc8Time.getDate()).padStart(2, '0');
  } else {
    day = String(parseInt(day, 10)).padStart(2, '0');
  }

  const targetMonthDay = `${month}-${day}`;

  // 2. 优先精确匹配当天 (-MM-DD)
  const exactConds = ["p.status = 'approved'", 'p.is_deleted = 0', "p.date LIKE '%-' || ?", 'CAST(p.year AS INTEGER) < ?'];
  const exactArgs = [targetMonthDay, currentYear];
  if (singer) {
    exactConds.push('p.singer = ?');
    exactArgs.push(singer);
  }

  const exactSql = `
    SELECT p.id, p.singer, p.year, p.date, p.title, p.type, p.venue, p.city,
           COALESCE(s.name_zh, s.name_en, p.singer) AS singer_name,
           s.portrait AS singer_portrait
    FROM performances p
    JOIN singers s ON s.id = p.singer AND s.active = 1
    WHERE ${exactConds.join(' AND ')}
    ORDER BY CAST(p.year AS INTEGER) ASC, p.date ASC;
  `;

  try {
    const { results } = await env.DB.prepare(exactSql).bind(...exactArgs).all();

    if (results && results.length > 0) {
      const items = results.map((row) => {
        const perfYear = parseInt(row.year, 10) || (row.date ? parseInt(row.date.slice(0, 4), 10) : currentYear);
        const anniversary = Math.max(1, currentYear - perfYear);
        return {
          id: row.id,
          singer: row.singer,
          singer_name: row.singer_name || row.singer,
          singer_portrait: row.singer_portrait || null,
          title: row.title || '现场演出',
          type: row.type || '演唱会',
          year: perfYear,
          date: row.date,
          anniversary: anniversary,
          relative_day: '今天',
          date_display: `${parseInt(month, 10)}月${parseInt(day, 10)}日`,
          city: row.city || '',
          venue: row.venue || ''
        };
      });

      return json({
        month: month,
        day: day,
        target: targetMonthDay,
        singer: singer || null,
        is_fallback: false,
        current_year: currentYear,
        total: items.length,
        items: items
      });
    }

    // 3. 当天轮空无演出：启动智能回溯（最早大前天，上限 5 场）
    const targetDateObj = new Date(currentYear, parseInt(month, 10) - 1, parseInt(day, 10));
    const fallbackDays = [
      { offset: 1, label: '昨天' },
      { offset: 2, label: '前天' },
      { offset: 3, label: '大前天' }
    ];

    const offsetMap = {};
    const candidateMds = [];

    for (const item of fallbackDays) {
      const d = new Date(targetDateObj.getTime() - item.offset * 86400000);
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      const md = `${mm}-${dd}`;
      candidateMds.push(md);
      offsetMap[md] = {
        offset: item.offset,
        label: item.label,
        formatted: `${parseInt(mm, 10)}月${parseInt(dd, 10)}日`
      };
    }

    const fallbackConds = [
      "p.status = 'approved'",
      'p.is_deleted = 0',
      'CAST(p.year AS INTEGER) < ?',
      "(p.date LIKE '%-' || ? OR p.date LIKE '%-' || ? OR p.date LIKE '%-' || ?)"
    ];
    const fallbackArgs = [currentYear, candidateMds[0], candidateMds[1], candidateMds[2]];
    if (singer) {
      fallbackConds.push('p.singer = ?');
      fallbackArgs.push(singer);
    }

    const fallbackSql = `
      SELECT p.id, p.singer, p.year, p.date, p.title, p.type, p.venue, p.city,
             COALESCE(s.name_zh, s.name_en, p.singer) AS singer_name,
             s.portrait AS singer_portrait
      FROM performances p
      JOIN singers s ON s.id = p.singer AND s.active = 1
      WHERE ${fallbackConds.join(' AND ')}
      ORDER BY substr(p.date, 6, 5) DESC, CAST(p.year AS INTEGER) ASC
      LIMIT 5;
    `;

    const { results: fallbackResults } = await env.DB.prepare(fallbackSql)
      .bind(...fallbackArgs)
      .all();

    const fallbackItems = (fallbackResults || []).map((row) => {
      const perfYear = parseInt(row.year, 10) || (row.date ? parseInt(row.date.slice(0, 4), 10) : currentYear);
      const anniversary = Math.max(1, currentYear - perfYear);
      const rowMd = (row.date && row.date.length >= 10) ? row.date.slice(5, 10) : '';
      const metaInfo = offsetMap[rowMd] || { label: '', formatted: '' };

      return {
        id: row.id,
        singer: row.singer,
        singer_name: row.singer_name || row.singer,
        singer_portrait: row.singer_portrait || null,
        title: row.title || '现场演出',
        type: row.type || '演唱会',
        year: perfYear,
        date: row.date,
        anniversary: anniversary,
        relative_day: metaInfo.label,
        date_display: metaInfo.formatted,
        city: row.city || '',
        venue: row.venue || ''
      };
    });

    return json({
      month: month,
      day: day,
      target: targetMonthDay,
      singer: singer || null,
      is_fallback: true,
      fallback_candidates: candidateMds,
      current_year: currentYear,
      total: fallbackItems.length,
      items: fallbackItems
    });
  } catch (err) {
    console.error('today-in-history error:', err);
    return json({ error: '数据库查询失败', items: [] }, 500);
  }
}
