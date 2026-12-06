/* modal.js —— 城市演出弹窗 */

(function (root) {
  'use strict';

  // 当前歌手页上下文(/singer/{id}):建议修改链接带上 ?singer= 供提交页预选
  var singer = (location.pathname.match(/^\/singer\/([A-Za-z0-9_-]+)/) || [])[1];

  function esc(s) {
    if (window.Auth && window.Auth.esc) return window.Auth.esc(s);
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function safeHttpUrl(url) {
    if (window.Auth && window.Auth.safeHttpUrl) return window.Auth.safeHttpUrl(url);
    var s = String(url == null ? '' : url).trim();
    if (!s) return '';
    try {
      var u = new URL(s);
      return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : '';
    } catch (e) {
      return '';
    }
  }

  // reaction 六项(Discord 风盖章;无严格语义,见任务 09-08 决策 D1)。
  // display = 自托管 Twemoji(Discord 同款图,CC-BY 4.0;文件见 public/images/twemoji/,后端白名单见 src/reactions.js)。
  // /images/* 走 _headers immutable 缓存头;同 URL 换图需改文件名或手动刷新。
  var REACTIONS = [
    { type: 'goat', file: '1f410', label: 'GOAT' },
    { type: 'skull', file: '1f480', label: 'SKULL' },
    { type: 'heart', file: '2764', label: '爱心' },
    { type: 'thumbdown', file: '1f44e', label: '不喜欢' },
    { type: 'check', file: '2705', label: '打勾' },
    { type: 'cross', file: '274c', label: '打叉' }
  ];
  var _rxBusy = false; // 单飞防连点
  var _fav = new Set();   // 收藏态真源(会话内缓存:本会话已收藏的演出 id);写入后同步,重开弹窗星态一致
  var _favReady = false;  // _fav 已与后端同步(数据预热过或本会话已 toggle)→ 星态只读 _fav,不再用数据里可能过期的 p.favorited 兜底
  var _favBusy = false;   // 收藏 toggle 单飞防连点

  // —— 视频封面懒填(v10,渐进回填) ——
  // 有 meta 的链接随 /api/performances 直接出封面;老数据无 meta → 先文字,弹窗打开时对
  // 「无 cover_url 但白名单 host」的链接顺序调 /api/video-meta,成功且有封面才换装。
  var _coverCache = {};  // 会话内 url → cover_url(懒填成功;弹窗重开直接出封面,不重复请求)
  var _noFill = {};      // 会话内 no-fill(url → true):ok:false/429/无封面 → 本会话不再试
  var LAZY_LIMIT = 5;    // 每开弹窗最多懒填条数(防刷;后端限流 60s/20)

  /** 客户端 host 白名单判定 → 'youtube' | 'bilibili' | ''(镜像 src/video-id.js providerOf 的 host 分支) */
  function clientProvider(url) {
    try {
      var h = new URL(String(url || '').trim()).hostname.toLowerCase();
      if (h === 'youtube.com' || h === 'youtu.be' || h.endsWith('.youtube.com')) return 'youtube';
      if (h === 'bilibili.com' || h === 'b23.tv' || h.endsWith('.bilibili.com') || h.endsWith('.b23.tv')) return 'bilibili';
    } catch (e) { /* ignore */ }
    return '';
  }
  /** 平台徽:bilibili → 小电视图标(simple-icons 官方路径,品牌粉);youtube → 「油管」文字。值均为内部安全 HTML/文本。 */
  var BILI_ICON = '<svg class="bili-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="#FB7299" d="M17.813 4.653h.854c1.51.054 2.769.578 3.773 1.574 1.004.995 1.524 2.249 1.56 3.76v7.36c-.036 1.51-.556 2.769-1.56 3.773s-2.262 1.524-3.773 1.56H5.333c-1.51-.036-2.769-.556-3.773-1.56S.036 18.858 0 17.347v-7.36c.036-1.511.556-2.765 1.56-3.76 1.004-.996 2.262-1.52 3.773-1.574h.774l-1.174-1.12a1.234 1.234 0 0 1-.373-.906c0-.356.124-.658.373-.907l.027-.027c.267-.249.573-.373.92-.373.347 0 .653.124.92.373L9.653 4.44c.071.071.134.142.187.213h4.267a.836.836 0 0 1 .16-.213l2.853-2.747c.267-.249.573-.373.92-.373.347 0 .662.151.929.4.267.249.391.551.391.907 0 .355-.124.657-.373.906zM5.333 7.24c-.746.018-1.373.276-1.88.773-.506.498-.769 1.13-.786 1.894v7.52c.017.764.28 1.395.786 1.893.507.498 1.134.756 1.88.773h13.334c.746-.017 1.373-.275 1.88-.773.506-.498.769-1.129.786-1.893v-7.52c-.017-.765-.28-1.396-.786-1.894-.507-.497-1.134-.755-1.88-.773zM8 11.107c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c0-.373.129-.689.386-.947.258-.257.574-.386.947-.386zm8 0c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c.017-.391.15-.711.4-.96.249-.249.56-.373.933-.373Z"/></svg>';
  function platName(url) {
    return clientProvider(url) === 'youtube' ? '油管' : (clientProvider(url) === 'bilibili' ? BILI_ICON : '');
  }
  /** 可懒填 = 白名单 host(无需客户端解析出 video_id —— b23 等由 /api/video-meta 抓取时补) */
  function canLazyFill(url) {
    return !!clientProvider(url);
  }
  // 图标一律内联 SVG(R12:不用 emoji / Unicode 字符充当图标)
  var PLAY_ICO = '<svg class="ph-play" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 5v14l11-7z"/></svg>';

  /** 封面项 HTML(16/9 缩略图 + 小字 label/平台徽;图即链接)。灰占位在 CSS 由 .is-broken 控制显隐。
   *  所有封面同尺寸(2026-09-11):原 S4d 的 .perf-cover--full 让 is_full 封面占更大格,但当时
   *  7 场「整场」演出各自只有这一条链接 —— 同一条弹窗里凑不出「一大多小」,放大只造成跨演出
   *  的尺寸不一致(380×244 vs 160×120,面积 4~4.8 倍),用户报「有些封面明显比其他大」。 */
  function coverHtml(url, label, plat, coverUrl) {
    var safeUrl = safeHttpUrl(url);
    var safeCov = safeHttpUrl(coverUrl);
    return '<a class="perf-cover" href="' + esc(safeUrl) + '" target="_blank" rel="noopener noreferrer">' +
      '<span class="perf-cover__thumb">' +
      '<img class="perf-cover__img" src="' + esc(safeCov) + '" alt="' + esc(label || '') + '" loading="lazy" referrerpolicy="no-referrer">' +
      '<span class="perf-cover__ph">' + PLAY_ICO + '<span class="ph-txt">' + (plat || '无法加载') + '</span></span>' +
      '</span>' +
      '<span class="perf-cover__meta">' +
      '<span class="perf-cover__label">' + esc(label || '') + '</span>' +
      (plat ? '<span class="perf-cover__plat">' + plat + '</span>' : '') +
      '</span></a>';
  }

  /** 懒填:收集 .perf-links 内「无 cover_url 的文字链接」,顺序调 /api/video-meta?url=,
   *  ok 且有 cover → 换装封面;失败/429/无封面 → 记会话 no-fill 不再试。每开 ≤LAZY_LIMIT 条。
   *  返回 Promise:队列排空时 resolve(open() 的深链定位需在封面换装改高度后复校一次)。
   *  无待填锚点 → 立即 resolve,调用方可无差别 await。 */
  function lazyFillCovers(scope) {
    var anchors = Array.prototype.slice.call((scope || document).querySelectorAll('a.link[data-meta-url]'));
    if (!anchors.length) return Promise.resolve();
    anchors = anchors.slice(0, LAZY_LIMIT);
    return new Promise(function (resolve) {
      (function next(i) {
        if (i >= anchors.length) { resolve(); return; }
        var a = anchors[i];
        var url = a && a.getAttribute('data-meta-url');
        if (!a || !url || _noFill[url] || _coverCache[url]) { next(i + 1); return; }
        fetch('/api/video-meta?url=' + encodeURIComponent(url))
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (data) {
            var safeCov = (data && data.ok && data.meta && data.meta.cover_url) ? safeHttpUrl(data.meta.cover_url) : '';
            if (safeCov) {
              _coverCache[url] = safeCov; // 本会话缓存,弹窗重开直接出封面
              a.outerHTML = coverHtml(url, a.getAttribute('data-label') || '', platName(url), safeCov);
            } else {
              _noFill[url] = true; // ok:false(上游/无封面)/429 → 本会话不再试
            }
          })
          .catch(function () { _noFill[url] = true; })
          .then(function () { next(i + 1); });
      })(0);
    });
  }

  /** 曲目区(S4d):从原 .perf-links 内的 <details class="perf-tracks"> 提出为独立 section,
   *  有 setlist 的场次默认展开(无需点击即可见)。行内标记与 v10 逐字节一致,仅容器变了:
   *  单 P → 每行仅 ?t=;多 P(存在 part>1)→ 每行前置 P 徽、跳转带 ?p=N&t=。
   *  极长 setlist 不做人为截断/折叠:它是档案馆最难替代的内容,弹窗 body 自身滚动承载。 */
  function buildSetlist(baseUrl, tracks) {
    var multiP = false;
    for (var i = 0; i < tracks.length; i++) {
      if ((tracks[i].part || 1) > 1) { multiP = true; break; }
    }
    var html = '<section class="perf-setlist" aria-label="曲目列表">' +
      '<h4 class="perf-setlist__title">曲目 · ' + tracks.length + ' 首</h4>' +
      '<ol class="perf-setlist__list">';
    tracks.forEach(function (t) {
      var tp = t.part || 1;
      var tm = window.TrackTime.format(t.seconds);
      var label = (multiP ? '<span class="part-badge">P' + tp + '</span>' : '') +
        '<span class="tm">' + esc(tm) + '</span><span>' + esc(t.name) + '</span>';
      html += '<li>';
      if (t.seconds != null) {
        var jUrl = safeHttpUrl(window.TrackTime.jumpUrl(baseUrl, t.seconds, tp));
        if (jUrl) {
          html += '<a class="perf-track" href="' + esc(jUrl) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
        } else {
          html += '<span class="perf-track none">' + label + '</span>';
        }
      } else {
        html += '<span class="perf-track none">' + label + '</span>';
      }
      html += '</li>';
    });
    html += '</ol></section>';
    return html;
  }

  /** 「类型」类别标签作醒目 badge,其余标签渲染为小 chip(R6)。
   *  S4d 结构:头部(徽标 + 大号日期 + 收藏)— 标题独占行 — 场馆次要行 — 标签/备注 —
   *  视频链接(封面网格,整场占更大格)— setlist 独立区(默认展开)— 细分隔线下 reactions + 署名。 */
  function buildPerf(p) {
    var tags = p.tags || [];
    var typeTag = null;
    var songTags = [];
    var metaTags = [];
    tags.forEach(function (t) {
      if (t.category_name === '类型') typeTag = t;
      else if (t.category_name === '年份') { /* 年份是结构化字段的影子,不再作为标签出现 */ }
      else if (t.category_name === '歌曲') songTags.push(t);
      else metaTags.push(t);
    });
    var hasSong = songTags.length > 0 || !!(p.tracks && p.tracks.length > 0);
    var typeLabel = typeTag ? typeTag.name : (p.type || '演出');

    // 头部:形式徽标 + 大号日期(Archivo tabular,视觉锚点)+ 收藏星标(右端)
    var topHtml = '<div class="perf-top">';
    topHtml += '<span class="badge type" data-type="' + esc(typeLabel) + '">' + esc(typeLabel) + '</span>';
    topHtml += '<time class="perf-date">' + esc(p.date || (p.year ? String(p.year) : '年份待考')) + '</time>';
    // 收藏星标(仅 p.id 卡;登录用户可收藏,游客点按 → 登录引导)。星态 = 会话 _fav 真源;未预热(首次 open 前)
    // 才用数据 p.favorited 兜底。只插 .perf-top 右端(margin-left:auto),保持 .perf-top 末位为 .perf-fav 的契约(D4)。
    if (p.id) {
      topHtml += '<button type="button" class="perf-share" data-perf-id="' + esc(p.id) + '"' +
        ' title="复制演出链接" aria-label="复制演出链接">' +
        (root.Icons ? root.Icons.get('share') : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 17v-1a5 5 0 0 1 5-5h8"/><polyline points="13 7 17 11 13 15"/></svg>') +
        '</button>';
      var favOn = _favReady ? _fav.has(p.id) : (_fav.has(p.id) || !!p.favorited);
      topHtml += '<button type="button" class="perf-fav' + (favOn ? ' on' : '') + '" data-perf-id="' + esc(p.id) + '"' +
        ' aria-pressed="' + (favOn ? 'true' : 'false') + '" title="收藏">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7-6.2-3.6-6.2 3.6 1.6-7L2 9.2l7.1-.6z"/></svg>' +
        '</button>';
    }
    topHtml += '</div>';

    // 标题独占一行;场馆降为标题下方一行次要信息(修 P2:原 title+place 同行时 .perf-place 的
    // nowrap/flex-shrink:0 会在 375px 把长标题压成一字一行)
    var headHtml = '<div class="perf-head">' +
      '<h3 class="perf-title">' + esc(p.title) + '</h3>' +
      (p.venue ? '<p class="perf-place">' + esc(p.venue) + '</p>' : '') +
      '</div>';

    var metaTagsHtml = '';
    if (metaTags.length) {
      metaTagsHtml = '<div class="perf-tags perf-tags--meta">' + metaTags.map(function (t) {
        return '<span class="tag-chip static">' + esc(t.name) + '</span>';
      }).join('') + '</div>';
    }

    // 当已有整场逐曲时间轴(setlist)时,消除重复展示歌曲静态标签(温哥华场次同曲出现两遍问题);
    // 仅在无整场 setlist 时,渲染全宽通栏歌曲标签,避免塞在右侧窄栏堆出 8~9 行造成左侧视频下方大面积空白。
    var willHaveSetlist = !!(p.links && p.links.some(function (l) { return l.is_full; }) && p.tracks && p.tracks.length && window.TrackTime);
    var songTagsHtml = '';
    if (!willHaveSetlist && songTags.length) {
      songTagsHtml = '<div class="perf-tags perf-tags--songs">' + songTags.map(function (t) {
        return '<span class="tag-chip static">' + esc(t.name) + '</span>';
      }).join('') + '</div>';
    }

    var noteHtml = p.note ? '<p class="perf-note">' + esc(p.note) + '</p>' : '';
    var reactionsHtml = p.id ? '<div class="perf-reactions" data-perf-id="' + esc(p.id) + '"></div>' : '';

    var setlistHtml = '';
    var setlistDone = false;

    // 单视频海报流优化(Option A):仅有 1 条非占位视频链接时,采用媒体对象流排版,
    // 左栏 16:9 封面,右栏排布形式/日期/标题/场馆/标签/反应条,消除右侧 ~75% 留白。
    var isSingleVideo = (p.links && p.links.length === 1 && !p.links[0].placeholder);
    var isTwoVideos = (p.links && p.links.length === 2 && !p.links[0].placeholder && !p.links[1].placeholder);
    var isManySongs = (songTags.length > 4);

    var cardClasses = 'perf';
    if (isSingleVideo) cardClasses += ' perf--single-video';
    if (isManySongs) cardClasses += ' perf--many-songs';

    var html = '<article class="' + cardClasses + '" data-perf-id="' + esc(p.id) + '">';

    if (isSingleVideo) {
      var link = p.links[0];
      var safeLinkUrl = safeHttpUrl(link.url);
      var cov = (!link.placeholder && safeHttpUrl(link.cover_url || _coverCache[link.url])) || '';
      var mediaHtml = '';
      if (cov) {
        mediaHtml = coverHtml(safeLinkUrl, link.label, platName(link.url), cov);
      } else {
        mediaHtml = '<a class="link" href="' + esc(safeLinkUrl) + '" target="_blank" rel="noopener noreferrer"';
        if (!link.placeholder && safeLinkUrl && canLazyFill(safeLinkUrl) && !_noFill[safeLinkUrl] && !_coverCache[safeLinkUrl]) {
          mediaHtml += ' data-meta-url="' + esc(safeLinkUrl) + '" data-label="' + esc(link.label || '') + '"';
        }
        mediaHtml += '>' + esc(link.label) + ' ↗</a>';
      }
      if (link.is_full && !setlistDone && p.tracks && p.tracks.length && window.TrackTime) {
        setlistHtml += buildSetlist(safeLinkUrl, p.tracks);
        setlistDone = true;
      }

      html += topHtml;
      html += '<div class="perf-main">';
      html += '<div class="perf-media">' + mediaHtml + '</div>';
      html += '<div class="perf-info">';
      html += headHtml;
      html += metaTagsHtml;
      html += songTagsHtml;
      html += noteHtml;
      html += reactionsHtml;
      html += '</div>'; // .perf-info
      html += '</div>'; // .perf-main
      html += setlistHtml;
    } else {
      var useSplitBody = (isTwoVideos && !willHaveSetlist && songTags.length > 0);
      html += topHtml;
      html += headHtml;
      html += metaTagsHtml;
      html += noteHtml;

      if (useSplitBody) {
        html += '<div class="perf-body perf-body--split">';
      }

      html += '<div class="perf-links">';
      if (p.links && p.links.length) {
        p.links.forEach(function (l) {
          var safeLUrl = safeHttpUrl(l.url);
          var cov = (!l.placeholder && safeHttpUrl(l.cover_url || _coverCache[l.url])) || '';
          var isFull = !!l.is_full;
          if (cov) {
            html += coverHtml(safeLUrl, l.label, platName(l.url), cov);
          } else {
            html += '<a class="link" href="' + esc(safeLUrl) + '" target="_blank" rel="noopener noreferrer"';
            if (!l.placeholder && safeLUrl && canLazyFill(safeLUrl) && !_noFill[safeLUrl] && !_coverCache[safeLUrl]) {
              html += ' data-meta-url="' + esc(safeLUrl) + '" data-label="' + esc(l.label || '') + '"';
            }
            html += '>' + esc(l.label) + ' ↗</a>';
          }
          if (isFull && !setlistDone && p.tracks && p.tracks.length && window.TrackTime) {
            setlistHtml += buildSetlist(safeLUrl, p.tracks);
            setlistDone = true;
          }
        });
      } else {
        html += '<span class="link none">暂无链接</span>';
      }
      html += '</div>'; // .perf-links

      html += songTagsHtml;

      if (useSplitBody) {
        html += '</div>'; // .perf-body--split
      }

      html += setlistHtml;
      html += reactionsHtml;
    }

    // 无歌曲提示(reaction 之下、底部动作行之上)
    if (!hasSong) {
      html += '<p class="perf-songs-empty">本条尚未收录歌曲 —— 欢迎补上曲目。</p>';
    }

    if (p.id) {
      var cmIco = window.Icons ? Icons.get('comment', 'perf-comments-toggle__ico') : '';
      html += '<div class="perf-comments-wrap" data-perf-id="' + esc(p.id) + '">' +
        '<button type="button" class="perf-comments-toggle" aria-expanded="false">' +
          cmIco +
          '<span class="perf-comments-toggle__label">评论</span>' +
          '<span class="perf-comments-toggle__count">0</span>' +
        '</button>' +
        '<div class="perf-comments-panel" hidden></div>' +
      '</div>';

      // 底部动作行:报错与反馈(?)按钮(左)+ 贡献署名(同行右侧)。明确区分首发提交者与参与修订者(11-12)
      var creditBits = [];
      if (p.submitted_by) {
        creditBits.push('<span class="perf-credit__submitter" title="首位提交创建者">首发 @' + esc(p.submitted_by) + '</span>');
      }
      var editors = (p.editors || []).filter(function (n) { return n && n !== p.submitted_by; });
      if (editors.length) {
        creditBits.push('<span class="perf-credit__editors" title="参与修改并通过">🛠️ 参与修订: ' + editors.map(function (n) { return '@' + esc(n); }).join('、') + '</span>');
      }
      html += '<div class="perf-foot">';
      html += '<button type="button" class="perf-help-btn" data-perf-id="' + esc(p.id) + '" title="补充修改 / 报错反馈" aria-label="补充修改 / 报错反馈">' +
        '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>' +
        '</button>';
      if (creditBits.length) html += '<div class="perf-credit">' + creditBits.join(' · ') + '</div>';
      html += '</div>';
    }
    html += '</article>';
    return html;
  }

  /** 渲染一条 reaction 条:六按钮 + 计数(0 也显)+ 自己点过的高亮;Twemoji PNG 图标 */
  function renderReactions(el, state) {
    var counts = (state && state.counts) || {};
    var mine = (state && state.mine) || [];
    var mineSet = {};
    mine.forEach(function (t) { mineSet[t] = true; });
    el.innerHTML = REACTIONS.map(function (r) {
      return '<button type="button" class="rt-btn' + (mineSet[r.type] ? ' on' : '') + '" data-type="' + r.type + '" title="' + esc(r.label) + '">' +
        '<img class="rt-ico" src="/images/twemoji/' + r.file + '.png" alt="" loading="lazy" width="16" height="16">' +
        '<span class="rt-n">' + (counts[r.type] || 0) + '</span></button>';
    }).join('');
  }

  /** 反应计数缓存(读优化 v17):
   *  - 公开计数(counts)优先由 /api/performances 的 reaction_counts 同步灌入(seedReactionCounts,0 额外请求);
   *  - 弹窗打开时同步同帧渲染准确数字;登录用户仅按当前城市演出发 1 次 ?mine_only=1 补个人高亮态;
   *  - 游客 0 次 /api/reactions 请求。 */
  var _rxCache = {};        // id → { counts, mine, _mineLoaded }
  var _rxFetching = {};     // id → true(请求在途,防重发)
  var _rxMineFetching = {}; // id → true(mine_only 在途)
  var _rxChunk = 50;        // 与后端 GET ids 上限一致

  /** 用缓存(缺则空态)重绘当前弹窗内所有反应条 —— 同步执行,与弹窗其它 UI 同帧出现 */
  function paintReactionBars() {
    var bars = document.querySelectorAll('#modal-body .perf-reactions');
    for (var i = 0; i < bars.length; i++) {
      var el = bars[i];
      renderReactions(el, _rxCache[el.getAttribute('data-perf-id')]);
    }
  }

  /** 从 /api/performances 下发的 reaction_counts 同步灌入缓存(0 网络请求) */
  function seedReactionCounts(perfs) {
    if (!Array.isArray(perfs)) return;
    for (var i = 0; i < perfs.length; i++) {
      var p = perfs[i];
      if (!p || !p.id || !p.reaction_counts) continue;
      var prev = _rxCache[p.id];
      _rxCache[p.id] = {
        counts: Object.assign({}, p.reaction_counts),
        mine: prev ? (prev.mine || []) : [],
        _mineLoaded: prev ? !!prev._mineLoaded : false,
      };
    }
    paintReactionBars();
  }

  /** 兜底拉缺失 counts 的 id(仅当接口未内嵌 reaction_counts 时触发) */
  function ensureCounts(ids) {
    var need = ids.filter(function (id) { return id && !_rxCache[id] && !_rxFetching[id]; });
    for (var i = 0; i < need.length; i += _rxChunk) {
      (function (chunk) {
        chunk.forEach(function (id) { _rxFetching[id] = true; });
        fetch('/api/reactions?ids=' + encodeURIComponent(chunk.join(',')))
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (data) {
            if (data && data.reactions) {
              Object.keys(data.reactions).forEach(function (id) {
                var st = data.reactions[id];
                _rxCache[id] = { counts: st.counts || {}, mine: st.mine || [], _mineLoaded: true };
              });
              paintReactionBars();
            }
          })
          .catch(function () {})
          .then(function () { chunk.forEach(function (id) { delete _rxFetching[id]; }); });
      })(need.slice(i, i + _rxChunk));
    }
  }

  /** 登录用户打开某城市弹窗时,按该城演出发 1 次 mine_only=1 轻请求回填个人高亮态 */
  function ensureMineReactions(ids) {
    var user = window.Auth && ((Auth.currentUser && Auth.currentUser()) || (Auth.cachedUser && Auth.cachedUser()));
    if (!user) return;
    var need = ids.filter(function (id) {
      if (!id || _rxMineFetching[id] || _rxFetching[id]) return false;
      return !(_rxCache[id] && _rxCache[id]._mineLoaded);
    });
    for (var i = 0; i < need.length; i += _rxChunk) {
      (function (chunk) {
        chunk.forEach(function (id) { _rxMineFetching[id] = true; });
        fetch('/api/reactions?ids=' + encodeURIComponent(chunk.join(',')) + '&mine_only=1')
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (data) {
            if (data && data.reactions) {
              Object.keys(data.reactions).forEach(function (id) {
                var prev = _rxCache[id] || { counts: {}, mine: [] };
                prev.mine = (data.reactions[id] && data.reactions[id].mine) || [];
                prev._mineLoaded = true;
                _rxCache[id] = prev;
              });
              paintReactionBars();
            }
          })
          .catch(function () {})
          .then(function () { chunk.forEach(function (id) { delete _rxMineFetching[id]; }); });
      })(need.slice(i, i + _rxChunk));
    }
  }

  /** 兼容旧调用签名:传演出数组直接走零请求 seedReactionCounts;传纯 id 数组走兜底 ensureCounts */
  function prefetchReactions(list) {
    if (!Array.isArray(list) || !list.length) return;
    if (typeof list[0] === 'object' && list[0] !== null) {
      seedReactionCounts(list);
    } else {
      ensureCounts(list.filter(Boolean));
    }
  }

  /** 评论数与列表缓存/预取(方案 A 增强):
   *  - 计数优先直接从 /api/performances 的 comment_count 灌入(零额外请求);
   *  - 弹窗打开时对当前城市内有评论的演出后台预取首屏评论,悬停/按下入口时也会提前触发;
   *  - 0 条评论直接秒开空态,不发请求。 */
  var _cmCache = {};
  var _cmFetching = {};
  var _cmListCache = {};    // perfId -> { total, items }
  var _cmListInflight = {}; // perfId -> Promise
  var _cmPageSize = 20;

  function paintCommentToggles() {
    var wraps = document.querySelectorAll('#modal-body .perf-comments-wrap');
    for (var i = 0; i < wraps.length; i++) {
      var id = wraps[i].getAttribute('data-perf-id');
      var cntEl = wraps[i].querySelector('.perf-comments-toggle__count');
      if (cntEl && id) cntEl.textContent = String(_cmCache[id] || 0);
    }
  }

  function ensureCommentCounts(ids) {
    var need = ids.filter(function (id) { return id && _cmCache[id] === undefined && !_cmFetching[id]; });
    for (var i = 0; i < need.length; i += _rxChunk) {
      (function (chunk) {
        chunk.forEach(function (id) { _cmFetching[id] = true; });
        fetch('/api/comments/counts?ids=' + encodeURIComponent(chunk.join(',')))
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (data) {
            if (data && data.counts) {
              Object.keys(data.counts).forEach(function (id) { _cmCache[id] = Number(data.counts[id]) || 0; });
              paintCommentToggles();
            }
          })
          .catch(function () {})
          .then(function () { chunk.forEach(function (id) { delete _cmFetching[id]; }); });
      })(need.slice(i, i + _rxChunk));
    }
  }

  function prefetchCommentCounts(itemsOrIds) {
    var missing = [];
    (itemsOrIds || []).forEach(function (it) {
      if (!it) return;
      if (typeof it === 'string') {
        missing.push(it);
      } else if (it.id) {
        if (typeof it.comment_count === 'number') {
          _cmCache[it.id] = it.comment_count;
        } else {
          missing.push(it.id);
        }
      }
    });
    if (missing.length) ensureCommentCounts(missing);
  }

  function fetchCommentsPage(perfId, offset) {
    if (offset === 0 && _cmListCache[perfId]) {
      return Promise.resolve({ ok: true, data: { total: _cmListCache[perfId].total, comments: _cmListCache[perfId].items.slice() } });
    }
    if (offset === 0 && _cmListInflight[perfId]) {
      return _cmListInflight[perfId];
    }
    var p = fetch('/api/comments?performance_id=' + encodeURIComponent(perfId) + '&limit=' + _cmPageSize + '&offset=' + offset)
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (res) {
        if (offset === 0) delete _cmListInflight[perfId];
        if (res.ok && offset === 0) {
          var total = Number(res.data && res.data.total) || 0;
          var totalAll = Number(res.data && res.data.total_all != null ? res.data.total_all : total) || 0;
          var items = (res.data && res.data.comments) || [];
          _cmCache[perfId] = totalAll;
          _cmListCache[perfId] = { total: total, total_all: totalAll, items: items.slice() };
          paintCommentToggles();
        }
        return res;
      })
      .catch(function (err) {
        if (offset === 0) delete _cmListInflight[perfId];
        throw err;
      });
    if (offset === 0) _cmListInflight[perfId] = p;
    return p;
  }

  function prefetchCommentList(perfId) {
    if (!perfId || _cmListCache[perfId] || _cmListInflight[perfId] || _cmCache[perfId] === 0) return;
    fetchCommentsPage(perfId, 0).catch(function () {});
  }

  function fmtCommentTime(t) {
    return window.Auth && Auth.fmtUtcLocal ? Auth.fmtUtcLocal(t) : String(t || '').slice(0, 16);
  }

  function commentSingleHtml(c, isReply) {
    var av = window.Auth && Auth.avatarSrc ? Auth.avatarSrc(c.avatar_url, c.username) : '';
    var avHtml = av
      ? '<img class="perf-comment__avatar" src="' + esc(av) + '" alt="" width="24" height="24" loading="lazy">'
      : '<span class="perf-comment__avatar perf-comment__avatar--ph">' + esc((c.username || '?').slice(0, 1).toUpperCase()) + '</span>';
    var replyBtn = '<button type="button" class="perf-comment-reply-btn" data-comment-id="' + esc(c.id) + '" data-reply-name="' + esc(c.username) + '">回复</button>';
    var moreIco = window.Icons ? Icons.get('more') : '⋯';
    var delMenuItem = c.can_delete
      ? '<button type="button" class="perf-comment-menu__item perf-comment-menu__item--danger" data-cm-act="delete" data-comment-id="' + esc(c.id) + '">删除</button>'
      : '';
    var moreWrap =
      '<div class="perf-comment-more-wrap">' +
        '<button type="button" class="ghost-icon-btn perf-comment-more-btn" aria-expanded="false" aria-label="更多操作" title="更多操作">' + moreIco + '</button>' +
        '<div class="perf-comment-menu" role="menu" hidden>' +
          '<button type="button" class="perf-comment-menu__item" data-cm-act="copy" data-comment-id="' + esc(c.id) + '">复制内容</button>' +
          '<button type="button" class="perf-comment-menu__item" data-cm-act="report" data-comment-id="' + esc(c.id) + '">举报</button>' +
          delMenuItem +
        '</div>' +
      '</div>';
    var replyPrefix = (isReply && c.reply_to_name)
      ? '<span class="perf-comment__reply-to">回复 @' + esc(c.reply_to_name) + '：</span>'
      : '';
    return '<div class="perf-comment-item' + (isReply ? ' perf-comment-item--reply' : '') + '" data-comment-id="' + esc(c.id) + '">' +
      avHtml +
      '<div class="perf-comment__body">' +
        '<div class="perf-comment__meta">' +
          '<span class="perf-comment__author">' + esc(c.username) + '</span>' +
          '<span class="perf-comment__time">' + esc(fmtCommentTime(c.created_at)) + '</span>' +
          replyBtn +
          moreWrap +
        '</div>' +
        '<div class="perf-comment__text">' + replyPrefix + esc(c.content) + '</div>' +
      '</div>' +
    '</div>';
  }

  function commentItemHtml(c, replyTo) {
    var replies = c.replies || [];
    var repliesHtml = replies.length
      ? '<div class="perf-comment-replies">' + replies.map(function (r) { return commentSingleHtml(r, true); }).join('') + '</div>'
      : '';
    var showReplyBox = replyTo && Number(replyTo.rootId) === Number(c.id);
    var replyBoxHtml = showReplyBox
      ? '<div class="perf-comment-reply-box">' +
          '<div class="perf-comment-reply-box__head">' +
            '<span>回复 @' + esc(replyTo.username) + '</span>' +
            '<button type="button" class="perf-comment-reply-cancel">取消</button>' +
          '</div>' +
          '<textarea class="input perf-comment-reply-input" rows="2" maxlength="500" placeholder="写下你的回复…（最多 500 字）"></textarea>' +
          '<div class="perf-comment-composer__foot">' +
            '<span class="perf-comment-reply-err" hidden></span>' +
            '<button type="button" class="btn btn--sm perf-comment-reply-submit">发送回复</button>' +
          '</div>' +
        '</div>'
      : '';
    return '<div class="perf-comment-thread" data-root-id="' + esc(c.id) + '">' +
      commentSingleHtml(c, false) +
      repliesHtml +
      replyBoxHtml +
    '</div>';
  }

  function renderCommentsPanel(wrap, state) {
    var panel = wrap.querySelector('.perf-comments-panel');
    if (!panel) return;
    var user = window.Auth && ((Auth.currentUser && Auth.currentUser()) || (Auth.cachedUser && Auth.cachedUser()));
    var composerHtml = user
      ? '<div class="perf-comment-composer">' +
          '<textarea class="input perf-comment-input" rows="2" maxlength="500" placeholder="写下你对这场演出的回忆或现场感受…（最多 500 字）"></textarea>' +
          '<div class="perf-comment-composer__foot">' +
            '<span class="perf-comment-err" hidden></span>' +
            '<button type="button" class="btn btn--sm perf-comment-submit">发表评论</button>' +
          '</div>' +
        '</div>'
      : '<p class="perf-comment-login-tip">登录后可发表评论或回复 · <a href="/profile">去登录</a></p>';

    var listHtml = '';
    if (state.loading && !state.items.length) {
      listHtml = '<p class="perf-comment-empty">加载中…</p>';
    } else if (state.error) {
      listHtml = '<p class="perf-comment-empty perf-comment-empty--err">' + esc(state.error) + '</p>';
    } else if (!state.items.length) {
      listHtml = '<p class="perf-comment-empty">暂无评论，来写下第一条现场回忆吧。</p>';
    } else {
      listHtml = '<div class="perf-comment-list">' + state.items.map(function (c) { return commentItemHtml(c, state.replyTo); }).join('') + '</div>';
      if (state.items.length < state.total) {
        listHtml += '<button type="button" class="btn btn--ghost btn--sm perf-comment-more"' + (state.loading ? ' disabled' : '') + '>' +
          (state.loading ? '加载中…' : '加载更多（剩余 ' + (state.total - state.items.length) + ' 条）') +
        '</button>';
      }
    }
    panel.innerHTML = composerHtml + listHtml;
  }

  function loadComments(wrap, reset) {
    var perfId = wrap.getAttribute('data-perf-id');
    if (!perfId) return;
    var state = wrap._cmState || { items: [], total: _cmCache[perfId] || 0, loading: false, error: '' };
    if (state.loading) return;
    if (reset) {
      if (_cmListCache[perfId]) {
        state.items = _cmListCache[perfId].items.slice();
        state.total = _cmListCache[perfId].total;
        state.loading = false;
        state.error = '';
        wrap._cmState = state;
        renderCommentsPanel(wrap, state);
        return;
      }
      if (_cmCache[perfId] === 0) {
        state.items = [];
        state.total = 0;
        state.loading = false;
        state.error = '';
        _cmListCache[perfId] = { total: 0, items: [] };
        wrap._cmState = state;
        renderCommentsPanel(wrap, state);
        return;
      }
      state.items = [];
      state.error = '';
    }
    state.loading = true;
    wrap._cmState = state;
    renderCommentsPanel(wrap, state);

    fetchCommentsPage(perfId, state.items.length)
      .then(function (res) {
        state.loading = false;
        if (!res.ok) {
          state.error = (res.data && res.data.error) || '评论加载失败';
        } else {
          state.total = Number(res.data.total) || 0;
          var totalAll = Number(res.data.total_all != null ? res.data.total_all : state.total) || 0;
          state.items = state.items.concat(res.data.comments || []);
          _cmCache[perfId] = totalAll;
          if (state.items.length <= _cmPageSize) {
            _cmListCache[perfId] = { total: state.total, total_all: totalAll, items: state.items.slice() };
          }
          paintCommentToggles();
        }
        renderCommentsPanel(wrap, state);
      })
      .catch(function () {
        state.loading = false;
        state.error = '网络错误，请稍后重试';
        renderCommentsPanel(wrap, state);
      });
  }

  function toggleComments(btn) {
    var wrap = btn.closest('.perf-comments-wrap');
    if (!wrap) return;
    var panel = wrap.querySelector('.perf-comments-panel');
    if (!panel) return;
    var expanded = btn.getAttribute('aria-expanded') === 'true';
    var next = !expanded;
    btn.setAttribute('aria-expanded', next ? 'true' : 'false');
    panel.hidden = !next;
    if (next && !wrap._cmLoaded) {
      wrap._cmLoaded = true;
      loadComments(wrap, true);
    }
  }

  function submitComment(btn) {
    var wrap = btn.closest('.perf-comments-wrap');
    if (!wrap || !window.Auth) return;
    var perfId = wrap.getAttribute('data-perf-id');
    var input = wrap.querySelector('.perf-comment-input');
    var errEl = wrap.querySelector('.perf-comment-err');
    if (!perfId || !input) return;
    var content = input.value.trim();
    if (!content) {
      if (window.AppDialog && AppDialog.toast) AppDialog.toast('请输入评论内容', { type: 'warning' });
      input.focus();
      return;
    }
    if (errEl) errEl.hidden = true;
    btn.disabled = true;
    btn.textContent = '发送中…';
    window.Auth.request('POST', '/api/comments', { performance_id: perfId, content: content })
      .then(function (res) {
        btn.disabled = false;
        btn.textContent = '发表评论';
        if (!res.ok) {
          var errMsg = res.status === 401 ? '请先登录后再发表评论' : ((res.data && res.data.error) || '发表失败，请重试');
          if (window.AppDialog && AppDialog.toast) AppDialog.toast(errMsg, { type: 'error' });
          return;
        }
        var state = wrap._cmState || { items: [], total: 0, loading: false, error: '' };
        if (res.data && res.data.comment) {
          res.data.comment.replies = res.data.comment.replies || [];
          state.items.unshift(res.data.comment);
        }
        state.total = Number(res.data && res.data.total != null ? res.data.total : state.items.length);
        var totalAll = Number(res.data && res.data.total_all != null ? res.data.total_all : state.total);
        _cmCache[perfId] = totalAll;
        _cmListCache[perfId] = { total: state.total, total_all: totalAll, items: state.items.slice() };
        wrap._cmState = state;
        paintCommentToggles();
        renderCommentsPanel(wrap, state);
      })
      .catch(function () {
        btn.disabled = false;
        btn.textContent = '发表评论';
        if (window.AppDialog && AppDialog.toast) AppDialog.toast('网络错误，请稍后重试', { type: 'error' });
      });
  }

  function deleteCommentItem(btn) {
    var wrap = btn.closest('.perf-comments-wrap');
    var id = btn.getAttribute('data-comment-id');
    if (!wrap || !id || !window.Auth) return;
    var perfId = wrap.getAttribute('data-perf-id');
    btn.disabled = true;
    window.Auth.request('DELETE', '/api/comments/' + encodeURIComponent(id))
      .then(function (res) {
        if (!res.ok) {
          btn.disabled = false;
          return;
        }
        var state = wrap._cmState;
        if (state) {
          state.items = state.items.filter(function (c) { return String(c.id) !== String(id); });
          state.items.forEach(function (c) {
            if (c.replies && c.replies.length) {
              c.replies = c.replies.filter(function (r) { return String(r.id) !== String(id); });
            }
          });
          state.total = Number(res.data && res.data.total != null ? res.data.total : state.items.length);
          var totalAll = Number(res.data && res.data.total_all != null ? res.data.total_all : Math.max(0, (_cmCache[perfId] || 1) - 1));
          _cmCache[perfId] = totalAll;
          _cmListCache[perfId] = { total: state.total, total_all: totalAll, items: state.items.slice() };
          paintCommentToggles();
          renderCommentsPanel(wrap, state);
        }
      })
      .catch(function () { btn.disabled = false; });
  }

  function closeAllCommentMenus(exceptMenu) {
    var menus = document.querySelectorAll('#modal-body .perf-comment-menu');
    for (var i = 0; i < menus.length; i++) {
      if (menus[i] !== exceptMenu && !menus[i].hidden) {
        menus[i].hidden = true;
        var b = menus[i].parentNode && menus[i].parentNode.querySelector('.perf-comment-more-btn');
        if (b) b.setAttribute('aria-expanded', 'false');
      }
    }
  }

  function findCommentInState(state, commentId) {
    if (!state || !state.items) return null;
    for (var i = 0; i < state.items.length; i++) {
      if (String(state.items[i].id) === String(commentId)) return state.items[i];
      var replies = state.items[i].replies || [];
      for (var j = 0; j < replies.length; j++) {
        if (String(replies[j].id) === String(commentId)) return replies[j];
      }
    }
    return null;
  }

  function toggleCommentMenu(btn) {
    var wrap = btn.closest('.perf-comment-more-wrap');
    var menu = wrap && wrap.querySelector('.perf-comment-menu');
    if (!menu) return;
    var nextOpen = menu.hidden;
    closeAllCommentMenus(menu);
    menu.hidden = !nextOpen;
    btn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
  }

  function handleCommentMenuAction(itemBtn) {
    var act = itemBtn.getAttribute('data-cm-act');
    var id = itemBtn.getAttribute('data-comment-id');
    var wrap = itemBtn.closest('.perf-comments-wrap');
    if (!wrap || !id) return;
    var perfId = wrap.getAttribute('data-perf-id');
    var c = findCommentInState(wrap._cmState, id);
    closeAllCommentMenus(null);

    if (act === 'copy') {
      if (c && c.content && window.ShareUtils && ShareUtils.copyToClipboard) {
        ShareUtils.copyToClipboard(c.content, function () {
          if (window.AppDialog && AppDialog.toast) AppDialog.toast('已复制评论内容', { type: 'success' });
        }, function () {
          if (window.AppDialog && AppDialog.toast) AppDialog.toast('复制失败，请手动复制', { type: 'error' });
        });
      }
      return;
    }

    if (act === 'report') {
      var user = window.Auth && ((Auth.currentUser && Auth.currentUser()) || (Auth.cachedUser && Auth.cachedUser()));
      if (!user) {
        if (window.AppDialog && AppDialog.toast) AppDialog.toast('请先登录后再举报评论', { type: 'info' });
        return;
      }
      if (!c) return;
      if (window.AppDialog && AppDialog.prompt) {
        AppDialog.prompt({
          message: '举报 @' + c.username + '：' + String(c.content || '').slice(0, 60) + (String(c.content || '').length > 60 ? '…' : ''),
          placeholder: '举报原因（选填）',
          multiline: true,
          confirmText: '提交举报'
        }).then(function (extra) {
          if (extra === null) return;
          var trimmed = String(extra || '').trim();
          var payload = '【举报评论 #' + c.id + ' @' + c.username + '】' +
            (trimmed ? ('原因：' + trimmed + '｜') : '') +
            String(c.content || '').slice(0, 120);
          window.Auth.request('POST', '/api/issues', {
            performance_id: perfId,
            issue_type: 'other',
            comment: payload.slice(0, 500)
          }).then(function (res) {
            if (res.ok) {
              if (AppDialog.toast) AppDialog.toast('已提交举报，感谢反馈', { type: 'success' });
            } else if (AppDialog.toast) {
              AppDialog.toast((res.data && res.data.error) || '举报失败，请稍后重试', { type: 'error' });
            }
          }).catch(function () {
            if (AppDialog.toast) AppDialog.toast('网络错误，请稍后重试', { type: 'error' });
          });
        });
      }
      return;
    }

    if (act === 'delete') {
      if (window.AppDialog && AppDialog.confirm) {
        AppDialog.confirm({
          message: '确认删除这条评论？删除后不可恢复。',
          confirmText: '确认删除',
          danger: true
        }).then(function (ok) {
          if (ok) deleteCommentItem(itemBtn);
        });
      }
    }
  }

  function openReplyBox(btn) {
    var wrap = btn.closest('.perf-comments-wrap');
    var thread = btn.closest('.perf-comment-thread');
    if (!wrap || !thread) return;
    var user = window.Auth && ((Auth.currentUser && Auth.currentUser()) || (Auth.cachedUser && Auth.cachedUser()));
    if (!user) {
      if (window.AppDialog && AppDialog.toast) AppDialog.toast('请先登录后再回复', { type: 'info' });
      var panel = wrap.querySelector('.perf-comments-panel');
      var tip = panel && panel.querySelector('.perf-comment-login-tip');
      if (tip) {
        tip.classList.add('is-flash');
        setTimeout(function () { tip.classList.remove('is-flash'); }, 900);
      }
      return;
    }
    var state = wrap._cmState;
    if (!state) return;
    state.replyTo = {
      id: Number(btn.getAttribute('data-comment-id')),
      rootId: Number(thread.getAttribute('data-root-id')),
      username: btn.getAttribute('data-reply-name') || ''
    };
    renderCommentsPanel(wrap, state);
    var inp = wrap.querySelector('.perf-comment-reply-input');
    if (inp) inp.focus();
  }

  function cancelReplyBox(btn) {
    var wrap = btn.closest('.perf-comments-wrap');
    if (!wrap || !wrap._cmState) return;
    wrap._cmState.replyTo = null;
    renderCommentsPanel(wrap, wrap._cmState);
  }

  function submitReply(btn) {
    var wrap = btn.closest('.perf-comments-wrap');
    if (!wrap || !wrap._cmState || !wrap._cmState.replyTo || !window.Auth) return;
    var perfId = wrap.getAttribute('data-perf-id');
    var state = wrap._cmState;
    var input = wrap.querySelector('.perf-comment-reply-input');
    var errEl = wrap.querySelector('.perf-comment-reply-err');
    if (!perfId || !input) return;
    var content = input.value.trim();
    if (!content) {
      if (window.AppDialog && AppDialog.toast) AppDialog.toast('请输入回复内容', { type: 'warning' });
      input.focus();
      return;
    }
    if (errEl) errEl.hidden = true;
    btn.disabled = true;
    btn.textContent = '发送中…';
    window.Auth.request('POST', '/api/comments', {
      performance_id: perfId,
      parent_id: state.replyTo.id,
      content: content
    }).then(function (res) {
      btn.disabled = false;
      btn.textContent = '发送回复';
      if (!res.ok) {
        var errMsg = res.status === 401 ? '请先登录后再回复' : ((res.data && res.data.error) || '回复失败，请重试');
        if (window.AppDialog && AppDialog.toast) AppDialog.toast(errMsg, { type: 'error' });
        return;
      }
      if (res.data && res.data.comment) {
        var rootId = Number(res.data.comment.parent_id || state.replyTo.rootId);
        for (var i = 0; i < state.items.length; i++) {
          if (Number(state.items[i].id) === rootId) {
            state.items[i].replies = state.items[i].replies || [];
            state.items[i].replies.push(res.data.comment);
            break;
          }
        }
      }
      state.replyTo = null;
      state.total = Number(res.data && res.data.total != null ? res.data.total : state.total);
      var totalAll = Number(res.data && res.data.total_all != null ? res.data.total_all : ((_cmCache[perfId] || 0) + 1));
      _cmCache[perfId] = totalAll;
      _cmListCache[perfId] = { total: state.total, total_all: totalAll, items: state.items.slice() };
      paintCommentToggles();
      renderCommentsPanel(wrap, state);
    }).catch(function () {
      btn.disabled = false;
      btn.textContent = '发送回复';
      if (window.AppDialog && AppDialog.toast) AppDialog.toast('网络错误，请稍后重试', { type: 'error' });
    });
  }

  /** 提前灌收藏态:歌手数据加载完成后把 favorited=true 的 id 写入 _fav(镜像 prefetchReactions 调用点);
   *  数据带出的 favorited 是请求时刻真值,会话内后续 toggle 以 _fav 为准。 */
  function prefetchFavorites(items) {
    (items || []).forEach(function (i) {
      if (i && i.id && i.favorited) _fav.add(i.id);
    });
    _favReady = true; // 预热后 _fav 即与后端一致 → 后续星态以 _fav 为唯一真源
  }

  /** 轻提示统一走 AppDialog.toast（登录引导 / 失败反馈，避免在反应条内插入凸出 DOM 节点） */
  function reactNote(el, html, extra) {
    var msg = String(html || '').replace(/<[^>]+>/g, '').replace(/\s*·\s*去登录\s*$/, '').trim();
    if (msg && window.AppDialog && typeof window.AppDialog.toast === 'function') {
      window.AppDialog.toast(msg, { type: extra === 'err' ? 'error' : 'info' });
    }
  }

  /** 点按瞬时反馈:底色短暂高亮后自动复原(登录引导/会话失效用,不产生真实记录)。cls 默认 reaction 的 rt-flash */
  function flashBtn(btn, cls) {
    if (!btn) return;
    cls = cls || 'rt-flash';
    btn.classList.add(cls);
    setTimeout(function () { btn.classList.remove(cls); }, 650);
  }

  /** 收藏星标点击(modal-body 委托 .perf-fav 分支)。已收藏再点 = DELETE 取消;否则 POST 收藏。
   *  登录确认后先乐观翻星(_fav/按钮立即到目标态),再异步同步;失败/401/429/网络 → 回滚点击前态 + 提示。
   *  未登录 → flash + 行内「登录后可收藏 · 去登录」且绝不翻星;成功以服务端 favorited 校正(_favReady=true)。 */
  function handleFavClick(btn) {
    if (_favBusy) return;
    var perfId = btn.getAttribute('data-perf-id');
    if (!perfId) return;
    var wasOn = btn.classList.contains('on');
    var host = btn.closest('.perf');
    var noteHost = host ? host.querySelector('.perf-reactions') : null;
    var note = function (html, extra) { if (noteHost) reactNote(noteHost, html, extra); };
    /** 把星态置为 fav:_fav(会话真源)+ 星标 .on/aria-pressed。乐观翻转 / 服务端校正 / 失败回滚共用。
     *  按 data-perf-id 找现开弹窗里的钮 —— 请求期间若重开弹窗,校正/回滚仍作用到新钮;找不到(弹窗已关)则只改 _fav,下次重开渲染即对。 */
    function setFav(fav) {
      if (fav) _fav.add(perfId); else _fav.delete(perfId);
      var cur = document.querySelector('#modal-body .perf-fav[data-perf-id="' + perfId + '"]') || btn;
      cur.classList.toggle('on', fav);
      cur.setAttribute('aria-pressed', fav ? 'true' : 'false');
    }
    window.Auth.me().then(function (u) {
      if (!u) { flashBtn(btn, 'fav-flash'); note('登录后可收藏 · <a href="/profile">去登录</a>'); return; }
      _favBusy = true;
      btn.disabled = true;
      setFav(!wasOn); // 乐观翻转:登录已确认 → 先本地翻到目标态,不等网络
      window.Auth.request(wasOn ? 'DELETE' : 'POST', '/api/favorites', { performance_id: perfId })
        .then(function (res) {
          if (res.ok && res.data) {
            var fav = !!res.data.favorited;
            _favReady = true; // 本会话已 toggle → _fav 权威,避免旧数据 favorited 兜底盖过取消操作
            setFav(fav); // 以服务端为准校正(与乐观不一致时服务端优先)
          }
          else if (res.status === 401) { setFav(wasOn); flashBtn(btn, 'fav-flash'); note('登录后可收藏 · <a href="/profile">去登录</a>'); } // 会话失效 → 回滚
          else if (res.status === 429) { setFav(wasOn); note('操作太频繁,稍后再试', 'err'); }
          else { setFav(wasOn); note('操作失败,请重试', 'err'); }
        })
        .catch(function () { setFav(wasOn); note('网络异常,请重试', 'err'); }) // 网络异常 → 回滚点击前态
        .then(function () { _favBusy = false; btn.disabled = false; });
    });
  }

  /* ---------- 问题反馈与纠错弹窗 (v14) ---------- */
  var _issueModalEl = null;
  var _currentIssuePerf = null;

  function getPlatformText(url) {
    var prov = clientProvider(url);
    if (prov === 'bilibili') return 'B站';
    if (prov === 'youtube') return 'YouTube';
    return '网页链接';
  }

  function ensureIssueModal() {
    if (_issueModalEl) return _issueModalEl;
    var el = document.createElement('div');
    el.id = 'perf-issue-modal';
    el.className = 'perf-issue-modal';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'perf-issue-title');
    el.hidden = true;

    el.innerHTML =
      '<div class="perf-issue-backdrop" id="perf-issue-backdrop"></div>' +
      '<div class="perf-issue-card">' +
        '<header class="perf-issue-head">' +
          '<div class="perf-issue-head__title-group">' +
            '<h3 id="perf-issue-title" class="perf-issue-title">报错与反馈</h3>' +
            '<p class="perf-issue-perf-desc" id="perf-issue-perf-desc"></p>' +
          '</div>' +
          '<button type="button" class="perf-issue-close" id="perf-issue-close" aria-label="关闭">' +
            (window.Icons ? Icons.get('close') : '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M18 6L6 18M6 6l12 12"/></svg>') +
          '</button>' +
        '</header>' +
        '<div class="perf-issue-body">' +
          '<div class="perf-issue-branch">' +
            '<div class="perf-issue-branch__header">' +
              '<span class="perf-issue-branch__icon"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></span>' +
              '<div class="perf-issue-branch__meta">' +
                '<h4 class="perf-issue-branch__title">信息有误 / 信息不全</h4>' +
                '<p class="perf-issue-branch__hint">曲目遗漏、年份或城市有误？可直接前往修改补充。</p>' +
              '</div>' +
              '<a class="btn btn--sm btn--ghost perf-issue-branch__action" id="perf-issue-draft-btn" href="#">去修改 / 补充 ↗</a>' +
            '</div>' +
          '</div>' +
          '<div class="perf-issue-divider"><span>或反馈给管理员</span></div>' +
          '<form id="perf-issue-form" class="perf-issue-form">' +
            '<div class="perf-issue-radios">' +
              '<label class="perf-issue-radio-label">' +
                '<input type="radio" name="perf-issue-type" value="broken_link" checked>' +
                '<span>视频 / 链接无法跳转或失效</span>' +
              '</label>' +
              '<label class="perf-issue-radio-label">' +
                '<input type="radio" name="perf-issue-type" value="other">' +
                '<span>其他问题 / 评论反馈</span>' +
              '</label>' +
            '</div>' +
            '<div class="perf-issue-link-box" id="perf-issue-link-box">' +
              '<p class="perf-issue-subhint">请选择失效的链接：</p>' +
              '<div class="perf-issue-link-list" id="perf-issue-link-list"></div>' +
            '</div>' +
            '<div class="perf-issue-comment-box">' +
              '<label for="perf-issue-comment" class="perf-issue-subhint" id="perf-issue-comment-label">补充说明（选填）：</label>' +
              '<textarea id="perf-issue-comment" class="input perf-issue-textarea" rows="3" maxlength="500" placeholder="可说明哪个分 P 或视频无法播放..."></textarea>' +
            '</div>' +
            '<div class="perf-issue-foot">' +
              '<p class="perf-issue-err" id="perf-issue-err" hidden></p>' +
              '<button type="submit" class="btn btn--sm" id="perf-issue-submit-btn">提交反馈</button>' +
            '</div>' +
          '</form>' +
        '</div>' +
      '</div>';

    document.body.appendChild(el);

    var closeBtn = el.querySelector('#perf-issue-close');
    var backdrop = el.querySelector('#perf-issue-backdrop');
    var form = el.querySelector('#perf-issue-form');
    var radioBtns = el.querySelectorAll('input[name="perf-issue-type"]');
    var linkBox = el.querySelector('#perf-issue-link-box');
    var commentLabel = el.querySelector('#perf-issue-comment-label');
    var commentInput = el.querySelector('#perf-issue-comment');
    var errEl = el.querySelector('#perf-issue-err');
    var submitBtn = el.querySelector('#perf-issue-submit-btn');

    function closeIssueModal() {
      el.classList.remove('is-open');
      setTimeout(function () {
        el.hidden = true;
        _currentIssuePerf = null;
      }, 150);
    }

    el._closeIssueModal = closeIssueModal;

    closeBtn.addEventListener('click', closeIssueModal);
    backdrop.addEventListener('click', closeIssueModal);

    /** 管理员在歌手页弹窗内若尚未解锁审核密码,弹出密码输入框原地解锁 */
    function promptAdminUnlock() {
      if (!window.AppDialog || !window.AppDialog.prompt) return Promise.resolve(false);
      return window.AppDialog.prompt({
        message: '请输入管理员审核密码以解锁删除权限：',
        placeholder: '审核密码',
        inputType: 'password',
        confirmText: '解锁并继续'
      }).then(function (pw) {
        if (pw === null) return false;
        if (!pw) {
          AppDialog.toast('请输入审核密码', { type: 'warning' });
          return false;
        }
        return window.Auth.request('POST', '/api/auth/admin-auth', { password: pw }).then(function (r) {
          if (r.ok) {
            if (window.Auth.me) window.Auth.me({ force: true });
            return true;
          }
          AppDialog.toast((r.data && r.data.error) || '密码错误', { type: 'error' });
          return false;
        }).catch(function () {
          AppDialog.toast('网络错误，请重试', { type: 'error' });
          return false;
        });
      });
    }

    /** 管理员一键删除某演出的单条视频链接(仅剩 1 条时软删整场演出进回收站) */
    var linkListBox = el.querySelector('#perf-issue-link-list');
    if (linkListBox) {
      linkListBox.addEventListener('click', function (ev) {
        var delBtn = ev.target && ev.target.closest ? ev.target.closest('.perf-issue-link-del') : null;
        if (!delBtn || delBtn.disabled || !_currentIssuePerf) return;
        ev.preventDefault();
        ev.stopPropagation();

        var perf = _currentIssuePerf;
        var linkId = Number(delBtn.getAttribute('data-del-link-id'));
        var realLinks = (perf.links || []).filter(function (l) { return !l.placeholder; });
        var targetLink = null;
        for (var i = 0; i < realLinks.length; i++) {
          if (Number(realLinks[i].id) === linkId) { targetLink = realLinks[i]; break; }
        }
        if (!targetLink) return;

        var plat = getPlatformText(targetLink.url);
        var linkName = '[' + plat + '] ' + (targetLink.label || '视频链接');
        var isLastLink = realLinks.length <= 1;
        var hasTracks = !!(targetLink.is_full && perf.tracks && perf.tracks.length);

        var confirmMsg;
        var confirmText;
        if (isLastLink) {
          confirmMsg = '「' + linkName + '」是本场演出的最后一条视频，删除后将把整场演出「' + perf.title + '」下架移入回收站（7 天内可在审核台回收站恢复）。确定删除吗？';
          confirmText = '删除整场并进回收站';
        } else if (hasTracks) {
          confirmMsg = '确定删除视频「' + linkName + '」吗？\n\n该视频绑定了本场 ' + perf.tracks.length + ' 首逐曲时间轴，删除后将同时清空对应时间轴（单条链接删除不进回收站，原链接会留存在审计日志）。';
          confirmText = '确认删除视频';
        } else {
          confirmMsg = '确定删除视频「' + linkName + '」吗？\n\n删除后将立即从本场演出移除（单条链接删除不进回收站，原链接会留存在审计日志）。';
          confirmText = '确认删除视频';
        }

        if (!window.AppDialog || !window.AppDialog.confirm) return;
        window.AppDialog.confirm({
          message: confirmMsg,
          confirmText: confirmText,
          danger: true
        }).then(function (ok) {
          if (!ok) return;

          var doDeleteReq = function (retried) {
            delBtn.disabled = true;
            return window.Auth.request('DELETE', '/api/review/' + encodeURIComponent(perf.id) + '/links/' + encodeURIComponent(linkId))
              .then(function (res) {
                if (res.status === 403 && !retried) {
                  delBtn.disabled = false;
                  return promptAdminUnlock().then(function (unlocked) {
                    if (unlocked) return doDeleteReq(true);
                  });
                }
                if (!res.ok) {
                  delBtn.disabled = false;
                  AppDialog.toast((res.data && res.data.error) || '删除失败，请重试', { type: 'error' });
                  return;
                }
                var data = res.data || {};
                if (data.mode === 'perf_trashed') {
                  closeIssueModal();
                  removePerfFromCityModal(perf.id);
                  try {
                    window.dispatchEvent(new CustomEvent('dt:perf-deleted', { detail: { perfId: perf.id } }));
                  } catch (e) {}
                  AppDialog.toast('已将整场演出移入回收站（7 天内可在审核台恢复）', { type: 'info' });
                } else {
                  perf.links = (perf.links || []).filter(function (l) { return Number(l.id) !== linkId; });
                  if (data.cleared_tracks) perf.tracks = [];
                  refreshPerfCardInCityModal(perf);
                  renderIssueLinkList(el, perf);
                  try {
                    window.dispatchEvent(new CustomEvent('dt:perf-link-deleted', {
                      detail: { perfId: perf.id, linkId: linkId, clearedTracks: !!data.cleared_tracks }
                    }));
                  } catch (e) {}
                  AppDialog.toast('已删除该视频链接', { type: 'info' });
                }
              }).catch(function () {
                delBtn.disabled = false;
                AppDialog.toast('网络异常，请重试', { type: 'error' });
              });
          };

          var curU = (window.Auth.currentUser && window.Auth.currentUser()) || (window.Auth.cachedUser && window.Auth.cachedUser());
          if (curU && !curU.admin_auth) {
            promptAdminUnlock().then(function (unlocked) {
              if (unlocked) doDeleteReq(true);
            });
          } else {
            doDeleteReq(false);
          }
        });
      });
    }

    for (var ri = 0; ri < radioBtns.length; ri++) {
      radioBtns[ri].addEventListener('change', function () {
        var isBroken = this.value === 'broken_link';
        linkBox.hidden = !isBroken;
        commentLabel.textContent = isBroken ? '补充说明（选填）：' : '反馈内容（必填）：';
        commentInput.placeholder = isBroken ? '可说明哪个分 P 或视频无法播放...' : '请描述你遇到的问题或建议...';
      });
    }

    form.addEventListener('submit', function (evt) {
      evt.preventDefault();
      if (!_currentIssuePerf) return;

      var checkedRadio = el.querySelector('input[name="perf-issue-type"]:checked');
      var issueType = checkedRadio ? checkedRadio.value : 'broken_link';
      var comment = commentInput.value.trim();

      var linkId = null;
      if (issueType === 'broken_link') {
        var checkedLink = el.querySelector('input[name="perf-issue-link"]:checked');
        if (checkedLink && checkedLink.value) {
          linkId = Number(checkedLink.value);
        }
      } else {
        if (!comment) {
          if (window.AppDialog && AppDialog.toast) AppDialog.toast('请输入反馈内容', { type: 'warning' });
          commentInput.focus();
          return;
        }
      }

      if (errEl) errEl.hidden = true;
      submitBtn.disabled = true;
      submitBtn.textContent = '提交中...';

      window.Auth.request('POST', '/api/issues', {
        performance_id: _currentIssuePerf.id,
        issue_type: issueType,
        link_id: linkId,
        comment: comment
      }).then(function (res) {
        submitBtn.disabled = false;
        submitBtn.textContent = '提交反馈';
        if (res.ok) {
          closeIssueModal();
          if (window.AppDialog && window.AppDialog.toast) {
            window.AppDialog.toast('反馈已提交，感谢你的协助！', { type: 'success' });
          }
        } else if (window.AppDialog && AppDialog.toast) {
          AppDialog.toast((res.data && res.data.error) || '提交失败，请重试', { type: 'error' });
        }
      }).catch(function () {
        submitBtn.disabled = false;
        submitBtn.textContent = '提交反馈';
        if (window.AppDialog && AppDialog.toast) AppDialog.toast('网络异常，请重试', { type: 'error' });
      });
    });

    document.addEventListener('keydown', function (e) {
      if (el.hidden) return;
      var appDlg = document.getElementById('app-dialog');
      if (appDlg && !appDlg.hidden) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeIssueModal();
      }
    });

    _issueModalEl = el;
    return el;
  }

  /** 渲染报错弹窗内的链接单选列表(管理员同帧附带无框删除图标钮) */
  function renderIssueLinkList(el, perf) {
    var linkListEl = el.querySelector('#perf-issue-link-list');
    if (!linkListEl) return;
    var user = (window.Auth && window.Auth.currentUser && window.Auth.currentUser()) || (window.Auth && window.Auth.cachedUser && window.Auth.cachedUser());
    var isAdmin = !!(user && user.role === 'admin');
    var links = (perf.links || []).filter(function (l) { return !l.placeholder; });
    if (!links.length) {
      linkListEl.innerHTML = '<span class="perf-issue-subhint">（本场演出暂无外部链接）</span>';
      return;
    }
    var delIcon = window.Icons
      ? Icons.get('delete')
      : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';
    var isOnlyOne = links.length === 1;
    var linkItemsHtml = links.map(function (l, idx) {
      var plat = getPlatformText(l.url);
      var label = l.label || '视频链接';
      var delBtnHtml = (isAdmin && l.id != null)
        ? '<button type="button" class="ghost-icon-btn ghost-icon-btn--danger perf-issue-link-del" data-del-link-id="' + esc(String(l.id)) + '" title="' + (isOnlyOne ? '删除最后一条视频（将把整场演出移入回收站）' : '删除此视频链接') + '" aria-label="删除此视频链接">' + delIcon + '</button>'
        : '';
      return '<div class="perf-issue-link-row">' +
        '<label class="perf-issue-link-item">' +
          '<input type="radio" name="perf-issue-link" value="' + (l.id != null ? l.id : '') + '"' + (idx === 0 ? ' checked' : '') + '>' +
          '<span title="[' + esc(plat) + '] ' + esc(label) + '">[' + esc(plat) + '] ' + esc(label) + '</span>' +
        '</label>' +
        delBtnHtml +
      '</div>';
    }).join('');
    linkItemsHtml += '<label class="perf-issue-link-item">' +
      '<input type="radio" name="perf-issue-link" value="">' +
      '<span>其他 / 无法确定具体链接</span>' +
    '</label>';
    linkListEl.innerHTML = linkItemsHtml;
  }

  /** 删除单条视频后原地替换城市弹窗中的该演出卡片,保持滚动位置 */
  function refreshPerfCardInCityModal(perf) {
    var body = document.getElementById('modal-body');
    if (!body) return;
    var savedScroll = body.scrollTop;
    for (var i = 0; i < rendered.length; i++) {
      if (rendered[i].item.id === perf.id) {
        var tmp = document.createElement('div');
        tmp.innerHTML = buildPerf(perf);
        var freshEl = tmp.firstElementChild;
        if (freshEl && rendered[i].el && rendered[i].el.parentNode) {
          rendered[i].el.replaceWith(freshEl);
          rendered[i].el = freshEl;
          paintReactionBars();
          paintCommentToggles();
          lazyFillCovers(freshEl);
        }
        break;
      }
    }
    body.scrollTop = savedScroll;
  }

  /** 整场演出被软删进回收站后,从当前城市弹窗移除该卡并更新计数 */
  function removePerfFromCityModal(perfId) {
    for (var i = rendered.length - 1; i >= 0; i--) {
      if (rendered[i].item.id === perfId) {
        if (rendered[i].el && rendered[i].el.parentNode) rendered[i].el.remove();
        rendered.splice(i, 1);
      }
    }
    if (_currentCityData && Array.isArray(_currentCityData.items)) {
      _currentCityData.items = _currentCityData.items.filter(function (it) { return it.id !== perfId; });
      _currentCityData.count = _currentCityData.items.length;
      var metaEl = document.getElementById('modal-meta');
      if (metaEl) {
        metaEl.textContent = _currentCityData.isUnknownCity
          ? (_currentCityData.count + ' 场演出 · 知道拍摄城市？可点卡片左下角「?」补充修改')
          : (_currentCityData.count + ' 场演出');
      }
    }
    renderSortControl(rendered.length);
    if (!rendered.length) close();
  }

  function openIssueModal(perf) {
    var user = (window.Auth && window.Auth.currentUser && window.Auth.currentUser()) || (window.Auth && window.Auth.cachedUser && window.Auth.cachedUser());
    if (!user) {
      if (window.AppDialog && window.AppDialog.confirm) {
        window.AppDialog.confirm({
          title: '请先登录',
          message: '提交失效链接或修改建议需登录账号，是否前往登录？',
          confirmText: '去登录',
          cancelText: '暂不'
        }).then(function (ok) {
          if (ok) location.href = '/profile';
        });
      } else {
        location.href = '/profile';
      }
      return;
    }

    _currentIssuePerf = perf;
    var el = ensureIssueModal();

    // 头部演出摘要
    var descEl = el.querySelector('#perf-issue-perf-desc');
    var metaBits = [perf.title];
    if (perf.date || perf.year) metaBits.push(perf.date || perf.year);
    if (perf.city) metaBits.push(perf.city);
    descEl.textContent = metaBits.join(' · ');

    // 建议修改链接
    var draftBtn = el.querySelector('#perf-issue-draft-btn');
    var draftHref = '/submit?draft=' + encodeURIComponent(perf.id);
    if (perf.singer) draftHref += '&singer=' + encodeURIComponent(perf.singer);
    draftBtn.href = draftHref;

    // 复位表单
    var radios = el.querySelectorAll('input[name="perf-issue-type"]');
    radios[0].checked = true;
    el.querySelector('#perf-issue-link-box').hidden = false;
    el.querySelector('#perf-issue-comment-label').textContent = '补充说明（选填）：';
    var commentInput = el.querySelector('#perf-issue-comment');
    commentInput.value = '';
    commentInput.placeholder = '可说明哪个分 P 或视频无法播放...';
    var errEl = el.querySelector('#perf-issue-err');
    errEl.hidden = true;
    errEl.textContent = '';
    var submitBtn = el.querySelector('#perf-issue-submit-btn');
    submitBtn.disabled = false;
    submitBtn.textContent = '提交反馈';

    // 链接列表(管理员同帧带删除图标钮)
    renderIssueLinkList(el, perf);

    el.hidden = false;
    void el.offsetWidth;
    el.classList.add('is-open');
  }

  /** 弹窗点击委托(modal-body 上绑一次):reaction 按钮 .rt-btn / 收藏星标 .perf-fav / 报错反馈 .perf-help-btn。
   *  reaction:已选再点 = DELETE 取消;否则 POST 添加;按服务端返回重绘(不做乐观更新) */
  function handleBodyClick(e) {
    if (!e.target || !e.target.closest) return;
    var helpBtn = e.target.closest('.perf-help-btn');
    if (helpBtn) {
      e.preventDefault();
      var perfId = helpBtn.getAttribute('data-perf-id');
      var targetItem = null;
      for (var ri = 0; ri < rendered.length; ri++) {
        if (rendered[ri].item.id === perfId) { targetItem = rendered[ri].item; break; }
      }
      if (targetItem) openIssueModal(targetItem);
      return;
    }
    var shareBtn = e.target.closest('.perf-share');
    if (shareBtn) {
      e.preventDefault();
      var perfId = shareBtn.getAttribute('data-perf-id');
      var targetItem = null;
      for (var ri = 0; ri < rendered.length; ri++) {
        if (rendered[ri].item.id === perfId) { targetItem = rendered[ri].item; break; }
      }
      if (targetItem) {
        var url = window.ShareUtils ? window.ShareUtils.buildPerformanceShareUrl(targetItem) : '';
        if (window.ShareUtils) {
          window.ShareUtils.copyWithFeedback(shareBtn, url, '演出链接已复制');
        }
        if (window.history && window.history.replaceState) {
          var u = new URL(location.href);
          u.searchParams.set('perf', perfId);
          history.replaceState(null, '', u.pathname + u.search);
        }
      }
      return;
    }
    var favBtn = e.target.closest('.perf-fav');
    if (favBtn) { if (window.Auth) { e.preventDefault(); handleFavClick(favBtn); } return; }
    var cmToggle = e.target.closest('.perf-comments-toggle');
    if (cmToggle) { e.preventDefault(); toggleComments(cmToggle); return; }
    var cmSubmit = e.target.closest('.perf-comment-submit');
    if (cmSubmit) { e.preventDefault(); submitComment(cmSubmit); return; }
    var cmMore = e.target.closest('.perf-comment-more');
    if (cmMore) { e.preventDefault(); loadComments(cmMore.closest('.perf-comments-wrap'), false); return; }
    var cmMoreBtn = e.target.closest('.perf-comment-more-btn');
    if (cmMoreBtn) { e.preventDefault(); toggleCommentMenu(cmMoreBtn); return; }
    var cmMenuAct = e.target.closest('.perf-comment-menu__item');
    if (cmMenuAct) { e.preventDefault(); handleCommentMenuAction(cmMenuAct); return; }
    closeAllCommentMenus(null);
    var cmReply = e.target.closest('.perf-comment-reply-btn');
    if (cmReply) { e.preventDefault(); openReplyBox(cmReply); return; }
    var cmReplyCancel = e.target.closest('.perf-comment-reply-cancel');
    if (cmReplyCancel) { e.preventDefault(); cancelReplyBox(cmReplyCancel); return; }
    var cmReplySubmit = e.target.closest('.perf-comment-reply-submit');
    if (cmReplySubmit) { e.preventDefault(); submitReply(cmReplySubmit); return; }
    var btn = e.target.closest('.rt-btn');
    if (!btn || !window.Auth) return;
    e.preventDefault();
    var bar = btn.closest('.perf-reactions');
    if (!bar) return;
    var perfId = bar.getAttribute('data-perf-id');
    var type = btn.getAttribute('data-type');
    if (!perfId || !type) return;

    // 检查登录态:未登录则立即提示登录,不进行假乐观更新
    var cached = (window.Auth.currentUser && window.Auth.currentUser()) || (window.Auth.cachedUser && window.Auth.cachedUser());
    if (!cached) {
      flashBtn(btn);
      reactNote(bar, '登录后可反应 · <a href="/profile">去登录</a>');
      return;
    }

    var wasOn = btn.classList.contains('on');
    var nextOn = !wasOn;
    var numEl = btn.querySelector('.rt-n');
    var prevCount = parseInt(numEl ? numEl.textContent : '0', 10) || 0;
    var nextCount = nextOn ? (prevCount + 1) : Math.max(0, prevCount - 1);

    // 乐观立即变动:前端先直接变，增加弹跳微动效，不等网络返回
    btn.classList.toggle('on', nextOn);
    if (numEl) numEl.textContent = nextCount;
    btn.classList.remove('rt-pop');
    void btn.offsetWidth; // 触发 reflow 重启动画
    btn.classList.add('rt-pop');

    // 同步更新本地会话缓存 _rxCache
    if (_rxCache[perfId]) {
      _rxCache[perfId].counts = _rxCache[perfId].counts || {};
      _rxCache[perfId].counts[type] = nextCount;
      var mineList = _rxCache[perfId].mine || [];
      if (nextOn) {
        if (mineList.indexOf(type) === -1) mineList.push(type);
      } else {
        mineList = mineList.filter(function (t) { return t !== type; });
      }
      _rxCache[perfId].mine = mineList;
    }

    // 后端异步同步处理
    window.Auth.request(wasOn ? 'DELETE' : 'POST', '/api/reactions', { performance_id: perfId, type: type })
      .then(function (res) {
        if (res.ok && res.data && res.data.reactions) {
          _rxCache[perfId] = {
            counts: res.data.reactions.counts || {},
            mine: res.data.reactions.mine || [],
            _mineLoaded: true,
          };
          renderReactions(bar, _rxCache[perfId]);
          // 同步失效当前歌手本地缓存时间戳,保证刷新页面能拉到最新 reaction 计数
          try {
            var m = location.pathname.match(/^\/singer\/([^/?#]+)/);
            var suffix = m ? decodeURIComponent(m[1]) : '__all__';
            sessionStorage.removeItem('perf_cache_ts_v1_' + suffix);
          } catch (e) {}
        } else if (res.status === 401) {
          // 会话失效:回滚
          btn.classList.toggle('on', wasOn);
          if (numEl) numEl.textContent = prevCount;
          flashBtn(btn);
          reactNote(bar, '登录后可反应 · <a href="/profile">去登录</a>');
        } else if (res.status === 429) {
          btn.classList.toggle('on', wasOn);
          if (numEl) numEl.textContent = prevCount;
          reactNote(bar, '操作太频繁,稍后再试', 'err');
        } else {
          btn.classList.toggle('on', wasOn);
          if (numEl) numEl.textContent = prevCount;
          reactNote(bar, '操作失败,请重试', 'err');
        }
      })
      .catch(function () {
        // 网络异常:回滚
        btn.classList.toggle('on', wasOn);
        if (numEl) numEl.textContent = prevCount;
        reactNote(bar, '网络异常,请重试', 'err');
      });
  }

  // ---- 演出排序(2026-09-12) ----
  // 默认最新在前;该城市 ≥2 场时弹窗头部出现方向切换控件。
  // 每次 open() 复位成默认 —— 不做跨弹窗持久化,行为可预测,且控件就在手边。
  var sortDir = 1;      // 1 = 最新在前(默认);-1 = 最早在前
  var rendered = [];    // [{ item, el }] 当次渲染的 item↔节点对照,切换排序时只挪这些节点
  var _currentCityData = null;
  var SCROLL_INSET = 16; // 深链定位时目标卡距 #modal-body 顶部的留白(px)

  /** 排序键 —— **必须与卡片显示的时间同源**。卡片显示的是 `p.date`,date 不可用时才回退 `p.year`
   *  (见 buildPerf 的 `<time class="perf-date">`),所以排序也照这条规则取值:
   *    'YYYY-MM-DD' → 20250523;只有年份 '2009' → 20090000;缺失/畸形 → 退回 year;仍无 → -1 沉底。
   *
   *  **不能拿 p.year 当主键**(2026-09-12 初版就是这么错的,用户报「2001-01-07 排在 2001-05-27
   *  前面」):库里存在 year 与 date 不一致的记录 —— 北京「中华情」year=2004 但 date=2001-01-07,
   *  高雄跨年 year=2013 但 date=2012-12-31。按 year 排会把北京那条插进 2007 与 2001 之间,
   *  而卡片上印着 2001-01-07 —— 顺序与内容自相矛盾。列表按什么显示,就得按什么排。
   *
   *  也不能直接 localeCompare 原始串:空值字符串化成 ''/'null',其中 'null' 在字典序上排在
   *  '2015…' 之后 —— 倒序时会冒充"最新"窜到最前。空值必须沉底,不能靠字典序碰运气。 */
  function dateRank(p) {
    if (window.Auth && window.Auth.dateRank) return window.Auth.dateRank(p, -1);
    var fy = p ? Number(p.year) : NaN;
    return (isFinite(fy) && fy >= 1000) ? fy * 10000 : -1;
  }

  /** 单一键排序 —— 键本身已含年份,不再单独比 `p.year`(那正是上面说的出问题的地方)。
   *  dir=1 新在前(默认)/ -1 旧在前,纯反向不设特例。 */
  function comparePerf(a, b, dir) {
    return dir * (dateRank(b) - dateRank(a));
  }
  function sortPerfs(list, dir) {
    return list.slice().sort(function (a, b) { return comparePerf(a, b, dir); });
  }

  /** 头部排序控件:两个**静态标签**的按钮 + aria-pressed。
   *  不用"单钮换标签":那样 pressed 没有稳定语义(标签本身在变),而且两个选项同时可见,
   *  当前处于哪种排序一眼可读。选中态沿用本站既有的"实底强调色"(.yearbar__reset / .mine-tab)。 */
  function renderSortControl(count) {
    var host = document.getElementById('modal-sort');
    if (!host) return;
    if (count < 2) { host.hidden = true; host.innerHTML = ''; return; }
    host.innerHTML = [{ d: 1, t: '最新在前' }, { d: -1, t: '最早在前' }].map(function (o) {
      return '<button type="button" class="sort-btn" data-dir="' + o.d + '" aria-pressed="' +
        (o.d === sortDir ? 'true' : 'false') + '">' + o.t + '</button>';
    }).join('');
    host.hidden = false;
    Array.prototype.forEach.call(host.querySelectorAll('.sort-btn'), function (b) {
      b.addEventListener('click', function () { applySort(+b.getAttribute('data-dir')); });
    });
  }
  function syncSortButtons() {
    var host = document.getElementById('modal-sort');
    if (!host) return;
    Array.prototype.forEach.call(host.querySelectorAll('.sort-btn'), function (b) {
      b.setAttribute('aria-pressed', (+b.getAttribute('data-dir') === sortDir) ? 'true' : 'false');
    });
  }

  /** 切换排序:把**已有节点**按新顺序重新 append,不重建 DOM。
   *  重建会丢掉 reaction 计数、已懒填的封面与异步回填状态,还让整列闪一下;
   *  且直接落到最终态、不等过渡结束,连点不会错乱。 */
  function applySort(dir) {
    if (dir === sortDir) return;
    sortDir = dir;
    var body = document.getElementById('modal-body');
    if (!body || rendered.length < 2) return;
    var order = rendered.map(function (r) { return r.item; }); // 原始次序,兼作"item → 原下标"的索引表
    sortPerfs(order, dir).forEach(function (it) {
      var i = order.indexOf(it);          // 同一批对象引用,indexOf 可靠
      if (i !== -1) body.appendChild(rendered[i].el);
    });
    syncSortButtons();
  }

  /** 深链定位:把目标卡瞬时滚到 #modal-body 可视区顶部附近,并给它一次短暂描边反馈。
   *  **只写 #modal-body 的 scrollTop**(不用 scrollIntoView):本站 .modal-open 没有任何 CSS 规则,
   *  页面背后没被锁,scrollIntoView 会连带把背后的歌手页滚走,关掉弹窗后用户落在错位的页面。
   *  getBoundingClientRect 差值方案副作用为零。返回写入后的 scrollTop,供懒填复校时比对(防打扰闸)。 */
  function placeTarget(body, el, flash) {
    var top = el.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - SCROLL_INSET;
    body.scrollTop = Math.max(0, top);   // 瞬时,不是平滑滚动(深链语义是「把我放到这里」)
    // flash 只在**首次**定位时为真:懒填后的复校只校正位置,不再重新加类。
    // 否则懒填慢于 1400ms(首次高亮已退场)时会在 2 秒后**再闪一次**——那读起来像页面在反复宣告同一件事,
    // 与 R5「淡出后回到常态」不符(2026-09-13 实测复校确实会闪第二段,故加此闸)。
    if (flash) {
      el.classList.add('is-target');
      // 高亮自行退场:计时器摘类。reduced-motion 下描边仍可见、只是不做淡出动画,同样由这里摘除。
      setTimeout(function () { el.classList.remove('is-target'); }, 1400);
    }
    return body.scrollTop;
  }

  function open(cityData, perfId) {
    var overlay = document.getElementById('modal');
    if (!overlay) return;
    _currentCityData = cityData;

    document.getElementById('modal-city').textContent = cityData.city || '地点待考';
    document.getElementById('modal-meta').textContent = cityData.isUnknownCity
      ? (cityData.count + ' 场演出 · 知道拍摄城市？可点卡片左下角「?」补充修改')
      : (cityData.count + ' 场演出');

    sortDir = 1; // 每次打开复位默认
    var body = document.getElementById('modal-body');
    var items = sortPerfs(cityData.items, sortDir);
    body.innerHTML = items.map(buildPerf).join('');
    // 记录 item↔节点对照,供排序切换原地重排
    rendered = items.map(function (it, i) { return { item: it, el: body.children[i] }; });
    renderSortControl(items.length);
    // 反应条同步渲染(直接读 seedReactionCounts 灌入的计数)→ 与弹窗其它 UI 同帧出现;
    // 若个别演出缺计数走兜底 ensureCounts;登录用户仅对该城市演出发 1 次 mine_only=1 补个人高亮
    var cityPerfIds = items.map(function (i) { return i.id; }).filter(Boolean);
    paintReactionBars();
    ensureCounts(cityPerfIds);
    ensureMineReactions(cityPerfIds);
    paintCommentToggles();
    ensureCommentCounts(cityPerfIds);
    // 打开城市弹窗后,后台预取本城有评论的演出首屏列表(优先深链目标,至多 6 场),点开评论秒出
    var cmWarmIds = [];
    if (perfId && _cmCache[perfId] !== 0) cmWarmIds.push(perfId);
    for (var ci = 0; ci < items.length && cmWarmIds.length < 6; ci++) {
      var cid = items[ci] && items[ci].id;
      if (cid && cid !== perfId && (_cmCache[cid] == null || _cmCache[cid] > 0)) cmWarmIds.push(cid);
    }
    cmWarmIds.forEach(prefetchCommentList);
    // v10 懒填:无 cover_url 的白名单文字链接渐进换装封面(≤5 条,失败记会话 no-fill)。
    // 拿到 Promise 以便深链定位在封面换装(卡片高度变化)后复校。
    var lazyDone = lazyFillCovers(body);

    overlay.classList.add('open');
    // 修复 3:重置滚动位置。body 是复用同一个 #modal-body 容器,关闭时只是给 overlay 去 .open
    // (display:none),滚动位置会被保留 → 长 setlist 弹窗(默认展开后成为常态)重开会停在半空。
    // 必须在加 .open(display:block)之后置 0:display:none 时元素无滚动盒,赋值会被丢弃。
    body.scrollTop = 0;
    document.body.classList.add('modal-open');

    // 深链定位(可选第二参 perfId,仅收藏卡深链走这条;地图点击不传 = 行为逐字不变)。
    // 用 rendered 对照表查目标节点,**不拼 querySelector**:[data-perf-id] 在 .perf/.perf-fav/
    // .perf-reactions 三个层级都存在,拼选择器易命中错的那个,还要处理引号转义。
    // 只在 open 时定位一次;切排序不跟随(D4:跟随会让高亮在用户操作后乱跳)。
    if (perfId) {
      if (window.history && window.history.replaceState) {
        var u = new URL(location.href);
        u.searchParams.set('perf', perfId);
        history.replaceState(null, '', u.pathname + u.search);
      }
      var hit = null;
      for (var hi = 0; hi < rendered.length; hi++) {
        if (rendered[hi].item.id === perfId) { hit = rendered[hi].el; break; }
      }
      if (hit) {
        var placedTop = placeTarget(body, hit, true);
        // 懒填换装封面会改卡片高度,使已滚到位的目标漂移 → 排空后复校一次(只校正位置,不重新高亮)。
        // 防打扰闸:仅当 body.scrollTop 仍是我们写入的值(用户没自己滚过)才复校。
        lazyDone.then(function () {
          if (body.scrollTop === placedTop) placeTarget(body, hit, false);
        });
      }
    }
    // 不把焦点自动放到关闭按钮:否则 X 会出现选中环(Esc 仍可关,遮罩点击也可关)
  }

  function close() {
    var overlay = document.getElementById('modal');
    if (overlay) overlay.classList.remove('open');
    document.body.classList.remove('modal-open');
    if (window.history && window.history.replaceState) {
      var u = new URL(location.href);
      if (u.searchParams.has('perf')) {
        u.searchParams.delete('perf');
        var qs = u.searchParams.toString();
        history.replaceState(null, '', qs ? u.pathname + '?' + qs : u.pathname);
      }
    }
    // 派发弹窗关闭全局事件，通知地图等组件恢复状态（如漫游自动续播）
    try {
      if (typeof window !== 'undefined' && window.dispatchEvent) {
        window.dispatchEvent(new CustomEvent('dt:modal-close'));
      }
    } catch (e) {}
  }

  document.addEventListener('DOMContentLoaded', function () {
    var overlay = document.getElementById('modal');
    if (!overlay) return;
    document.getElementById('modal-close').addEventListener('click', close);
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay || e.target.classList.contains('modal-backdrop')) close();
    });
    overlay.addEventListener('pointerdown', function (e) {
      if (!e.target || !e.target.closest || !e.target.closest('.perf-comment-more-wrap')) {
        closeAllCommentMenus(null);
      }
    });
    var bodyEl = document.getElementById('modal-body');
    if (bodyEl) bodyEl.addEventListener('click', handleBodyClick);
    if (bodyEl) bodyEl.addEventListener('pointerdown', function (e) {
      var t = e.target.closest('.perf-comments-toggle');
      if (t) {
        var w = t.closest('.perf-comments-wrap');
        if (w) prefetchCommentList(w.getAttribute('data-perf-id'));
      }
    });
    // v10 封面图加载失败(图床 404/防盗链/大陆不可达 YT)→ .perf-cover 加 .is-broken,灰占位仍可点(不裂红)。
    // img 的 error 事件不冒泡,但在捕获阶段可达祖先 → capture=true。
    if (bodyEl) bodyEl.addEventListener('error', function (e) {
      var t = e.target;
      if (t && t.tagName === 'IMG' && t.classList && t.classList.contains('perf-cover__img')) {
        var cover = t.closest('.perf-cover');
        if (cover) cover.classList.add('is-broken');
      }
    }, true);
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (_issueModalEl && !_issueModalEl.hidden) return;
      var appDlg = document.getElementById('app-dialog');
      if (appDlg && !appDlg.hidden) return;
      close();
    });
  });

  root.Modal = {
    open: open,
    close: close,
    seedReactionCounts: seedReactionCounts,
    prefetchReactions: prefetchReactions,
    prefetchCommentCounts: prefetchCommentCounts,
    prefetchFavorites: prefetchFavorites,
  };
})(typeof window !== 'undefined' ? window : globalThis);
