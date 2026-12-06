/* home.js —— 首页(S4c 结构重做)
 *
 * 数据:/api/singers(歌手 + 场次/城市计数)+ /api/performances(年份聚合,接口已存在,不改后端)。
 * 结构:档案头版(performance_count 最高的歌手 + 年份跨度条)+ 紧凑歌手目录行 + 「请求新增歌手」文字动作。
 *
 * 设计依据:design-proposal.md §2.1 提案 A —— 首页从「等权卡片网格」改为「档案头版 + 目录」。
 *  - 头版年份条复用 /js/yearbar.js 的 window.YearBar(与歌手页同一份组件,不复制第二套);
 *    首页年份条是**导航入口**:点击某年 → 跳转 /singer/{id}?year=YYYY。
 *    门槛:头版歌手演出 < MASTHEAD_YEARBAR_MIN(10)场不画条(首页概览面,见该常量注释)。
 *  - 次要歌手降级为目录行:姓名 · 英文名 · 场次 · 城市数(如「1 场 · 1 城」);
 *    0 场显示「暂无收录 · 可提交」并指向提交页。
 *  - 「请求新增歌手」不再是虚线占位卡,降级为目录末尾的文字动作。
 */

(function () {
  'use strict';

  var CACHE_FRESH_MS = 60 * 1000;
  var prefetchedSingers = {};
  function currentCachedUid() {
    var u = (window.Auth && typeof Auth.cachedUser === 'function') ? Auth.cachedUser() : null;
    return (u && u.id) ? String(u.id) : '';
  }
  function isSessionFresh(tsKey) {
    try {
      var ts = Number(sessionStorage.getItem(tsKey) || 0);
      return ts > 0 && (Date.now() - ts) < CACHE_FRESH_MS;
    } catch (e) {
      return false;
    }
  }
  /** 悬停/聚焦单歌手时按需预取并落 sessionStorage(含时间戳与 uid),跳转歌手页 0ms 秒开且不二次回源 */
  function prefetchSinger(id) {
    if (!id || prefetchedSingers[id]) return;
    prefetchedSingers[id] = true;
    var uid = currentCachedUid();
    var perfKey = 'perf_cache_v1_' + id;
    var perfTsKey = 'perf_cache_ts_v1_' + id;
    var perfUidKey = 'perf_cache_uid_v1_' + id;
    var tagsKey = 'tags_cache_v1_' + id;
    var tagsTsKey = 'tags_cache_ts_v1_' + id;

    var perfFresh = false;
    try {
      perfFresh = isSessionFresh(perfTsKey) &&
        (sessionStorage.getItem(perfUidKey) || '') === uid &&
        !!sessionStorage.getItem(perfKey);
    } catch (e) {}
    if (!perfFresh) {
      fetch('/api/performances?singer=' + encodeURIComponent(id))
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (data) {
          if (Array.isArray(data)) {
            try {
              sessionStorage.setItem(perfKey, JSON.stringify(data));
              sessionStorage.setItem(perfTsKey, String(Date.now()));
              sessionStorage.setItem(perfUidKey, uid);
            } catch (e) {}
          }
        })
        .catch(function () {});
    }

    var tagsFresh = false;
    try {
      tagsFresh = isSessionFresh(tagsTsKey) && !!sessionStorage.getItem(tagsKey);
    } catch (e) {}
    if (!tagsFresh) {
      fetch('/api/tags?singer=' + encodeURIComponent(id))
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (data) {
          if (data && Array.isArray(data.categories)) {
            try {
              sessionStorage.setItem(tagsKey, JSON.stringify(data));
              sessionStorage.setItem(tagsTsKey, String(Date.now()));
            } catch (e) {}
          }
        })
        .catch(function () {});
    }
  }

  // 本页有 reveal 主脚本:门控归这里管,由 /js/boot.js 读取(见该文件注释)
  window.__appBooted = true;

  // 大头照缓存版本:统一走 Auth.avatarSrc(站内头像路径自动追加版本号)
  var avatarSrc = Auth.avatarSrc;

  /** 首字占位(portrait 为空 / 加载失败):中文取首字,装饰性 → aria-hidden。 */
  function avatarFallback(className, name) {
    var fb = document.createElement('div');
    fb.className = className + ' ' + className + '--fallback';
    fb.setAttribute('aria-hidden', 'true');
    fb.textContent = (name || '?').slice(0, 1);
    return fb;
  }

  /** 歌手头像(头版大图 / 目录小图共用):有 portrait → img(带版本号);否则首字占位。
   *  加载失败(404 / 防盗链 / 跨域)→ 就地换成首字占位,不出现裂图。 */
  function buildAvatar(s, className, eager) {
    var name = s.name_zh || s.name_en || s.id || '?';
    if (!s.portrait) return avatarFallback(className, name);
    var img = document.createElement('img');
    img.className = className;
    img.src = avatarSrc(s.portrait);
    img.alt = name;
    img.loading = eager ? 'eager' : 'lazy';
    if (eager) img.fetchPriority = 'high';
    img.decoding = 'async';
    img.addEventListener('error', function () {
      if (img.parentNode) img.parentNode.replaceChild(avatarFallback(className, name), img);
    });
    return img;
  }

  document.addEventListener('DOMContentLoaded', function () {
    if (window.Auth) Auth.renderAuthLink(document.getElementById('auth-link'));

    var content = document.getElementById('home-content');
    if (!content) return;
    var masthead = document.getElementById('home-masthead');
    var directory = document.getElementById('home-directory');

    /* 数据就绪后:头版 + 目录 + footer 一起淡入(与既有一致的门控行为) */
    function reveal() {
      var loading = document.getElementById('home-loading');
      if (loading) loading.remove();
      content.classList.add('is-ready');
      var foot = document.getElementById('site-foot');
      if (foot) foot.classList.add('is-ready');
      window.__appReady = true;
    }

    /** 场次降序;数组稳定排序保留接口 sort_order 次序作为同场次内的稳定序。
     *  (按 sort_order 排序是「编辑挑的顺序」,首页改用真实权重排序,0 场自然沉底) */
    function byCountDesc(list) {
      return list.slice().sort(function (a, b) {
        return (b.performance_count || 0) - (a.performance_count || 0);
      });
    }

    function countByYear(perfs) {
      var counts = {};
      perfs.forEach(function (p) {
        var y = Number(p.year);
        if (y) counts[y] = (counts[y] || 0) + 1;
      });
      return counts;
    }

    /** 年份标签目录(只用于**定轴范围**,与歌手页同源)。
     *  歌手页的轴 = 演出年份 ∪ 「年份」类别下的全部标签(含 0 场但有标签的年份,如 2026);
     *  首页若只按演出年份取轴,同一歌手的刻度会比歌手页少一年 —— 从首页点年份跳过去后,
     *  落地页刻度会「变长一年」。故首页额外取一次 /api/tags?singer={头版歌手},拿同一份目录。
     *  **场次计数仍来自 /api/performances**,这次请求只用来定轴的范围。
     *  失败 / 非 200 / 无该类别 → 返回 [] 优雅降级(退回按演出年份取轴),不拖垮首页其余渲染。 */
    function extractTagYears(catalog) {
      var cats = (catalog && catalog.categories) || [];
      var years = [];
      cats.forEach(function (c) {
        if (c.name !== '年份') return;
        (c.tags || []).forEach(function (t) {
          var n = Number(t.name);
          if (n >= 1900 && n <= 2100) years.push(n);
        });
      });
      return years;
    }

    function fetchYearTagYears(singerId) {
      var tagsKey = 'tags_cache_v1_' + singerId;
      var tagsTsKey = 'tags_cache_ts_v1_' + singerId;
      try {
        if (isSessionFresh(tagsTsKey)) {
          var cached = JSON.parse(sessionStorage.getItem(tagsKey) || 'null');
          if (cached && Array.isArray(cached.categories)) {
            return Promise.resolve(extractTagYears(cached));
          }
        }
      } catch (e) {}
      return fetch('/api/tags?singer=' + encodeURIComponent(singerId))
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (catalog) {
          if (catalog && Array.isArray(catalog.categories)) {
            try {
              sessionStorage.setItem(tagsKey, JSON.stringify(catalog));
              sessionStorage.setItem(tagsTsKey, String(Date.now()));
            } catch (e) {}
          }
          return extractTagYears(catalog);
        })
        .catch(function () { return []; });
    }

    /** 完整刻度 = 演出年份 ∪ 年份标签目录 的 min..max(含中间 0 场年份,让稀疏一眼可见)。
     *  tagYears 缺省时退化为「仅演出年份」——即修复前的行为;降级路径与旧调用都不受破坏。 */
    function yearSpan(counts, tagYears) {
      var ys = Object.keys(counts).map(Number).filter(function (y) { return y >= 1900 && y <= 2100; });
      (tagYears || []).forEach(function (y) {
        if (y >= 1900 && y <= 2100) ys.push(y);
      });
      if (!ys.length) return null;
      var lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys), out = [];
      for (var y = lo; y <= hi; y++) out.push(y);
      return out;
    }

    /** 首页头版年份条的**产品门槛**(用户指定,2026-09-11):演出不足 10 场的头版歌手不画年份条。
     *  首页是**概览面** —— 只给场次足够多的歌手展示年份分布,目录行保持紧凑;
     *  歌手页是**详情面** —— 判据不同(仅「总演出为 0」不画),有数据就画完整轴。
     *  两处门槛不同是有意的,勿为「统一」而合并。 */
    var MASTHEAD_YEARBAR_MIN = 10;

    /** 头版年份条:复用 window.YearBar;点击年份 = 跳转歌手页按年筛选(非本地筛选)。
     *  tagYears 决定轴的**范围**(与歌手页同源,见 fetchYearTagYears);counts 仍是真实场次。
     *  不画条(轴为空,或未达 MASTHEAD_YEARBAR_MIN 门槛)时仍把摘要写进 host,
     *  避免头版信息降级为空 —— 与歌手页 updateYearBar 的 `if (!yearBar) el.textContent = summary` 兜底一致。 */
    function mountYearBar(host, s, perfsOrCounts, tagYears) {
      var counts = s.year_counts || (Array.isArray(perfsOrCounts) ? countByYear(perfsOrCounts) : (perfsOrCounts || {}));
      var years = yearSpan(counts, tagYears);
      var summary = (s.performance_count || 0) + ' 场演出 · ' + (s.city_count || 0) + ' 个城市';
      if (!years || (s.performance_count || 0) < MASTHEAD_YEARBAR_MIN) {
        host.textContent = summary;
        return;
      }
      var active = new Set(years.filter(function (y) { return (counts[y] || 0) > 0; }));
      var bar = window.YearBar.create(host, {
        years: years,
        ariaLabel: s.name_zh + ' 演出年份,点击进入歌手页按年查看',
        onToggle: function (y) {
          location.href = '/singer/' + encodeURIComponent(s.id) + '?year=' + y;
        }
      });
      bar.update({
        counts: counts,
        selected: new Set(),
        activeYears: active,
        summary: summary
      });
    }

    var PIN_KEY = 'preferred_masthead_singer';
    function getPinnedSingerId() {
      try { return localStorage.getItem(PIN_KEY); } catch (e) { return null; }
    }
    function setPinnedSingerId(id) {
      try {
        if (id) localStorage.setItem(PIN_KEY, id);
        else localStorage.removeItem(PIN_KEY);
      } catch (e) {}
    }

    /** 歌手微简介跑马灯与快捷提交 */
    function mountMicroIntros(container, singer) {
      var bar = document.createElement('div');
      bar.className = 'masthead__intros-bar';

      var viewport = document.createElement('div');
      viewport.className = 'masthead__intros-viewport no-mask';

      var track = document.createElement('div');
      track.className = 'intros-track';
      viewport.appendChild(track);
      bar.appendChild(viewport);

      var addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'intro-chip intro-chip--add';
      addBtn.title = '为 ' + singer.name_zh + ' 补充一句话简介';
      addBtn.setAttribute('aria-label', addBtn.title);
      addBtn.innerHTML = '<span class="intro-chip__plus">+</span> 补充一句';
      bar.appendChild(addBtn);

      container.appendChild(bar);

      function renderChips(intros) {
        track.innerHTML = '';
        var items = intros && intros.length ? intros : null;
        if (!items) {
          if (singer.intro) {
            var offChip = document.createElement('div');
            offChip.className = 'intro-chip intro-chip--official';
            offChip.innerHTML = '<span class="intro-chip__text">' + Auth.esc(singer.intro) + '</span><span class="intro-chip__author">官方简介</span>';
            track.appendChild(offChip);
          }
          viewport.classList.add('no-mask');
          track.classList.remove('intros-track--marquee');
          return;
        }

        items.forEach(function (it) {
          var chip = document.createElement('div');
          chip.className = 'intro-chip';
          chip.innerHTML = '<span class="intro-chip__text">' + Auth.esc(it.content) + '</span>' +
            '<span class="intro-chip__author">by @' + Auth.esc(it.submitter_name || '歌友') + '</span>';
          track.appendChild(chip);
        });

        // 数量 > 3 时克隆列表实现无缝首尾相连循环跑马灯
        if (items.length > 3) {
          items.forEach(function (it) {
            var clone = document.createElement('div');
            clone.className = 'intro-chip';
            clone.setAttribute('aria-hidden', 'true');
            clone.innerHTML = '<span class="intro-chip__text">' + Auth.esc(it.content) + '</span>' +
              '<span class="intro-chip__author">by @' + Auth.esc(it.submitter_name || '歌友') + '</span>';
            track.appendChild(clone);
          });
          track.classList.add('intros-track--marquee');
          viewport.classList.remove('no-mask');
        } else {
          track.classList.remove('intros-track--marquee');
          viewport.classList.add('no-mask');
        }
      }

      fetch('/api/singer-intros?singer=' + encodeURIComponent(singer.id))
        .then(function (r) { return r.json(); })
        .then(function (data) {
          if (data && data.ok && data.intros && data.intros.length) {
            renderChips(data.intros);
          } else {
            renderChips(null);
          }
        })
        .catch(function () {
          renderChips(null);
        });

      addBtn.addEventListener('click', function () {
        if (!window.Auth) return;
        Auth.me().then(function (u) {
          if (!u) {
            if (window.AppDialog && AppDialog.confirm) {
              AppDialog.confirm({
                title: '需要登录',
                message: '登录后即可为歌手提交微简介（限10字以内），是否前往登录？',
                confirmText: '去登录'
              }).then(function (ok) {
                if (ok) window.location.href = '/profile';
              });
            } else {
              window.location.href = '/profile';
            }
            return;
          }
          if (window.AppDialog && AppDialog.prompt) {
            AppDialog.prompt({
              title: '为 ' + singer.name_zh + ' 补充一句话简介',
              message: '请输入简短评价或标签（不超过 10 个字，每人限 1 条）：',
              placeholder: '不超过 10 个字',
              confirmText: '提交审核',
              validate: function (val) {
                var t = String(val || '').trim();
                if (!t) return '简介内容不能为空';
                if (t.length > 10) return '简介最多 10 个字，当前 ' + t.length + ' 字';
              }
            }).then(function (val) {
              if (val === null) return;
              var trimmed = String(val).trim();
              if (!trimmed || trimmed.length > 10) return;
              Auth.request('POST', '/api/singer-intros', { singer_id: singer.id, content: trimmed })
                .then(function (res) {
                  if (res.ok) {
                    AppDialog.toast('已提交微简介，审核通过后将在此展示', { type: 'success' });
                  } else {
                    AppDialog.alert((res.data && res.data.error) ? res.data.error : '提交失败', { title: '提示' });
                  }
                });
            });
          }
        });
      });
    }

    /** 档案头版:大尺寸头像 + 姓名(--fs-3xl)/ 英文名 / 简介(intro 为空 → 整行不渲染)+ 年份条。
     *  头像与姓名左右并排(窄屏降一档尺寸,不堆叠,避免首屏多出一段竖向空白)。 */
    function buildMasthead(s, perfs, tagYears, isPinned, onPinChange) {
      masthead.innerHTML = '';
      if (!s) return;

      var hero = document.createElement('div');
      hero.className = 'masthead__hero';
      hero.appendChild(buildAvatar(s, 'masthead__avatar', true));

      var id = document.createElement('div');
      id.className = 'masthead__id';

      var head = document.createElement('div');
      head.className = 'masthead__head';

      var name = document.createElement('h2');
      name.className = 'masthead__name';
      var nameLink = document.createElement('a');
      nameLink.className = 'masthead__name-link';
      nameLink.href = '/singer/' + encodeURIComponent(s.id);
      nameLink.textContent = s.name_zh || s.name_en || s.id;
      nameLink.addEventListener('pointerenter', function () { prefetchSinger(s.id); }, { once: true });
      nameLink.addEventListener('focus', function () { prefetchSinger(s.id); }, { once: true });
      name.appendChild(nameLink);
      head.appendChild(name);

      if (window.Icons) {
        var pinBtn = document.createElement('button');
        pinBtn.type = 'button';
        pinBtn.className = 'ghost-icon-btn masthead__pin-btn' + (isPinned ? ' is-pinned' : '');
        pinBtn.title = isPinned ? '已设为首页置顶（点击取消置顶，恢复默认按场次）' : '设为首页置顶歌手';
        pinBtn.setAttribute('aria-label', pinBtn.title);
        pinBtn.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
        pinBtn.innerHTML = isPinned ? Icons.get('pinFilled') : Icons.get('pin');
        pinBtn.addEventListener('click', function () {
          if (onPinChange) onPinChange(isPinned ? null : s.id);
        });
        head.appendChild(pinBtn);
      }

      if (s.name_en) {
        var en = document.createElement('p');
        en.className = 'masthead__en';
        en.textContent = s.name_en;
        head.appendChild(en);
      }
      id.appendChild(head);

      mountMicroIntros(id, s);
      hero.appendChild(id);
      masthead.appendChild(hero);

      if (window.YearBar) {
        var host = document.createElement('div');
        host.className = 'masthead__yearbar yearbar-host';
        masthead.appendChild(host);
        mountYearBar(host, s, perfs, tagYears);
      }
    }

    /** 目录行:小头像 + 姓名 · 英文名(链到歌手页)· 场次;0 场 → 「暂无收录 · 可提交」(链到提交页预选该歌手) */
    function buildRow(s, onPinChange) {
      var li = document.createElement('li');
      li.className = 'directory__row';
      li.id = 'singer-row-' + s.id;

      li.appendChild(buildAvatar(s, 'directory__row-avatar', false));

      var nameLink = document.createElement('a');
      nameLink.className = 'directory__row-name';
      nameLink.href = '/singer/' + encodeURIComponent(s.id);
      nameLink.addEventListener('pointerenter', function () { prefetchSinger(s.id); }, { once: true });
      nameLink.addEventListener('focus', function () { prefetchSinger(s.id); }, { once: true });

      var zh = document.createElement('span');
      zh.className = 'directory__row-zh';
      zh.textContent = s.name_zh || s.id;
      nameLink.appendChild(zh);

      if (s.name_en) {
        var en = document.createElement('span');
        en.className = 'directory__row-en';
        en.textContent = s.name_en;
        nameLink.appendChild(en);
      }
      li.appendChild(nameLink);

      var meta = document.createElement('span');
      meta.className = 'directory__row-meta';
      var n = s.performance_count || 0;
      if (n > 0) {
        meta.classList.add('directory__row-count');
        // 紧凑目录:场次 + 城市数(旧卡片版有城市数,S4c 降级时丢失,此处补回)。
        // 头版摘要是「48 场演出 · 37 个城市」,目录行用更短的「1 场 · 1 城」以免抢眼。
        var c = s.city_count || 0;
        meta.textContent = c > 0 ? (n + ' 场 · ' + c + ' 城') : (n + ' 场');
      } else {
        // 不把弱点放大成「0 场演出 · 0 个城市」;指向提交页可直接补录(?singer= 预选,见 submit.js)
        meta.appendChild(document.createTextNode('暂无收录 · '));
        var sub = document.createElement('a');
        sub.className = 'directory__row-submit';
        sub.href = '/submit?singer=' + encodeURIComponent(s.id);
        sub.textContent = '可提交';
        // 独立链接的可见文字只有「可提交」,读屏用户无从知道为哪个歌手提交 → 补可访问名
        sub.setAttribute('aria-label', '为' + (s.name_zh || s.name_en || s.id) + '提交演出');
        meta.appendChild(sub);
      }
      li.appendChild(meta);

      if (window.Icons) {
        var pinBtn = document.createElement('button');
        pinBtn.type = 'button';
        pinBtn.className = 'ghost-icon-btn directory__pin-btn';
        pinBtn.title = '置顶到首页头版';
        pinBtn.setAttribute('aria-label', '将' + (s.name_zh || s.name_en || s.id) + '置顶到首页头版');
        pinBtn.innerHTML = Icons.get('pin');
        pinBtn.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          if (onPinChange) onPinChange(s.id);
        });
        li.appendChild(pinBtn);
      }

      return li;
    }

    function buildRequestAction() {
      var req = document.createElement('button');
      req.type = 'button';
      req.className = 'directory__request';
      req.setAttribute('aria-label', '请求新增歌手');
      req.textContent = '请求新增歌手';
      req.addEventListener('click', function () {
        if (window.SingerRequest) {
          SingerRequest.open({
            onSuccess: function (data) {
              if (data && data.status === 'approved') {
                var msg = data.active === 0
                  ? '歌手已直接创建（当前为停用/筹备状态，可在审核页上线）'
                  : '歌手已直接创建并上线';
                if (window.AppDialog) AppDialog.toast(msg, { type: 'success', duration: 2500 });
                if (data.active !== 0) {
                  setTimeout(function () { location.reload(); }, 600);
                }
              } else if (window.AppDialog) {
                AppDialog.toast('请求已提交，审核通过后即收录', { type: 'success', duration: 3500 });
              }
            }
          });
        }
      });
      return req;
    }

    /** 目录:次要歌手(除头版外)按场次降序;末尾保留「请求新增歌手」文字动作 */
    function buildDirectory(others, onPinChange) {
      directory.innerHTML = '';
      if (others.length) {
        var title = document.createElement('h2');
        title.className = 'directory__title';
        title.textContent = '其他歌手';
        directory.appendChild(title);

        var ul = document.createElement('ul');
        ul.className = 'directory__list';
        others.forEach(function (s) { ul.appendChild(buildRow(s, onPinChange)); });
        directory.appendChild(ul);
      }
      directory.appendChild(buildRequestAction());
    }

    function animateCount(el, target, duration) {
      if (!el) return;
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        el.textContent = Number(target || 0).toLocaleString('en-US');
        return;
      }
      var start = (window.performance && performance.now) ? performance.now() : Date.now();
      function tick(now) {
        var progress = Math.min((now - start) / (duration || 1400), 1);
        var ease = 1 - Math.pow(1 - progress, 3); // easeOutCubic
        var val = Math.floor(ease * target);
        el.textContent = val.toLocaleString('en-US');
        if (progress < 1) requestAnimationFrame(tick);
        else el.textContent = Number(target || 0).toLocaleString('en-US');
      }
      requestAnimationFrame(tick);
    }

    function renderHeroStats(singers, contribData) {
      var heroStats = document.getElementById('hero-stats');
      var countEl = document.getElementById('hero-live-count');
      var singersEl = document.getElementById('hero-top-singers');
      var contribsEl = document.getElementById('hero-top-contributors');
      if (!heroStats || !countEl || !singersEl || !contribsEl) return;

      var total = (contribData && contribData.total_performances) || 0;
      if (!total && singers && singers.length) {
        total = singers.reduce(function (sum, s) { return sum + (Number(s.performance_count) || 0); }, 0);
      }

      // 1. 现场总场次递增动效
      animateCount(countEl, total, 1400);

      // 2. Top 5 歌手微缩头像
      singersEl.innerHTML = '';
      var topSingers = byCountDesc(singers).slice(0, 5);
      topSingers.forEach(function (s) {
        var imgOrFb = buildAvatar(s, 'hero-stats__avatar', true);
        var name = s.name_zh || s.name_en || s.id;
        var count = s.performance_count || 0;
        imgOrFb.title = name + ': ' + count + ' 场演出';
        imgOrFb.setAttribute('aria-label', name + '，收录 ' + count + ' 场');
        imgOrFb.addEventListener('click', function (e) {
          e.stopPropagation();
          var targetEl = document.getElementById('singer-row-' + s.id) || document.getElementById('home-masthead');
          if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
        singersEl.appendChild(imgOrFb);
      });
      singersEl.addEventListener('click', function () {
        var dir = document.getElementById('home-directory') || document.getElementById('home-masthead');
        if (dir) dir.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });

      // 3. Top 5 贡献者头像 (优先上传图，次选 6 款内置矢量 SVG，绝不显示字母)
      contribsEl.innerHTML = '';
      var topContribs = ((contribData && contribData.contributors) || []).slice(0, 5);
      topContribs.forEach(function (c) {
        var info = (window.Avatars && Avatars.resolve)
          ? Avatars.resolve(c.avatar_url, c.user_id)
          : { kind: 'default', key: 'ball' };
        var el;
        if (info.kind === 'upload') {
          el = document.createElement('img');
          el.className = 'hero-stats__avatar';
          el.src = (window.Auth && Auth.avatarSrc) ? Auth.avatarSrc(info.src) : info.src;
          el.alt = c.name;
          el.loading = 'lazy';
          el.addEventListener('error', function () {
            var fb = document.createElement('span');
            var fbKey = (window.Avatars && Avatars.defaultKeyFor) ? Avatars.defaultKeyFor(c.user_id) : 'mic';
            fb.className = 'hero-stats__avatar hero-stats__avatar--svg';
            fb.innerHTML = (window.Avatars && Avatars.svg) ? Avatars.svg(fbKey) : '';
            if (el.parentNode) el.parentNode.replaceChild(fb, el);
          });
        } else {
          el = document.createElement('span');
          el.className = 'hero-stats__avatar hero-stats__avatar--svg';
          el.innerHTML = (window.Avatars && Avatars.svg) ? Avatars.svg(info.key) : '';
        }
        var count = c.count || 0;
        var subCnt = c.submit_count || 0;
        var editCnt = c.edit_count || 0;
        var detailStr = (subCnt && editCnt)
          ? ' (首发 ' + subCnt + ' · 修订 ' + editCnt + ')'
          : (subCnt ? ' (首发 ' + subCnt + ')' : (editCnt ? ' (修订 ' + editCnt + ')' : ''));
        el.title = c.name + ': 贡献 ' + count + ' 场' + detailStr;
        el.setAttribute('aria-label', c.name + '，贡献 ' + count + ' 场' + detailStr);
        contribsEl.appendChild(el);
      });
      contribsEl.removeAttribute('role');
      contribsEl.title = '核心贡献者';

      heroStats.hidden = false;
    }

    /** 首页「那年今日」历史现场回顾 (Today in History) —— 同帧就绪，与主内容同时出现 */
    function mountTodayInHistory(singers, initialData, todayMeta) {
      var banner = document.getElementById('today-banner');
      var bannerText = document.getElementById('today-banner-text');
      var modal = document.getElementById('today-modal');
      var modalBackdrop = document.getElementById('today-modal-backdrop');
      var modalClose = document.getElementById('today-modal-close');
      var modalDate = document.getElementById('today-modal-date');
      var modalList = document.getElementById('today-modal-list');

      if (!modal || !banner) return null;

      var singerMap = {};
      (singers || []).forEach(function (s) { singerMap[s.id] = s; });

      var todayKey = todayMeta.todayKey;
      var todayDateText = todayMeta.todayDateText;
      var isPreview = todayMeta.isPreview;

      function openModal() {
        modal.hidden = false;
        document.body.style.overflow = 'hidden';
        var dlg = modal.querySelector('.today-modal__dialog');
        if (dlg) {
          if (!dlg.hasAttribute('tabindex')) dlg.setAttribute('tabindex', '-1');
          dlg.focus({ preventScroll: true });
        }
      }

      function closeModal() {
        modal.hidden = true;
        document.body.style.overflow = '';
      }

      banner.addEventListener('click', openModal);
      banner.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openModal();
        }
      });

      if (modalClose) modalClose.addEventListener('click', closeModal);
      if (modalBackdrop) modalBackdrop.addEventListener('click', closeModal);

      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && !modal.hidden) {
          closeModal();
        }
      });

      var rendered = false;

      function render(data) {
        var items = (data && Array.isArray(data.items)) ? data.items : [];
        if (!items.length) {
          banner.hidden = true;
          return;
        }

        // 1. 渲染弹窗内容
        var isFallback = !!data.is_fallback;
        if (modalDate) {
          modalDate.textContent = isFallback ? '近期现场回顾' : todayDateText;
        }
        if (modalList) {
          modalList.innerHTML = '';
          items.forEach(function (item) {
            var card = document.createElement('a');
            card.className = 'today-card';
            var sId = item.singer || 'david-tao';
            card.href = '/singer/' + encodeURIComponent(sId) + '?perf=' + encodeURIComponent(item.id);

            var head = document.createElement('div');
            head.className = 'today-card__head';

            var singerWrap = document.createElement('div');
            singerWrap.className = 'today-card__singer';

            var sObj = singerMap[sId] || { id: sId, name_zh: item.singer_name || sId, portrait: item.singer_portrait };
            var avatar = buildAvatar(sObj, 'today-card__avatar');
            singerWrap.appendChild(avatar);

            var sName = document.createElement('span');
            sName.className = 'today-card__singer-name';
            sName.textContent = item.singer_name || sObj.name_zh || sId;
            singerWrap.appendChild(sName);

            head.appendChild(singerWrap);

            var badge = document.createElement('span');
            badge.className = 'today-card__anniversary';
            badge.textContent = item.anniversary + ' 周年';
            head.appendChild(badge);

            card.appendChild(head);

            var title = document.createElement('div');
            title.className = 'today-card__title';
            title.textContent = item.title || '现场演出';
            card.appendChild(title);

            var meta = document.createElement('div');
            meta.className = 'today-card__meta';

            if (isFallback && item.date_display) {
              var daySpan = document.createElement('span');
              daySpan.className = 'today-card__day';
              daySpan.textContent = item.date_display + (item.relative_day ? ' (' + item.relative_day + ')' : '');
              meta.appendChild(daySpan);

              var dot0 = document.createElement('span');
              dot0.className = 'today-card__dot';
              dot0.textContent = '·';
              meta.appendChild(dot0);
            }

            var yearSpan = document.createElement('span');
            yearSpan.className = 'today-card__year';
            yearSpan.textContent = item.year + '年';
            meta.appendChild(yearSpan);

            if (item.city) {
              var dot1 = document.createElement('span');
              dot1.className = 'today-card__dot';
              dot1.textContent = '·';
              meta.appendChild(dot1);

              var citySpan = document.createElement('span');
              citySpan.className = 'today-card__city';
              citySpan.textContent = item.city;
              meta.appendChild(citySpan);
            }

            if (item.venue) {
              var dot2 = document.createElement('span');
              dot2.className = 'today-card__dot';
              dot2.textContent = '·';
              meta.appendChild(dot2);

              var venueSpan = document.createElement('span');
              venueSpan.className = 'today-card__venue';
              venueSpan.textContent = item.venue;
              meta.appendChild(venueSpan);
            }

            card.appendChild(meta);

            modalList.appendChild(card);
          });
        }

        // 2. 渲染常驻条内容并解除隐藏
        if (bannerText) {
          if (isFallback) {
            bannerText.innerHTML = '近期回顾 · 大前天至昨天共 <strong>' + items.length + '</strong> 场历史现场';
          } else {
            bannerText.innerHTML = todayDateText + ' · 共 <strong>' + items.length + '</strong> 场经典现场回顾';
          }
        }
        banner.hidden = false;

        // 3. 当天首次访问判断 (localStorage, 预览模式强制弹窗，同帧弹出绝不延迟)
        if (!rendered) {
          rendered = true;
          var STORAGE_KEY = 'today_in_history_seen_date';
          var lastSeenDate = null;
          try {
            lastSeenDate = localStorage.getItem(STORAGE_KEY);
          } catch (e) {}

          if (isPreview || lastSeenDate !== todayKey) {
            if (!isPreview) {
              try {
                localStorage.setItem(STORAGE_KEY, todayKey);
              } catch (e) {}
            }
            openModal();
          }
        }
      }

      if (initialData) {
        render(initialData);
      }

      return {
        update: function (newData) {
          render(newData);
        }
      };
    }

    /** 首页最新收录更新时间轴 (Recent Updates) */
    function initRecentUpdates(singers, initialItems) {
      var section = document.getElementById('recent-updates');
      if (!section) return;
      var listEl = document.getElementById('recent-list');
      var loadingEl = document.getElementById('recent-loading');
      var emptyEl = document.getElementById('recent-empty');
      var gateEl = document.getElementById('recent-gate');
      var noteEl = document.getElementById('recent-note');
      var noteText = document.getElementById('recent-note-text');
      var noteLink = document.getElementById('recent-note-link');
      var btnAll = document.getElementById('recent-filter-all');
      var btnMine = document.getElementById('recent-filter-mine');

      var singerMap = {};
      (singers || []).forEach(function (s) { singerMap[s.id] = s; });

      var allItems = Array.isArray(initialItems) ? initialItems : [];
      var mineItems = null; // 缓存我的收录数据
      var minePromise = null;
      var currentMode = 'all';

      // 按需预取「我的收录」: 仅当用户悬停/聚焦/点击「我的收录」Tab 时触发,不再于首页首屏盲目打 D1
      function prefetchMine() {
        if (minePromise || mineItems !== null) return minePromise || Promise.resolve(mineItems);
        minePromise = fetch('/api/performances?order=approved&limit=5&mine=1')
          .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
          .then(function (data) {
            mineItems = Array.isArray(data) ? data : [];
            return mineItems;
          })
          .catch(function () {
            mineItems = [];
            return [];
          });
        return minePromise;
      }

      function showNote(text, linkText) {
        if (noteText) noteText.textContent = text;
        if (noteLink && linkText) noteLink.textContent = linkText;
        if (noteEl) noteEl.hidden = false;
      }

      function render(user, items) {
        var isMine = (currentMode === 'mine');
        if (emptyEl) emptyEl.hidden = true;
        if (noteEl) noteEl.hidden = true;
        if (gateEl) gateEl.hidden = !(isMine && !user);
        if (listEl) listEl.innerHTML = '';

        if (isMine && !user) return; // 未登录展示 gate

        var source = items || [];
        if (!source.length) {
          if (!isMine) {
            if (emptyEl) emptyEl.hidden = false;
          } else {
            showNote('暂无您提交且已审核通过的演出记录。', '前往提交演出 →');
          }
          return;
        }

        source.forEach(function (p, idx) {
          var step = document.createElement('div');
          step.className = 'recent-timeline__step';

          // 1. 轨道与节点 (首节点呼吸信标)
          var track = document.createElement('div');
          track.className = 'recent-timeline__track';

          var node = document.createElement('div');
          node.className = 'recent-timeline__node' + (idx === 0 ? ' recent-timeline__node--beacon' : '');
          if (idx === 0) {
            var ping = document.createElement('span');
            ping.className = 'recent-timeline__ping';
            ping.setAttribute('aria-hidden', 'true');
            node.appendChild(ping);
          }
          track.appendChild(node);

          if (idx < source.length - 1) {
            var line = document.createElement('div');
            line.className = 'recent-timeline__line';
            track.appendChild(line);
          }
          step.appendChild(track);

          // 2. 微型卡片
          var card = document.createElement('a');
          card.className = 'recent-timeline__card';
          var singerId = p.singer || 'david-tao';
          card.href = '/singer/' + encodeURIComponent(singerId) + '?perf=' + encodeURIComponent(p.id);

          // 卡片头部: 歌手头像/姓名 + 城市徽标 (不显示提交日期)
          var head = document.createElement('div');
          head.className = 'recent-timeline__card-head';

          var singerMeta = document.createElement('div');
          singerMeta.className = 'recent-timeline__singer-meta';

          var sObj = singerMap[singerId] || { id: singerId, name_zh: singerId };
          var avatar = buildAvatar(sObj, 'recent-timeline__avatar');
          singerMeta.appendChild(avatar);

          var sName = document.createElement('span');
          sName.className = 'recent-timeline__singer-name';
          sName.textContent = sObj.name_zh || sObj.name_en || singerId;
          singerMeta.appendChild(sName);

          if (p.city) {
            var cityBadge = document.createElement('span');
            cityBadge.className = 'recent-timeline__city-badge';
            cityBadge.textContent = p.city;
            singerMeta.appendChild(cityBadge);
          }
          head.appendChild(singerMeta);
          card.appendChild(head);

          // 卡片主体: 演出标题 + 类型药丸
          var body = document.createElement('div');
          body.className = 'recent-timeline__card-body';

          var title = document.createElement('div');
          title.className = 'recent-timeline__title';
          title.textContent = p.title || '演出纪录';
          body.appendChild(title);

          var typePill = document.createElement('span');
          typePill.className = 'recent-timeline__type-pill';
          typePill.textContent = p.type || '演出';
          body.appendChild(typePill);
          card.appendChild(body);

          // 卡片底部: 贡献者署名
          if (p.submitted_by) {
            var foot = document.createElement('div');
            foot.className = 'recent-timeline__card-foot';

            var byEl = document.createElement('span');
            byEl.className = 'recent-timeline__by';
            byEl.textContent = '贡献者: ';
            var strong = document.createElement('strong');
            strong.textContent = p.submitted_by;
            byEl.appendChild(strong);
            foot.appendChild(byEl);
            card.appendChild(foot);
          }

          step.appendChild(card);
          listEl.appendChild(step);
        });
      }

      function setMode(mode) {
        currentMode = mode;
        if (btnAll) {
          btnAll.classList.toggle('is-active', mode === 'all');
          btnAll.setAttribute('aria-selected', mode === 'all' ? 'true' : 'false');
        }
        if (btnMine) {
          btnMine.classList.toggle('is-active', mode === 'mine');
          btnMine.setAttribute('aria-selected', mode === 'mine' ? 'true' : 'false');
        }

        if (mode === 'mine') {
          var user = (window.Auth && typeof Auth.cachedUser === 'function') ? Auth.cachedUser() : null;
          if (!user) {
            // 未登录: 瞬间展示登录引导(0ms)
            render(null, []);
            return;
          }
          if (mineItems !== null) {
            // 已预取完成或已加载: 瞬间渲染(0ms)
            render(user, mineItems);
            return;
          }
          // 极少数情况(预取尚在微秒/毫秒级飞行中): 显示 loading，Promise 完成瞬间渲染
          if (loadingEl) loadingEl.hidden = false;
          if (listEl) listEl.innerHTML = '';
          if (emptyEl) emptyEl.hidden = true;
          if (gateEl) gateEl.hidden = true;
          if (noteEl) noteEl.hidden = true;

          prefetchMine().then(function (items) {
            if (currentMode === 'mine') {
              render(user, items);
            }
          });
        } else {
          var user = (window.Auth && typeof Auth.cachedUser === 'function') ? Auth.cachedUser() : null;
          render(user, allItems);
        }
      }

      function updateAll(items) {
        allItems = Array.isArray(items) ? items : [];
        if (allItems.length) {
          section.removeAttribute('hidden');
          if (currentMode === 'all') {
            var user = (window.Auth && typeof Auth.cachedUser === 'function') ? Auth.cachedUser() : null;
            render(user, allItems);
          }
        }
      }

      if (btnAll) btnAll.addEventListener('click', function () { setMode('all'); });
      if (btnMine) {
        var warmMine = function () {
          var u = (window.Auth && typeof Auth.cachedUser === 'function') ? Auth.cachedUser() : null;
          if (u) prefetchMine();
        };
        btnMine.addEventListener('pointerenter', warmMine, { once: true });
        btnMine.addEventListener('focus', warmMine, { once: true });
        btnMine.addEventListener('click', function () { setMode('mine'); });
      }

      // 数据在首页并行加载中已就绪，直接挂载显示
      if (loadingEl) loadingEl.hidden = true;
      if (allItems.length) {
        section.removeAttribute('hidden');
        var initUser = (window.Auth && typeof Auth.cachedUser === 'function') ? Auth.cachedUser() : null;
        render(initUser, allItems);
      } else {
        section.hidden = true;
      }

      return {
        updateAll: updateAll
      };
    }

    // 并行拉取首页数据:
    // 1. 歌手列表 (用于头版 + 目录，边缘缓存响应 ~10-20ms)
    // 2. 最新收录演出 (专线超轻单 SQL 执行仅 0.4ms)
    // 3. 贡献者数据 (用于 Hero 统计栏)
    var singersPromise = fetch('/api/singers')
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .catch(function () { return []; });

    var recentPromise = fetch('/api/performances?order=approved&limit=5')
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (data) {
        var arr = Array.isArray(data) ? data : [];
        try { sessionStorage.setItem('recent_updates_5', JSON.stringify(arr)); } catch (e) {}
        return arr;
      })
      .catch(function () { return []; });

    var contribPromise = fetch('/api/contributors')
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .catch(function () { return { total_performances: 0, contributors: [] }; });

    // 兼顾「不要明显变慢」与「一并出来」:
    // 1) 若 sessionStorage 有缓存(回访者)，0ms 立即就绪；
    // 2) 若无缓存(首访者)，后端单 SQL 执行仅 0.4ms，配合 250ms 超时兜底，确保绝不卡死头版与目录展现。
    var cachedRecent = null;
    try { cachedRecent = JSON.parse(sessionStorage.getItem('recent_updates_5') || 'null'); } catch (e) {}

    var recentFastPromise = (Array.isArray(cachedRecent) && cachedRecent.length)
      ? Promise.resolve(cachedRecent)
      : Promise.race([
          recentPromise,
          new Promise(function (resolve) { setTimeout(function () { resolve([]); }, 250); })
        ]);

    // 那年今日 (Today in History) 并行预取与同帧门控
    var now = new Date();
    var m = now.getMonth() + 1;
    var d = now.getDate();
    var y = now.getFullYear();
    var sp = new URLSearchParams(location.search);
    var paramDate = sp.get('date') || sp.get('today');
    var isPreview = false;
    if (paramDate && /^\d{1,2}[-./]\d{1,2}$/.test(paramDate)) {
      var parts = paramDate.split(/[-./]/);
      m = parseInt(parts[0], 10);
      d = parseInt(parts[1], 10);
      isPreview = true;
    }
    var todayKey = y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    var todayDateText = m + '月' + d + '日';
    var todayMeta = { m: m, d: d, y: y, todayKey: todayKey, todayDateText: todayDateText, isPreview: isPreview };

    var cachedToday = null;
    try { cachedToday = JSON.parse(sessionStorage.getItem('today_history_home_' + todayKey) || 'null'); } catch (e) {}

    var todayPromise = fetch('/api/today-in-history?month=' + m + '&day=' + d)
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (data) {
        try { sessionStorage.setItem('today_history_home_' + todayKey, JSON.stringify(data)); } catch (e) {}
        return data;
      })
      .catch(function () { return null; });

    var todayFastPromise = (cachedToday && cachedToday.items)
      ? Promise.resolve(cachedToday)
      : Promise.race([
          todayPromise,
          new Promise(function (resolve) { setTimeout(function () { resolve(null); }, 250); })
        ]);

    Promise.all([singersPromise, recentFastPromise, todayFastPromise]).then(function (results) {
      var singers = results[0] || [];
      var recentItems = results[1] || [];
      var todayData = results[2] || null;

      // 绑定 Live Counter (星图暂隐藏)
      contribPromise.then(function (cData) {
        renderHeroStats(singers, cData);
        var constSec = document.getElementById('home-constellation');
        if (constSec) {
          constSec.hidden = true;
          constSec.style.display = 'none';
        }
      });

      // 同步初始化 Recent Updates 时间轴
      var ruController = initRecentUpdates(singers, recentItems);

      // 同步装载首页「那年今日」演出回顾（同帧就绪，与头版目录同时出现）
      var todayController = mountTodayInHistory(singers, todayData, todayMeta);

      todayPromise.then(function (liveData) {
        if (todayController && liveData && liveData.items && (!todayData || !todayData.items)) {
          todayController.update(liveData);
        }
      });

      // 若使用的是快速缓存或超时兜底，当 live 接口返回时无缝增量刷新
      recentPromise.then(function (liveItems) {
        if (ruController && liveItems && liveItems.length) {
          ruController.updateAll(liveItems);
        }
      });

      if (!singers.length) {
        masthead.innerHTML = '';
        directory.innerHTML = '';
        var empty = document.createElement('p');
        empty.className = 'empty';
        empty.textContent = '暂无歌手,快来请求新增第一位歌手吧。';
        directory.appendChild(empty);
        directory.appendChild(buildRequestAction());
        reveal();
        return;
      }

      function render(tagYears) {
        var sorted = byCountDesc(singers);
        var pinnedId = getPinnedSingerId();
        var top = null;
        var isPinned = false;
        if (pinnedId) {
          top = singers.filter(function (s) { return s.id === pinnedId; })[0];
          if (top) isPinned = true;
        }
        if (!top) {
          top = sorted[0];
          isPinned = false;
        }
        var others = singers.filter(function (s) { return s.id !== top.id; });
        others = byCountDesc(others);

        buildMasthead(top, top.year_counts || {}, tagYears, isPinned, function (newPinnedId) {
          setPinnedSingerId(newPinnedId);
          render(null);
          refreshTagYears(newPinnedId);
        });
        buildDirectory(others, function (newPinnedId) {
          setPinnedSingerId(newPinnedId);
          render(null);
          refreshTagYears(newPinnedId);
        });
        reveal();
      }

      function refreshTagYears(singerId) {
        if (!singerId) return;
        fetchYearTagYears(singerId).then(function (tagYears) {
          if (tagYears && tagYears.length) {
            var host = masthead.querySelector('.masthead__yearbar');
            var topSinger = singers.filter(function (s) { return s.id === singerId; })[0];
            if (host && topSinger) {
              host.innerHTML = '';
              mountYearBar(host, topSinger, topSinger.year_counts || {}, tagYears);
            }
          }
        });
      }

      // 阶段 1: 立即使用 /api/singers 自带数据渲染首屏并解除遮罩，耗时仅 ~150-300ms！
      render(null);

      // 支持从 404 页面或外链携带 ?request=1 自动拉起「请求新增歌手」弹窗
      try {
        var sp = new URLSearchParams(location.search);
        if (sp.get('request') === '1' && window.SingerRequest) {
          SingerRequest.open();
          var clean = new URL(location.href);
          clean.searchParams.delete('request');
          history.replaceState(null, '', clean.pathname + (clean.search ? clean.search : ''));
        }
      } catch (e) {}

      // 把全量歌手快照存入 sessionStorage，方便进入歌手页时 0ms 瞬间显示歌手标题与头像
      try { sessionStorage.setItem('all_singers', JSON.stringify(singers)); } catch (e) {}

      // 阶段 2: 异步补充轴范围标签(补全 0 场年份刻度),绝不拖慢首屏展现
      var sortedInit = byCountDesc(singers);
      var pinnedIdInit = getPinnedSingerId();
      var topIdInit = (pinnedIdInit && singers.some(function (s) { return s.id === pinnedIdInit; })) ? pinnedIdInit : (sortedInit[0] && sortedInit[0].id);
      if (topIdInit) refreshTagYears(topIdInit);

      // 阶段 3: 闲时仅预拉取静态世界地图 SVG 底图(0 次 D1 读); 歌手接口数据改为悬停/聚焦歌手卡时按需预取
      var doBackgroundPreload = function () {
        fetch('/images/world.svg').catch(function () {});
      };

      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(doBackgroundPreload);
      } else {
        setTimeout(doBackgroundPreload, 600);
      }
    }).catch(function () {
      masthead.innerHTML = '';
      directory.innerHTML = '<p class="empty">数据加载失败,请稍后刷新。</p>';
      reveal();
    });
  });
})();
