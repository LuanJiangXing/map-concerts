/* singer-request.js —— 新增 / 请求新增歌手共用弹窗(首页目录 / 提交页歌手选择器 / 审核页歌手管理共用)
 * - 普通用户: POST /api/singer-requests → 待审请求(需选意向)
 * - 管理员(u.role === 'admin' 或 mode === 'admin'):
 *   直接创建歌手(首页/提交页走 POST /api/singer-requests 自动直通; 审核页走 POST /api/singers),
 *   支持自定义 slug(输入中保留连字符)与初始上线/停用状态, 无需再去审核页自批。
 * 校验对齐后端: 中文/英文 ≤30、portrait(上传 /uploads、站内 / 或 http(s)://)≤200、intro ≤200。 */

(function () {
  'use strict';

  var overlay = null;
  var successCb = null;
  var submitting = false;
  var uploadedPortrait = null; // 已上传到本站的 /uploads/img-… 路径(供提交)
  var isAdminMode = false;
  var submitEndpoint = '/api/singer-requests';
  var slugTouched = false;
  var existingSingerIds = {};

  function slugFromNameEn(raw) {
    return String(raw || '')
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9-]/g, '')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function slugTypingClean(raw) {
    // 输入过程中保留末尾 `-`,避免键入 `jj-lin` 时刚打 `-` 就被删掉
    return String(raw || '')
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9-]/g, '')
      .replace(/-+/g, '-')
      .replace(/^-+/, '');
  }

  function showErr(msg) {
    var err = overlay && overlay.querySelector('#sr-err');
    if (err) err.hidden = true;
    if (msg && window.AppDialog && AppDialog.toast) {
      AppDialog.toast(msg, { type: 'error' });
    }
  }

  function refreshSlugPreview() {
    if (!overlay || !isAdminMode) return;
    var nameEnEl = overlay.querySelector('#sr-name_en');
    var slugEl = overlay.querySelector('#sr-slug');
    var prevEl = overlay.querySelector('#sr-slug-preview');
    if (!slugEl || !prevEl) return;

    var autoSlug = slugFromNameEn(nameEnEl ? nameEnEl.value : '');
    if (!slugTouched) {
      slugEl.value = autoSlug;
    } else {
      var cleaned = slugTypingClean(slugEl.value);
      if (slugEl.value !== cleaned) slugEl.value = cleaned;
    }
    var effective = slugFromNameEn(slugEl.value) || autoSlug;
    if (!effective) {
      prevEl.textContent = '英文名无法自动生成网址 id，请手动填写(小写字母/数字/连字符)';
      return;
    }
    prevEl.textContent = '将创建为 /singer/' + effective;
    if (existingSingerIds[effective]) {
      prevEl.textContent += '  ·  已被占用，将自动存为 /singer/' + effective + '-2';
    }
  }

  function fetchExistingSingerIds() {
    existingSingerIds = {};
    var url = submitEndpoint === '/api/singers' ? '/api/singers?admin=1' : '/api/singers';
    var req = window.Auth && Auth.request
      ? Auth.request('GET', url).then(function (r) { return r.ok && Array.isArray(r.data) ? r.data : []; })
      : fetch(url).then(function (r) { return r.ok ? r.json() : []; });
    req.then(function (arr) {
      (Array.isArray(arr) ? arr : []).forEach(function (s) {
        if (s && s.id) existingSingerIds[s.id] = 1;
      });
      refreshSlugPreview();
    }).catch(function () {});
  }

  function applyModeUI() {
    if (!overlay) return;
    var titleEl = overlay.querySelector('#singer-request-title');
    var subEl = overlay.querySelector('#sr-subtitle');
    var slugField = overlay.querySelector('#sr-slug-field');
    var activeField = overlay.querySelector('#sr-active-field');
    var intentBox = overlay.querySelector('#sr-intent-box');
    var submitBtn = overlay.querySelector('#sr-submit');
    var activeCb = overlay.querySelector('#sr-active');

    if (isAdminMode) {
      if (titleEl) titleEl.textContent = '新增歌手';
      if (subEl) subEl.textContent = '管理员提交将直接创建，无需再次审核。';
      if (slugField) slugField.hidden = false;
      if (activeField) activeField.hidden = false;
      if (activeCb) activeCb.checked = true;
      if (intentBox) intentBox.hidden = true;
      if (submitBtn) submitBtn.textContent = '直接创建歌手';
    } else {
      if (titleEl) titleEl.textContent = '请求新增歌手';
      if (subEl) subEl.textContent = '审核通过后即收录。';
      if (slugField) slugField.hidden = true;
      if (activeField) activeField.hidden = true;
      if (intentBox) intentBox.hidden = false;
      if (submitBtn) submitBtn.textContent = '提交请求';
    }
  }

  function build() {
    overlay = document.createElement('div');
    overlay.id = 'singer-request-modal';
    overlay.className = 'modal';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'singer-request-title');
    overlay.innerHTML =
      '<div class="modal-backdrop"></div>' +
      '<div class="modal-card">' +
        '<header class="modal-head">' +
          '<div>' +
            '<h2 id="singer-request-title">请求新增歌手</h2>' +
            '<p class="modal-meta" id="sr-subtitle">审核通过后即收录。</p>' +
          '</div>' +
          '<button id="singer-request-close" class="modal-close" aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg></button>' +
        '</header>' +
        '<div class="modal-body">' +
          '<form id="singer-request-form" novalidate>' +
            '<div class="form-grid">' +
              '<label class="field"><span>中文名 *</span><input id="sr-name_zh" class="input" maxlength="30" required></label>' +
              '<label class="field"><span>英文名 *</span><input id="sr-name_en" class="input" maxlength="30" required></label>' +
              '<div class="field field--wide" id="sr-slug-field" hidden>' +
                '<label class="field"><span>网址 id (slug，创建后 URL 固定)</span><input id="sr-slug" class="input" maxlength="60" placeholder="留空按英文名自动生成，如 jj-lin"></label>' +
                '<span id="sr-slug-preview" class="form-note"></span>' +
              '</div>' +
              '<div class="field field--wide">' +
                '<span>大头照 *</span>' +
                '<div class="sr-portrait-row">' +
                  '<img id="sr-preview" class="portrait-preview sr-portrait-preview" alt="大头照预览" hidden>' +
                  '<input id="sr-portrait" class="input sr-portrait-input" maxlength="200" placeholder="粘贴图片直链 https://… 或点击右侧上传">' +
                  '<button type="button" class="ghost-icon-btn" id="sr-pick" title="从本地上传大头照" aria-label="从本地上传大头照"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg></button>' +
                  '<input type="file" id="sr-portrait-file" accept="image/*" hidden>' +
                  '<button type="button" id="sr-pu-clear" class="ghost-icon-btn ghost-icon-btn--danger" title="移除图片" aria-label="移除图片" hidden><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>' +
                '</div>' +
                '<span id="sr-pu-status" class="form-note" role="status"></span>' +
              '</div>' +
              '<label class="field field--wide"><span>简介(可选)</span><textarea id="sr-intro" class="input" rows="3" maxlength="200"></textarea></label>' +
              '<div class="field field--wide" id="sr-active-field" hidden>' +
                '<label class="sr-active-check"><input type="checkbox" id="sr-active" checked> <span>立即公开上线（取消勾选则以停用/筹备状态创建）</span></label>' +
              '</div>' +
            '</div>' +
            '<fieldset class="tags-editor" id="sr-intent-box">' +
              '<legend>意向 *</legend>' +
              '<div class="radio-row">' +
                '<label class="radio-item"><input type="radio" name="sr-intent" value="provide" required> 我能提供这个歌手的演出信息</label>' +
                '<label class="radio-item"><input type="radio" name="sr-intent" value="want"> 想看这个歌手的更多现场</label>' +
              '</div>' +
            '</fieldset>' +
            '<div class="form-actions">' +
              '<button type="submit" class="btn" id="sr-submit">提交请求</button>' +
              '<span id="sr-err" class="form-err" hidden></span>' +
            '</div>' +
          '</form>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);

    overlay.querySelector('#singer-request-close').addEventListener('click', close);
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay || e.target.classList.contains('modal-backdrop')) close();
    });
    overlay.querySelector('#singer-request-form').addEventListener('submit', submit);

    // 英文名联动自动生成 slug(用户手改 slug 后接管,避免清空重写时被立刻填回)
    var nameEnEl = overlay.querySelector('#sr-name_en');
    var slugEl = overlay.querySelector('#sr-slug');
    nameEnEl.addEventListener('input', function () {
      if (!isAdminMode) return;
      refreshSlugPreview();
    });
    slugEl.addEventListener('input', function () {
      if (!isAdminMode) return;
      slugTouched = true;
      refreshSlugPreview();
    });
    slugEl.addEventListener('blur', function () {
      if (!isAdminMode) return;
      var v = slugFromNameEn(slugEl.value);
      if (slugEl.value !== v) slugEl.value = v;
      if (!v) slugTouched = false;
      refreshSlugPreview();
    });

    // 大头照上传:选图 → 压缩 → POST → 路径回填到 #sr-portrait(与手动 URL 同一输入)
    var fileInput = overlay.querySelector('#sr-portrait-file');
    var puStatus = overlay.querySelector('#sr-pu-status');
    var preview = overlay.querySelector('#sr-preview');
    var clearBtn = overlay.querySelector('#sr-pu-clear');
    function setPu(msg, isErr) {
      puStatus.textContent = msg || '';
      puStatus.style.color = isErr ? '#a8372d' : '';
    }
    overlay.querySelector('#sr-pick').addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      var f = fileInput.files && fileInput.files[0];
      fileInput.value = ''; // 允许重复选同一文件
      if (!f) return;
      if (!window.PortraitUpload) {
        setPu('图片上传组件未加载，请刷新页面后重试', true);
        return;
      }
      setPu('处理中…', false);
      PortraitUpload.toDataUrl(f).then(function (r) {
        return PortraitUpload.upload(r.data, r.mime).then(function (url) { return { r: r, url: url }; });
      }).then(function (res) {
        uploadedPortrait = res.url;
        overlay.querySelector('#sr-portrait').value = res.url;
        preview.src = res.r.dataUrl;
        preview.hidden = false;
        clearBtn.hidden = false;
        setPu('已托管到本站,预览即上传图。', false);
      }).catch(function (err) {
        setPu((err && err.message) ? err.message : '上传失败,请重试', true);
      });
    });
    var portraitInp = overlay.querySelector('#sr-portrait');
    portraitInp.addEventListener('input', function () {
      if (portraitInp.value.trim() || uploadedPortrait) {
        clearBtn.hidden = false;
      } else {
        clearBtn.hidden = true;
      }
    });
    clearBtn.addEventListener('click', function () {
      uploadedPortrait = null;
      portraitInp.value = '';
      preview.hidden = true;
      preview.removeAttribute('src');
      clearBtn.hidden = true;
      setPu('', false);
    });
  }

  /** 登录闸:未登录不开弹窗,直接跳登录页(/profile);已登录按身份进入普通请求或管理员直建。 */
  function open(opts) {
    if (window.Auth) {
      Auth.me().then(function (u) {
        if (u) realOpen(opts, u);
        else location.href = '/profile';
      });
      return;
    }
    realOpen(opts, null);
  }

  function realOpen(opts, user) {
    if (!overlay) build();
    opts = opts || {};
    successCb = opts.onSuccess ? opts.onSuccess : null;
    isAdminMode = opts.mode === 'admin' || !!(user && user.role === 'admin');
    submitEndpoint = opts.endpoint || '/api/singer-requests';
    slugTouched = false;

    overlay.querySelector('#singer-request-form').reset();
    var err = overlay.querySelector('#sr-err');
    err.textContent = '';
    err.hidden = true;
    // 清上次的上传图状态(预览/状态/移除按钮 + 上传路径)
    uploadedPortrait = null;
    var _inp = overlay.querySelector('#sr-portrait');
    if (_inp) _inp.value = '';
    var _prev = overlay.querySelector('#sr-preview');
    if (_prev) { _prev.hidden = true; _prev.removeAttribute('src'); }
    var _clear = overlay.querySelector('#sr-pu-clear');
    if (_clear) _clear.hidden = true;
    var _st = overlay.querySelector('#sr-pu-status');
    if (_st) { _st.textContent = ''; _st.style.color = ''; }
    var _slugPrev = overlay.querySelector('#sr-slug-preview');
    if (_slugPrev) _slugPrev.textContent = '';

    applyModeUI();
    if (isAdminMode) fetchExistingSingerIds();

    overlay.classList.add('open');
    document.body.classList.add('modal-open');
    var first = overlay.querySelector('#sr-name_zh');
    if (first) first.focus();
  }

  function close() {
    if (!overlay) return;
    overlay.classList.remove('open');
    document.body.classList.remove('modal-open');
  }

  function submit(e) {
    e.preventDefault();
    if (submitting) return;
    var nameZh = overlay.querySelector('#sr-name_zh').value.trim();
    var nameEn = overlay.querySelector('#sr-name_en').value.trim();
    var portrait = overlay.querySelector('#sr-portrait').value.trim();
    var intro = overlay.querySelector('#sr-intro').value.trim();

    if (!nameZh) return showErr('中文名必填');
    if (nameZh.length > 30) return showErr('中文名过长(≤30 字)');
    if (!nameEn) return showErr('英文名必填');
    if (nameEn.length > 30) return showErr('英文名过长(≤30 字)');
    if (!portrait) return showErr('请上传大头照,或填写图片链接');
    if (!/^https?:\/\//i.test(portrait) && !/^\/(?!\/)/.test(portrait)) {
      return showErr('大头照需为上传图(/uploads/…)、站内路径或 http(s):// 链接');
    }
    if (portrait.length > 200) return showErr('大头照过长(≤200 字)');
    if (intro.length > 200) return showErr('简介过长(≤200 字)');

    var payload = {
      name_zh: nameZh,
      name_en: nameEn,
      portrait: portrait,
      intro: intro
    };

    if (isAdminMode) {
      var slugEl = overlay.querySelector('#sr-slug');
      var slugVal = slugFromNameEn(slugEl ? slugEl.value : '') || slugFromNameEn(nameEn);
      if (!slugVal) {
        showErr('英文名无法生成网址 id，请在上方手动填写(小写字母/数字/连字符)');
        if (slugEl) slugEl.focus();
        return;
      }
      if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(slugVal)) {
        showErr('网址 id 只能含小写字母/数字/连字符，且以字母或数字开头');
        if (slugEl) slugEl.focus();
        return;
      }
      var activeCb = overlay.querySelector('#sr-active');
      payload.slug = slugVal;
      payload.active = (activeCb && !activeCb.checked) ? 0 : 1;
    } else {
      var intentEl = overlay.querySelector('input[name="sr-intent"]:checked');
      var intent = intentEl ? intentEl.value : '';
      if (!intent) return showErr('请选择意向');
      payload.meta_intent = intent;
    }

    submitting = true;
    var btn = overlay.querySelector('#sr-submit');
    btn.disabled = true;
    Auth.request('POST', submitEndpoint, payload).then(function (r) {
      submitting = false;
      btn.disabled = false;
      if (r.ok) {
        var cb = successCb;
        successCb = null;
        close();
        if (cb) {
          cb(r.data);
        } else if (window.AppDialog) {
          if (r.data && r.data.status === 'approved') {
            var sid = r.data.singer_id ? '（/singer/' + r.data.singer_id + '）' : '';
            AppDialog.toast('歌手「' + nameZh + '」已直接创建' + sid, { type: 'success', duration: 3500 });
          } else {
            AppDialog.toast('请求已提交，审核通过后即收录', { type: 'success', duration: 3500 });
          }
        }
      } else {
        showErr((r.data && r.data.error) || '提交失败，请重试');
      }
    }).catch(function () {
      submitting = false;
      btn.disabled = false;
      showErr('网络错误，请重试');
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    document.addEventListener('keydown', function (e) {
      var appDlg = document.getElementById('app-dialog');
      if (appDlg && !appDlg.hidden) return;
      if (e.key === 'Escape' && overlay && overlay.classList.contains('open')) close();
    });
  });

  window.SingerRequest = {
    open: open,
    close: close,
    slugFromNameEn: slugFromNameEn,
    slugTypingClean: slugTypingClean
  };
})();
