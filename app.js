/* 중고거래 장부 — app.js
 * 정적 웹앱. 모든 데이터는 이 브라우저의 localStorage에만 저장됩니다.
 * 외부 서버로 어떤 데이터도 전송하지 않습니다.
 */
(function () {
  'use strict';

  var APP_NAME = '중고거래 장부';
  var APP_VERSION = '1.0.0';
  var STORAGE_KEY = 'resale-ledger:v1';
  var UI_KEY = 'resale-ledger:ui';

  var CATEGORIES = [
    { id: 'phone', label: '휴대폰' },
    { id: 'laptop', label: '노트북' },
    { id: 'accessory', label: '주변기기' },
    { id: 'other', label: '기타' }
  ];
  var CAT = {};
  CATEGORIES.forEach(function (c) { CAT[c.id] = c.label; });

  // ---------- 유틸 ----------
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function parseMoney(s) {
    var neg = /^\s*-/.test(String(s || ''));
    var d = String(s == null ? '' : s).replace(/[^0-9]/g, '');
    var n = d ? Number(d) : 0;
    return neg ? -n : n;
  }
  function fmtNum(n) { return Math.round(num(n)).toLocaleString('ko-KR'); }
  function fmtWon(n) { n = Math.round(num(n)); return (n < 0 ? '-' : '') + Math.abs(n).toLocaleString('ko-KR') + '원'; }
  function fmtSigned(n) { n = Math.round(num(n)); return (n > 0 ? '+' : n < 0 ? '-' : '') + Math.abs(n).toLocaleString('ko-KR') + '원'; }
  function pad(n) { return String(n).padStart(2, '0'); }
  function todayStr() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function stamp() { var d = new Date(); return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '_' + pad(d.getHours()) + pad(d.getMinutes()); }
  function nowIso() { return new Date().toISOString(); }
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  function fmtDate(s) { return s ? String(s).replace(/-/g, '.') : '-'; }
  function fmtDateTime(iso) {
    if (!iso) return '없음';
    var d = new Date(iso);
    if (isNaN(d)) return '없음';
    return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function monthOf(s) { return s && /^\d{4}-\d{2}/.test(s) ? s.slice(0, 7) : ''; }

  // ---------- 환경 ----------
  var ua = navigator.userAgent || '';
  var env = {
    kakao: /KAKAOTALK/i.test(ua),
    ios: /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
    android: /Android/i.test(ua),
    inApp: /KAKAOTALK|Instagram|FBAN|FBAV|Line\/|NAVER\(inapp|DaumApps|everytimeApp/i.test(ua),
    standalone: (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true,
    secure: window.isSecureContext !== false
  };
  function browserName() {
    if (env.kakao) return '카카오톡 내장 브라우저';
    if (env.inApp) return '앱 내장 브라우저';
    if (env.standalone) return '홈 화면 앱';
    if (/SamsungBrowser/i.test(ua)) return '삼성 인터넷';
    if (/Edg\//i.test(ua)) return 'Edge';
    if (/Whale/i.test(ua)) return '웨일';
    if (/CriOS|Chrome/i.test(ua)) return 'Chrome';
    if (/FxiOS|Firefox/i.test(ua)) return 'Firefox';
    if (/Safari/i.test(ua)) return 'Safari';
    return '브라우저';
  }
  function appUrl() {
    // 실제 앱이 열리는 주소(쿼리·해시 제외, 하위 경로 포함). 예: https://아이디.github.io/resale-ledger/
    return new URL('./', location.href).href;
  }

  // ---------- 저장 ----------
  function emptyData() {
    return { app: 'resale-ledger', version: 1, items: [], expenses: [], settings: { createdAt: nowIso(), lastBackupAt: null } };
  }
  function normalizeItem(it) {
    it = it || {};
    var o = {
      id: it.id || uid(),
      category: CAT[it.category] ? it.category : 'other',
      name: String(it.name || '').trim(),
      spec: String(it.spec || '').trim(),
      status: it.status === 'sold' ? 'sold' : 'stock',
      personal: !!it.personal,
      buyDate: String(it.buyDate || ''),
      buyPrice: num(it.buyPrice),
      buyFrom: String(it.buyFrom || '').trim(),
      buyExtra: num(it.buyExtra),
      sellDate: String(it.sellDate || ''),
      sellPrice: num(it.sellPrice),
      sellTo: String(it.sellTo || '').trim(),
      sellExtra: num(it.sellExtra),
      memo: String(it.memo || ''),
      createdAt: it.createdAt || nowIso(),
      updatedAt: it.updatedAt || it.createdAt || nowIso()
    };
    return o;
  }
  function normalizeExpense(e) {
    e = e || {};
    return {
      id: e.id || uid(),
      date: String(e.date || ''),
      name: String(e.name || '').trim(),
      amount: num(e.amount),
      memo: String(e.memo || ''),
      createdAt: e.createdAt || nowIso(),
      updatedAt: e.updatedAt || e.createdAt || nowIso()
    };
  }
  function normalize(d) {
    var base = emptyData();
    if (!d || typeof d !== 'object') return base;
    base.items = Array.isArray(d.items) ? d.items.map(normalizeItem) : [];
    base.expenses = Array.isArray(d.expenses) ? d.expenses.map(normalizeExpense) : [];
    if (d.settings && typeof d.settings === 'object') {
      base.settings.createdAt = d.settings.createdAt || base.settings.createdAt;
      base.settings.lastBackupAt = d.settings.lastBackupAt || null;
    }
    return base;
  }

  var state = { data: emptyData(), storageOk: true, ui: { q: '', status: 'all', category: 'all', sort: 'recent' }, editingExpense: null };

  function load() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      state.data = raw ? normalize(JSON.parse(raw)) : emptyData();
    } catch (e) {
      console.warn('load failed', e);
      state.data = emptyData();
      state.storageOk = false;
    }
    try {
      var ui = JSON.parse(sessionStorage.getItem(UI_KEY) || 'null');
      if (ui && typeof ui === 'object') Object.assign(state.ui, ui);
    } catch (e) { /* ignore */ }
  }
  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.data));
      state.storageOk = true;
    } catch (e) {
      console.warn('save failed', e);
      state.storageOk = false;
      toast('저장하지 못했습니다. 브라우저 저장 공간이나 시크릿 모드 여부를 확인하세요.');
    }
  }
  function saveUi() { try { sessionStorage.setItem(UI_KEY, JSON.stringify(state.ui)); } catch (e) { /* ignore */ } }

  // ---------- 계산 ----------
  function itemCost(it) { return num(it.buyPrice) + num(it.buyExtra); }
  function itemProfit(it) { return it.status === 'sold' ? num(it.sellPrice) - num(it.sellExtra) - itemCost(it) : null; }
  function calcStats(items) {
    var s = { stockCount: 0, stockCost: 0, personalCount: 0, soldCount: 0, profit: 0, soldRevenue: 0, soldCost: 0 };
    items.forEach(function (it) {
      if (it.status === 'sold') {
        s.soldCount++;
        s.profit += itemProfit(it);
        s.soldRevenue += num(it.sellPrice);
        s.soldCost += itemCost(it);
      } else {
        s.stockCount++;
        s.stockCost += itemCost(it);
        if (it.personal) s.personalCount++;
      }
    });
    s.net = s.stockCost - s.profit; // 체감가(순보유금액)
    return s;
  }
  function expenseTotal(list) { return list.reduce(function (a, e) { return a + num(e.amount); }, 0); }

  // ---------- 토스트 / 모달 ----------
  var toastTimer = null;
  function toast(msg, opts) {
    opts = opts || {};
    var el = $('#toast');
    el.textContent = msg;
    el.className = 'show' + (opts.onClick ? ' action' : '');
    el.onclick = opts.onClick || null;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = ''; el.onclick = null; }, opts.duration || 2600);
  }
  function modal(o) {
    return new Promise(function (resolve) {
      var root = $('#modal-root');
      var actions = (o.actions || [{ label: '확인', value: true, kind: 'primary' }]).map(function (a, i) {
        return '<button type="button" class="btn ' + (a.kind || '') + '" data-i="' + i + '">' + esc(a.label) + '</button>';
      }).join('');
      root.innerHTML = '<div class="modal-bg"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
        '<h3 id="modal-title">' + esc(o.title || '') + '</h3>' +
        '<div class="body">' + (o.html || esc(o.body || '')) + '</div>' +
        '<div class="actions">' + actions + '</div></div></div>';
      function close(v) { root.innerHTML = ''; resolve(v); }
      $$('.modal .actions button', root).forEach(function (b) {
        b.addEventListener('click', function () { close((o.actions || [{ value: true }])[Number(b.dataset.i)].value); });
      });
      $('.modal-bg', root).addEventListener('click', function (e) { if (e.target === e.currentTarget && o.dismissible !== false) close(o.dismissValue); });
      var first = $('.modal .actions button', root);
      if (first) first.focus();
    });
  }
  function confirmModal(title, body, okLabel, danger) {
    return modal({ title: title, body: body, actions: [
      { label: '취소', value: false },
      { label: okLabel || '확인', value: true, kind: danger ? 'danger' : 'primary' }
    ], dismissValue: false });
  }

  // ---------- 클립보드 / 공유 ----------
  function copyText(text) {
    function legacy() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text; ta.setAttribute('readonly', '');
        ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select(); ta.setSelectionRange(0, text.length);
        var ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch (e) { return false; }
    }
    if (navigator.clipboard && navigator.clipboard.writeText && env.secure) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacy(); });
    }
    return Promise.resolve(legacy());
  }
  var SHARE_TEXT = '중고거래 장부 — 매입·판매·수익을 기록하는 무료 웹앱. 링크를 열면 바로 쓸 수 있어요.';
  function copyAppLink() {
    var url = appUrl();
    return copyText(url).then(function (ok) {
      toast(ok ? '앱 링크를 복사했습니다. 카카오톡 등에 붙여넣으세요.' : '복사에 실패했습니다. 주소를 길게 눌러 직접 복사하세요.');
      return ok;
    });
  }
  function shareApp() {
    var url = appUrl();
    // 공유 내용은 앱 주소와 소개 문구뿐입니다. 장부 데이터는 포함되지 않습니다.
    if (navigator.share) {
      return navigator.share({ title: APP_NAME, text: SHARE_TEXT, url: url }).then(function () {
        toast('공유창을 열었습니다.');
      }, function (err) {
        if (err && err.name === 'AbortError') return; // 사용자가 취소
        return copyAppLink();
      });
    }
    return copyAppLink();
  }

  // ---------- 파일 ----------
  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename; a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 4000);
  }
  function backupPayload() {
    return { app: 'resale-ledger', version: 1, exportedAt: nowIso(), items: state.data.items, expenses: state.data.expenses };
  }
  function backupFilename() { return '중고거래장부_백업_' + stamp() + '.json'; }
  function backupJson() {
    var text = JSON.stringify(backupPayload(), null, 2);
    downloadBlob(new Blob([text], { type: 'application/json' }), backupFilename());
    state.data.settings.lastBackupAt = nowIso();
    save();
    toast('백업 파일을 저장했습니다.');
    render();
  }
  function canShareFiles() {
    try {
      if (!navigator.share || !navigator.canShare) return false;
      var f = new File(['{}'], 'test.json', { type: 'application/json' });
      return navigator.canShare({ files: [f] });
    } catch (e) { return false; }
  }
  function shareBackup() {
    return confirmModal('백업 파일 보내기', '이 파일에는 내 장부 내용(매입가·판매가·수익·메모)이 모두 들어 있습니다. 내 다른 기기로 옮길 때만 사용하고, 다른 사람에게는 보내지 마세요.', '내 다른 기기로 보내기').then(function (ok) {
      if (!ok) return;
      var file = new File([JSON.stringify(backupPayload(), null, 2)], backupFilename(), { type: 'application/json' });
      return navigator.share({ files: [file], title: '중고거래 장부 백업' }).then(function () {
        state.data.settings.lastBackupAt = nowIso();
        save(); render();
      }, function (err) {
        if (err && err.name === 'AbortError') return;
        toast('파일 공유가 안 되어 다운로드로 대신합니다.');
        backupJson();
      });
    });
  }
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function toCsv(rows) { return '\uFEFF' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n'; }
  function exportItemsCsv() {
    var head = ['분류', '모델명', '상세', '상태', '실사용', '매입일', '매입가', '매입처', '매입 부대비용', '총 원가', '판매일', '판매가', '판매처', '판매 부대비용', '확정수익', '메모', '등록일시', '수정일시', 'ID'];
    var rows = [head].concat(sortItems(state.data.items.slice(), 'buyDate').reverse().map(function (it) {
      var p = itemProfit(it);
      return [CAT[it.category], it.name, it.spec, it.status === 'sold' ? '판매완료' : '보유', it.personal ? 'Y' : '', it.buyDate, it.buyPrice, it.buyFrom, it.buyExtra, itemCost(it),
        it.sellDate, it.status === 'sold' ? it.sellPrice : '', it.sellTo, it.status === 'sold' ? it.sellExtra : '', p == null ? '' : p, it.memo, it.createdAt, it.updatedAt, it.id];
    }));
    downloadBlob(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }), '중고거래장부_거래_' + stamp() + '.csv');
    toast('거래 내역 CSV를 저장했습니다.');
  }
  function exportExpensesCsv() {
    var head = ['날짜', '항목', '금액', '메모', 'ID'];
    var rows = [head].concat(state.data.expenses.slice().sort(function (a, b) { return (a.date || '').localeCompare(b.date || ''); }).map(function (e) {
      return [e.date, e.name, e.amount, e.memo, e.id];
    }));
    downloadBlob(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }), '중고거래장부_기타지출_' + stamp() + '.csv');
    toast('기타 지출 CSV를 저장했습니다.');
  }
  function readFileText(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result)); };
      r.onerror = function () { reject(r.error); };
      r.readAsText(file, 'utf-8');
    });
  }
  function restoreFromFile(file) {
    if (!file) return;
    readFileText(file).then(function (text) {
      var d;
      try { d = JSON.parse(text); } catch (e) { throw new Error('JSON 형식이 아닙니다.'); }
      if (!d || typeof d !== 'object' || (!Array.isArray(d.items) && !Array.isArray(d.expenses))) throw new Error('이 앱의 백업 파일이 아닙니다.');
      if (d.app && d.app !== 'resale-ledger') throw new Error('다른 앱의 파일입니다.');
      var incoming = normalize(d);
      var cur = state.data;
      var html = '<p>백업 파일: <strong>' + esc(file.name) + '</strong></p>' +
        '<p>파일 내용: 거래 <strong>' + incoming.items.length + '건</strong>, 기타 지출 <strong>' + incoming.expenses.length + '건</strong>' +
        (d.exportedAt ? ' <span class="muted small">(' + esc(fmtDateTime(d.exportedAt)) + ' 백업)</span>' : '') + '</p>' +
        '<p>현재 장부: 거래 ' + cur.items.length + '건, 기타 지출 ' + cur.expenses.length + '건</p>' +
        '<p class="muted small">덮어쓰기: 현재 장부를 지우고 파일 내용으로 바꿉니다.<br>병합: 같은 항목(ID)은 더 최근에 수정된 쪽을 남기고, 나머지는 모두 합칩니다.</p>';
      return modal({ title: '백업 복원', html: html, actions: [
        { label: '취소', value: 'cancel' },
        { label: '병합', value: 'merge' },
        { label: '덮어쓰기', value: 'replace', kind: 'danger' }
      ], dismissValue: 'cancel' }).then(function (mode) {
        if (mode === 'cancel') return;
        if (mode === 'replace') {
          state.data.items = incoming.items;
          state.data.expenses = incoming.expenses;
        } else {
          state.data.items = mergeById(state.data.items, incoming.items);
          state.data.expenses = mergeById(state.data.expenses, incoming.expenses);
        }
        save();
        toast(mode === 'replace' ? '백업 파일로 덮어썼습니다.' : '백업 파일을 병합했습니다.');
        location.hash = '#/ledger';
        render();
      });
    }).catch(function (e) {
      modal({ title: '복원 실패', body: (e && e.message) || '파일을 읽을 수 없습니다.' });
    });
  }
  function mergeById(cur, inc) {
    var map = {};
    cur.forEach(function (x) { map[x.id] = x; });
    inc.forEach(function (x) {
      var old = map[x.id];
      if (!old || String(x.updatedAt || '') >= String(old.updatedAt || '')) map[x.id] = x;
    });
    return Object.keys(map).map(function (k) { return map[k]; });
  }

  // ---------- 라우터 ----------
  var routes = { ledger: renderLedger, add: renderForm, edit: renderForm, summary: renderSummary, expenses: renderExpenses, settings: renderSettings };
  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '');
    var parts = h.split('/');
    var name = routes[parts[0]] ? parts[0] : 'ledger';
    return { name: name, params: parts.slice(1) };
  }
  var lastRoute = '';
  function render() {
    var r = parseHash();
    var view = $('#view');
    var key = r.name + '/' + r.params.join('/');
    var html = routes[r.name](r.params);
    if (html === false) return; // 리다이렉트됨
    view.innerHTML = html;
    if (key !== lastRoute) { window.scrollTo(0, 0); }
    lastRoute = key;
    $$('.tabbar a').forEach(function (a) {
      var tab = a.dataset.tab;
      var active = tab === r.name || (tab === 'add' && r.name === 'edit');
      a.classList.toggle('active', active);
      if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    bindView(r);
    $('#storage-badge').textContent = state.storageOk ? '이 기기에만 저장' : '저장 안 됨';
  }

  // ---------- 화면: 장부 목록 ----------
  function sortItems(list, sort) {
    var by = {
      recent: function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); },
      buyDate: function (a, b) { return String(b.buyDate).localeCompare(String(a.buyDate)) || String(b.createdAt).localeCompare(String(a.createdAt)); },
      sellDate: function (a, b) { return String(b.sellDate).localeCompare(String(a.sellDate)) || String(b.buyDate).localeCompare(String(a.buyDate)); },
      profit: function (a, b) { return num(itemProfit(b)) - num(itemProfit(a)); },
      name: function (a, b) { return a.name.localeCompare(b.name, 'ko'); }
    };
    return list.sort(by[sort] || by.recent);
  }
  function filteredItems() {
    var q = state.ui.q.trim().toLowerCase();
    var list = state.data.items.filter(function (it) {
      if (state.ui.status !== 'all' && it.status !== state.ui.status) return false;
      if (state.ui.category !== 'all' && it.category !== state.ui.category) return false;
      if (q) {
        var hay = [it.name, it.spec, it.memo, it.buyFrom, it.sellTo, CAT[it.category]].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    return sortItems(list, state.ui.sort);
  }
  function itemCard(it) {
    var p = itemProfit(it);
    var badges = '<span class="badge cat">' + esc(CAT[it.category]) + '</span>' +
      (it.status === 'sold' ? '<span class="badge sold">판매완료</span>' : '<span class="badge stock">보유</span>') +
      (it.personal && it.status !== 'sold' ? '<span class="badge personal">실사용</span>' : '');
    var right = it.status === 'sold'
      ? '<div><div class="k">판매 ' + esc(fmtDate(it.sellDate)) + '</div><div class="v">' + fmtWon(it.sellPrice) + '</div></div>' +
        '<div style="text-align:right"><div class="k">확정수익</div><div class="profit ' + (p >= 0 ? 'good' : 'bad') + '">' + fmtSigned(p) + '</div></div>'
      : '<div style="text-align:right"><div class="k">총 원가</div><div class="v">' + fmtWon(itemCost(it)) + '</div></div>';
    return '<button type="button" class="item" data-id="' + esc(it.id) + '" aria-label="' + esc(it.name) + ' 수정">' +
      '<div class="t"><div><div class="name">' + esc(it.name) + '</div>' + (it.spec ? '<div class="spec">' + esc(it.spec) + '</div>' : '') + '</div><div class="badges">' + badges + '</div></div>' +
      '<div class="meta"><div><div class="k">매입 ' + esc(fmtDate(it.buyDate)) + (it.buyFrom ? ' · ' + esc(it.buyFrom) : '') + '</div><div class="v">' + fmtWon(it.buyPrice) + (it.buyExtra ? ' <span class="muted tiny">+' + fmtNum(it.buyExtra) + '</span>' : '') + '</div></div>' + right + '</div>' +
      '</button>';
  }
  function renderLedger() {
    var all = state.data.items;
    var s = calcStats(all);
    var list = filteredItems();
    var chips = [{ id: 'all', label: '전체' }, { id: 'stock', label: '보유' }, { id: 'sold', label: '판매완료' }].map(function (c) {
      return '<button type="button" class="chip' + (state.ui.status === c.id ? ' on' : '') + '" data-status="' + c.id + '">' + c.label + '</button>';
    }).join('');
    var catOpts = '<option value="all">모든 분류</option>' + CATEGORIES.map(function (c) { return '<option value="' + c.id + '"' + (state.ui.category === c.id ? ' selected' : '') + '>' + c.label + '</option>'; }).join('');
    var sortOpts = [['recent', '최근 수정순'], ['buyDate', '매입일순'], ['sellDate', '판매일순'], ['profit', '수익 높은순'], ['name', '이름순']].map(function (o) {
      return '<option value="' + o[0] + '"' + (state.ui.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
    }).join('');
    var html = '';
    if (!all.length) {
      html += '<div class="notice info"><strong>처음 오셨군요.</strong> 장부는 이 기기의 이 브라우저(' + esc(browserName()) + ')에만 저장되고, 다른 기기와 자동으로 동기화되지 않습니다. 다른 기기에서 쓰려면 설정의 백업 파일을 옮겨 복원하세요.</div>';
    }
    html += '<div class="stats">' +
      '<div class="stat"><div class="k">누적 순확정수익</div><div class="v ' + (s.profit >= 0 ? 'good' : 'bad') + '">' + fmtSigned(s.profit) + '</div><div class="s">판매 ' + s.soldCount + '건</div></div>' +
      '<div class="stat"><div class="k">보유 재고 원가</div><div class="v">' + fmtWon(s.stockCost) + '</div><div class="s">보유 ' + s.stockCount + '대' + (s.personalCount ? ' (실사용 ' + s.personalCount + ')' : '') + '</div></div>' +
      '<div class="stat"><div class="k">체감가(순보유)</div><div class="v">' + fmtWon(s.net) + '</div><div class="s">원가 − 누적수익</div></div>' +
      '</div>';
    html += '<div class="search">' +
      '<input type="search" id="q" placeholder="모델명·상세·메모·거래처 검색" value="' + esc(state.ui.q) + '" autocomplete="off">' +
      '<div class="chips">' + chips + '</div>' +
      '<div class="filters"><select id="f-cat" aria-label="분류">' + catOpts + '</select><select id="f-sort" aria-label="정렬">' + sortOpts + '</select></div>' +
      '</div>';
    if (!all.length) {
      html += '<div class="empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>' +
        '<h3>아직 기록이 없습니다</h3><p>아래 <strong>추가</strong> 탭에서 첫 거래를 등록해 보세요.</p><a class="btn primary" href="#/add">첫 거래 추가</a></div>';
    } else if (!list.length) {
      html += '<div class="empty"><h3>조건에 맞는 기록이 없습니다</h3><p>검색어나 필터를 바꿔 보세요.</p></div>';
    } else {
      html += '<div class="muted small" style="margin:0 4px 8px">' + list.length + '건 표시</div>';
      html += list.map(itemCard).join('');
    }
    return html;
  }
  function bindLedger() {
    var q = $('#q');
    if (q) {
      q.addEventListener('input', function () {
        state.ui.q = q.value; saveUi();
        // 전체 재렌더 후 검색창 포커스 복원
        var pos = q.selectionStart;
        render();
        var nq = $('#q'); if (nq) { nq.focus(); try { nq.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } }
      });
    }
    $$('.chip[data-status]').forEach(function (b) {
      b.addEventListener('click', function () { state.ui.status = b.dataset.status; saveUi(); render(); });
    });
    var fc = $('#f-cat'); if (fc) fc.addEventListener('change', function () { state.ui.category = fc.value; saveUi(); render(); });
    var fs = $('#f-sort'); if (fs) fs.addEventListener('change', function () { state.ui.sort = fs.value; saveUi(); render(); });
    $$('.item[data-id]').forEach(function (b) {
      b.addEventListener('click', function () { location.hash = '#/edit/' + b.dataset.id; });
    });
  }

  // ---------- 화면: 추가/수정 ----------
  function findItem(id) { for (var i = 0; i < state.data.items.length; i++) if (state.data.items[i].id === id) return state.data.items[i]; return null; }
  function renderForm(params) {
    var editing = parseHash().name === 'edit';
    var it = editing ? findItem(params[0]) : null;
    if (editing && !it) { location.replace('#/ledger'); return false; }
    var v = it || normalizeItem({ buyDate: todayStr(), category: 'phone' });
    var catOpts = CATEGORIES.map(function (c) { return '<option value="' + c.id + '"' + (v.category === c.id ? ' selected' : '') + '>' + c.label + '</option>'; }).join('');
    var money = function (name, val) { return '<input type="text" class="money" inputmode="numeric" autocomplete="off" name="' + name + '" value="' + (val ? fmtNum(val) : '') + '" placeholder="0">'; };
    return '<form id="item-form" novalidate>' +
      '<div class="card"><h2>' + (editing ? '거래 수정' : '거래 추가') + '</h2>' +
      '<div class="field-row"><div class="field"><label>분류 <span class="req">*</span></label><select name="category">' + catOpts + '</select></div>' +
      '<div class="field"><label>상태</label><div class="seg" id="seg-status"><button type="button" data-v="stock" class="' + (v.status === 'stock' ? 'on' : '') + '">보유</button><button type="button" data-v="sold" class="' + (v.status === 'sold' ? 'on' : '') + '">판매완료</button></div><input type="hidden" name="status" value="' + v.status + '"></div></div>' +
      '<div class="field"><label>모델명 <span class="req">*</span></label><input type="text" name="name" value="' + esc(v.name) + '" placeholder="예: 갤럭시 S26 울트라" autocomplete="off" required></div>' +
      '<div class="field"><label>상세</label><input type="text" name="spec" value="' + esc(v.spec) + '" placeholder="예: 256GB 화이트, 자급제, 미개봉" autocomplete="off"></div>' +
      '<div class="field" id="personal-wrap"' + (v.status === 'sold' ? ' hidden' : '') + '><label class="check"><input type="checkbox" name="personal"' + (v.personal ? ' checked' : '') + '> 내가 실사용 중인 기기</label></div>' +
      '</div>' +
      '<div class="card"><h2>매입</h2>' +
      '<div class="field-row"><div class="field"><label>매입일</label><input type="date" name="buyDate" value="' + esc(v.buyDate) + '"></div>' +
      '<div class="field"><label>매입가 <span class="req">*</span></label>' + money('buyPrice', v.buyPrice) + '</div></div>' +
      '<div class="field-row"><div class="field"><label>매입처</label><input type="text" name="buyFrom" value="' + esc(v.buyFrom) + '" placeholder="예: 당근, 번개장터, 오프라인" autocomplete="off"></div>' +
      '<div class="field"><label>매입 부대비용</label>' + money('buyExtra', v.buyExtra) + '<div class="hint">배송비·수수료 등</div></div></div>' +
      '</div>' +
      '<div class="card" id="sell-card"' + (v.status === 'sold' ? '' : ' hidden') + '><h2>판매</h2>' +
      '<div class="field-row"><div class="field"><label>판매일</label><input type="date" name="sellDate" value="' + esc(v.sellDate) + '"></div>' +
      '<div class="field"><label>판매가 <span class="req">*</span></label>' + money('sellPrice', v.sellPrice) + '</div></div>' +
      '<div class="field-row"><div class="field"><label>판매처</label><input type="text" name="sellTo" value="' + esc(v.sellTo) + '" placeholder="예: 당근, 번개장터" autocomplete="off"></div>' +
      '<div class="field"><label>판매 부대비용</label>' + money('sellExtra', v.sellExtra) + '<div class="hint">플랫폼 수수료·배송비 등</div></div></div>' +
      '</div>' +
      '<div class="card"><div class="field"><label>메모</label><textarea name="memo" placeholder="일련번호 끝자리, 구성품, 특이사항 등">' + esc(v.memo) + '</textarea></div>' +
      '<div class="calc" id="calc"></div></div>' +
      '<div class="btn-stack">' +
      '<button type="submit" class="btn primary block">' + (editing ? '수정 내용 저장' : '장부에 추가') + '</button>' +
      (editing ? '<button type="button" class="btn danger block" id="btn-delete">이 거래 삭제</button>' : '') +
      '<a class="btn ghost block" href="#/ledger">취소</a>' +
      '</div>' +
      '</form>';
  }
  function bindForm(r) {
    var form = $('#item-form');
    if (!form) return;
    var editing = r.name === 'edit';
    var id = editing ? r.params[0] : null;
    function values() {
      var f = form.elements;
      return {
        category: f.category.value,
        status: f.status.value,
        name: f.name.value,
        spec: f.spec.value,
        personal: f.personal.checked,
        buyDate: f.buyDate.value,
        buyPrice: parseMoney(f.buyPrice.value),
        buyFrom: f.buyFrom.value,
        buyExtra: parseMoney(f.buyExtra.value),
        sellDate: f.sellDate.value,
        sellPrice: parseMoney(f.sellPrice.value),
        sellTo: f.sellTo.value,
        sellExtra: parseMoney(f.sellExtra.value),
        memo: f.memo.value
      };
    }
    function updateCalc() {
      var v = values();
      var cost = v.buyPrice + v.buyExtra;
      var html = '<div><span>총 원가 (매입가 + 부대비용)</span><span>' + fmtWon(cost) + '</span></div>';
      if (v.status === 'sold') {
        var p = v.sellPrice - v.sellExtra - cost;
        html += '<div><span>판매 실수령 (판매가 − 부대비용)</span><span>' + fmtWon(v.sellPrice - v.sellExtra) + '</span></div>' +
          '<div class="total"><span>확정수익</span><span class="' + (p >= 0 ? 'good' : 'bad') + '">' + fmtSigned(p) + '</span></div>';
      } else {
        html += '<div class="total"><span>상태</span><span>보유 중 (재고 원가에 포함)</span></div>';
      }
      $('#calc').innerHTML = html;
    }
    $$('#seg-status button').forEach(function (b) {
      b.addEventListener('click', function () {
        $$('#seg-status button').forEach(function (x) { x.classList.toggle('on', x === b); });
        form.elements.status.value = b.dataset.v;
        var sold = b.dataset.v === 'sold';
        $('#sell-card').hidden = !sold;
        $('#personal-wrap').hidden = sold;
        if (sold && !form.elements.sellDate.value) form.elements.sellDate.value = todayStr();
        updateCalc();
      });
    });
    form.addEventListener('input', updateCalc);
    updateCalc();
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = values();
      if (!v.name.trim()) { toast('모델명을 입력하세요.'); form.elements.name.focus(); return; }
      if (!form.elements.buyPrice.value.trim()) { toast('매입가를 입력하세요.'); form.elements.buyPrice.focus(); return; }
      if (v.status === 'sold' && !form.elements.sellPrice.value.trim()) { toast('판매가를 입력하세요.'); form.elements.sellPrice.focus(); return; }
      if (v.status === 'sold') v.personal = false;
      var now = nowIso();
      if (editing) {
        var it = findItem(id);
        if (!it) { toast('항목을 찾을 수 없습니다.'); location.hash = '#/ledger'; return; }
        Object.assign(it, normalizeItem(Object.assign({}, it, v, { updatedAt: now })));
        save();
        toast('수정했습니다.');
      } else {
        state.data.items.push(normalizeItem(Object.assign(v, { id: uid(), createdAt: now, updatedAt: now })));
        save();
        toast('장부에 추가했습니다.');
      }
      location.hash = '#/ledger';
    });
    var del = $('#btn-delete');
    if (del) del.addEventListener('click', function () {
      var it = findItem(id);
      confirmModal('거래 삭제', '"' + (it ? it.name : '') + '" 기록을 삭제할까요? 되돌릴 수 없습니다.', '삭제', true).then(function (ok) {
        if (!ok) return;
        state.data.items = state.data.items.filter(function (x) { return x.id !== id; });
        save();
        toast('삭제했습니다.');
        location.hash = '#/ledger';
      });
    });
    var first = form.elements.name;
    if (!editing && first && !env.ios) setTimeout(function () { first.focus(); }, 50);
  }

  // ---------- 화면: 요약 ----------
  function renderSummary() {
    var items = state.data.items;
    var s = calcStats(items);
    var exp = expenseTotal(state.data.expenses);
    var html = '';
    html += '<div class="stats two">' +
      '<div class="stat wide"><div class="k">누적 순확정수익</div><div class="v ' + (s.profit >= 0 ? 'good' : 'bad') + '" style="font-size:22px">' + fmtSigned(s.profit) + '</div><div class="s">판매 ' + s.soldCount + '건 · 판매금 합계 ' + fmtWon(s.soldRevenue) + (s.soldCount ? ' · 건당 평균 ' + fmtSigned(s.profit / s.soldCount) : '') + '</div></div>' +
      '<div class="stat"><div class="k">보유 재고 원가</div><div class="v">' + fmtWon(s.stockCost) + '</div><div class="s">보유 ' + s.stockCount + '대' + (s.personalCount ? ' (실사용 ' + s.personalCount + ' 포함)' : '') + '</div></div>' +
      '<div class="stat"><div class="k">체감가(순보유금액)</div><div class="v">' + fmtWon(s.net) + '</div><div class="s">재고 원가 − 누적 수익</div></div>' +
      '<div class="stat"><div class="k">기타 지출 합계</div><div class="v">' + fmtWon(exp) + '</div><div class="s">기기 원가와 별도</div></div>' +
      '<div class="stat"><div class="k">지출 반영 순수익</div><div class="v ' + (s.profit - exp >= 0 ? 'good' : 'bad') + '">' + fmtSigned(s.profit - exp) + '</div><div class="s">누적 수익 − 기타 지출</div></div>' +
      '</div>';
    // 분류별
    var rows = CATEGORIES.map(function (c) {
      var cs = calcStats(items.filter(function (it) { return it.category === c.id; }));
      if (!cs.stockCount && !cs.soldCount) return '';
      return '<tr><td>' + c.label + '</td><td>' + cs.stockCount + '</td><td>' + fmtNum(cs.stockCost) + '</td><td>' + cs.soldCount + '</td><td class="' + (cs.profit >= 0 ? 'good' : 'bad') + '">' + fmtSigned(cs.profit).replace('원', '') + '</td><td>' + fmtNum(cs.net) + '</td></tr>';
    }).join('');
    html += '<div class="card"><h2>분류별 <small>단위: 원</small></h2>' + (rows ?
      '<div class="table-wrap"><table class="table"><thead><tr><th>분류</th><th>보유</th><th>재고 원가</th><th>판매</th><th>확정수익</th><th>체감가</th></tr></thead><tbody>' + rows + '</tbody>' +
      '<tfoot><tr><td>합계</td><td>' + s.stockCount + '</td><td>' + fmtNum(s.stockCost) + '</td><td>' + s.soldCount + '</td><td class="' + (s.profit >= 0 ? 'good' : 'bad') + '">' + fmtSigned(s.profit).replace('원', '') + '</td><td>' + fmtNum(s.net) + '</td></tr></tfoot></table></div>'
      : '<p class="muted small">아직 기록이 없습니다.</p>') + '</div>';
    // 월별
    var months = {};
    items.forEach(function (it) {
      var bm = monthOf(it.buyDate);
      if (bm) { months[bm] = months[bm] || { buyN: 0, buy: 0, sellN: 0, sell: 0, profit: 0 }; months[bm].buyN++; months[bm].buy += itemCost(it); }
      if (it.status === 'sold') {
        var sm = monthOf(it.sellDate);
        if (sm) { months[sm] = months[sm] || { buyN: 0, buy: 0, sellN: 0, sell: 0, profit: 0 }; months[sm].sellN++; months[sm].sell += num(it.sellPrice); months[sm].profit += itemProfit(it); }
      }
    });
    state.data.expenses.forEach(function (e) {
      var m = monthOf(e.date);
      if (m) { months[m] = months[m] || { buyN: 0, buy: 0, sellN: 0, sell: 0, profit: 0 }; months[m].exp = (months[m].exp || 0) + num(e.amount); }
    });
    var keys = Object.keys(months).sort().reverse();
    var mrows = keys.map(function (k) {
      var m = months[k];
      return '<tr><td>' + k.replace('-', '.') + '</td><td>' + (m.buyN ? m.buyN + '건 / ' + fmtNum(m.buy) : '-') + '</td><td>' + (m.sellN ? m.sellN + '건 / ' + fmtNum(m.sell) : '-') + '</td><td class="' + (m.profit >= 0 ? 'good' : 'bad') + '">' + (m.sellN ? fmtSigned(m.profit).replace('원', '') : '-') + '</td><td>' + (m.exp ? fmtNum(m.exp) : '-') + '</td></tr>';
    }).join('');
    html += '<div class="card"><h2>월별 <small>단위: 원</small></h2>' + (keys.length ?
      '<div class="table-wrap"><table class="table"><thead><tr><th>월</th><th>매입 (건/원가)</th><th>판매 (건/판매금)</th><th>확정수익</th><th>기타 지출</th></tr></thead><tbody>' + mrows + '</tbody></table></div>' +
      '<p class="muted tiny" style="margin:8px 0 0">확정수익은 판매일 기준, 매입은 매입일 기준으로 집계합니다.</p>'
      : '<p class="muted small">아직 기록이 없습니다.</p>') + '</div>';
    return html;
  }

  // ---------- 화면: 기타 지출 ----------
  function renderExpenses() {
    var list = state.data.expenses.slice().sort(function (a, b) { return String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)); });
    var ed = state.editingExpense ? state.data.expenses.filter(function (e) { return e.id === state.editingExpense; })[0] : null;
    var v = ed || { date: todayStr(), name: '', amount: 0, memo: '' };
    var html = '<div class="notice info small">기기 원가와 섞이지 않는 비용을 따로 적는 곳입니다. 예: 보험료(삼성케어플러스 등), 소모품, 교통비. 요약의 "지출 반영 순수익"에만 반영됩니다.</div>';
    html += '<form id="exp-form" class="card" novalidate><h2>' + (ed ? '지출 수정' : '지출 추가') + '</h2>' +
      '<div class="field-row"><div class="field"><label>날짜</label><input type="date" name="date" value="' + esc(v.date) + '"></div>' +
      '<div class="field"><label>금액 <span class="req">*</span></label><input type="text" class="money" inputmode="numeric" name="amount" value="' + (v.amount ? fmtNum(v.amount) : '') + '" placeholder="0" autocomplete="off"></div></div>' +
      '<div class="field"><label>항목 <span class="req">*</span></label><input type="text" name="name" value="' + esc(v.name) + '" placeholder="예: 삼성케어플러스 9월" autocomplete="off"></div>' +
      '<div class="field"><label>메모</label><input type="text" name="memo" value="' + esc(v.memo) + '" autocomplete="off"></div>' +
      '<div class="btn-grid"><button type="submit" class="btn primary">' + (ed ? '저장' : '추가') + '</button>' + (ed ? '<button type="button" class="btn" id="exp-cancel">취소</button>' : '<button type="button" class="btn" id="exp-clear">지우기</button>') + '</div></form>';
    html += '<div class="card"><h2>지출 목록 <small>합계 ' + fmtWon(expenseTotal(list)) + ' · ' + list.length + '건</small></h2>';
    if (!list.length) html += '<p class="muted small">아직 기록이 없습니다.</p>';
    else html += list.map(function (e) {
      return '<div class="exp"><div class="d">' + esc(fmtDate(e.date)) + '</div><div class="n">' + esc(e.name) + (e.memo ? '<span class="m">' + esc(e.memo) + '</span>' : '') + '</div><div class="a">' + fmtWon(e.amount) + '</div>' +
        '<div class="acts"><button type="button" class="btn sm" data-edit="' + esc(e.id) + '">수정</button><button type="button" class="btn sm danger" data-del="' + esc(e.id) + '">삭제</button></div></div>';
    }).join('');
    html += '</div>';
    return html;
  }
  function bindExpenses() {
    var form = $('#exp-form');
    if (!form) return;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = form.elements;
      var v = { date: f.date.value, name: f.name.value.trim(), amount: parseMoney(f.amount.value), memo: f.memo.value };
      if (!v.name) { toast('항목을 입력하세요.'); f.name.focus(); return; }
      if (!f.amount.value.trim()) { toast('금액을 입력하세요.'); f.amount.focus(); return; }
      var now = nowIso();
      if (state.editingExpense) {
        var cur = state.data.expenses.filter(function (x) { return x.id === state.editingExpense; })[0];
        if (cur) Object.assign(cur, v, { updatedAt: now });
        state.editingExpense = null;
        toast('수정했습니다.');
      } else {
        state.data.expenses.push(normalizeExpense(Object.assign(v, { id: uid(), createdAt: now, updatedAt: now })));
        toast('지출을 추가했습니다.');
      }
      save(); render();
    });
    var cancel = $('#exp-cancel'); if (cancel) cancel.addEventListener('click', function () { state.editingExpense = null; render(); });
    var clear = $('#exp-clear'); if (clear) clear.addEventListener('click', function () { form.reset(); form.elements.date.value = todayStr(); });
    $$('[data-edit]').forEach(function (b) { b.addEventListener('click', function () { state.editingExpense = b.dataset.edit; render(); window.scrollTo(0, 0); }); });
    $$('[data-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        confirmModal('지출 삭제', '이 지출 기록을 삭제할까요?', '삭제', true).then(function (ok) {
          if (!ok) return;
          state.data.expenses = state.data.expenses.filter(function (x) { return x.id !== b.dataset.del; });
          if (state.editingExpense === b.dataset.del) state.editingExpense = null;
          save(); render(); toast('삭제했습니다.');
        });
      });
    });
  }

  // ---------- 화면: 설정 ----------
  var deferredInstall = null;
  function renderSettings() {
    var d = state.data;
    var url = appUrl();
    var est = state.storageEstimate;
    var html = '';
    html += '<div class="card"><h2>앱 링크 공유</h2>' +
      '<p class="small muted">아래 주소를 카카오톡 "나와의 채팅"이나 다른 사람에게 보내면, 받은 사람은 링크를 눌러 바로 이 앱을 쓸 수 있습니다. 공유되는 것은 <strong>앱 주소와 소개 문구뿐</strong>이며, 내 장부 내용은 포함되지 않습니다. 링크를 연 사람에게는 빈 장부가 열립니다.</p>' +
      '<div class="urlbox" id="app-url">' + esc(url) + '</div>' +
      '<div class="btn-grid"><button type="button" class="btn primary" id="btn-copy-link">앱 링크 복사</button><button type="button" class="btn" id="btn-share">공유하기</button></div>' +
      '<p class="tiny muted" style="margin:8px 0 0">공유하기는 지원되는 휴대폰에서 공유창을 엽니다. 지원되지 않으면 링크 복사로 대신합니다.</p>' +
      '</div>';
    html += '<div class="card"><h2>장부 데이터 안내</h2>' +
      '<div class="notice warn small" style="margin-bottom:10px"><strong>기기 간 자동 동기화는 없습니다.</strong> 장부는 지금 사용 중인 이 기기의 이 브라우저(' + esc(browserName()) + ')에만 저장됩니다. 같은 주소를 다른 기기나 다른 브라우저에서 열면 빈 장부가 보입니다.</div>' +
      '<div class="kv"><div class="k">저장 위치</div><div>' + esc(browserName()) + ' · 이 기기</div>' +
      '<div class="k">거래 기록</div><div>' + d.items.length + '건</div>' +
      '<div class="k">기타 지출</div><div>' + d.expenses.length + '건</div>' +
      '<div class="k">마지막 백업</div><div>' + esc(fmtDateTime(d.settings.lastBackupAt)) + '</div>' +
      (est ? '<div class="k">저장 공간</div><div>' + est + '</div>' : '') +
      '</div>' +
      (env.ios ? '<p class="tiny muted" style="margin:10px 0 0">아이폰은 Safari와 홈 화면에 추가한 앱의 저장 공간이 서로 다릅니다. 옮길 때는 백업 → 복원을 이용하세요.</p>' : '') +
      '</div>';
    html += '<div class="card"><h2>백업 · 복원</h2>' +
      '<p class="small muted">브라우저 데이터 삭제, 기기 변경, 앱 삭제에 대비해 <strong>백업 파일을 주기적으로 저장</strong>하세요. 백업 파일은 이 앱에서만 열리는 JSON 파일입니다.</p>' +
      '<div class="btn-stack">' +
      '<button type="button" class="btn primary" id="btn-backup">백업 파일 저장 (JSON)</button>' +
      (canShareFiles() ? '<button type="button" class="btn" id="btn-share-backup">백업 파일을 내 다른 기기로 보내기</button>' : '') +
      '<label class="btn" for="restore-file">백업 파일에서 복원</label><input type="file" id="restore-file" accept=".json,application/json" class="sr-only">' +
      '</div>' +
      '<div class="divider"></div>' +
      '<h2>엑셀용 내보내기 <small>CSV</small></h2>' +
      '<div class="btn-grid"><button type="button" class="btn" id="btn-csv-items">거래 내역 CSV</button><button type="button" class="btn" id="btn-csv-exp">기타 지출 CSV</button></div>' +
      '<p class="tiny muted" style="margin:8px 0 0">CSV는 엑셀·구글 시트에서 열 수 있지만, 이 앱으로 다시 불러오는 용도는 JSON 백업 파일을 사용하세요.</p>' +
      '</div>';
    // 홈 화면 추가(선택)
    var installHtml = '';
    if (!env.standalone) {
      if (deferredInstall) installHtml = '<button type="button" class="btn" id="btn-install">홈 화면에 추가</button>';
      else if (env.ios && !env.inApp) installHtml = '<p class="small muted">Safari 아래쪽 <strong>공유</strong> 버튼 → <strong>홈 화면에 추가</strong>를 누르면 앱처럼 열 수 있습니다.</p>';
      else if (env.android && !env.inApp) installHtml = '<p class="small muted">Chrome 오른쪽 위 <strong>⋮</strong> 메뉴 → <strong>홈 화면에 추가</strong>를 누르면 앱처럼 열 수 있습니다.</p>';
      else if (env.inApp) installHtml = '<p class="small muted">앱 내장 브라우저에서는 홈 화면 추가가 지원되지 않습니다. 필요하면 아래 "기본 브라우저로 열기"를 이용하세요.</p>';
      else installHtml = '<p class="small muted">브라우저의 "설치" 또는 "홈 화면에 추가" 메뉴를 이용할 수 있습니다.</p>';
    } else {
      installHtml = '<p class="small muted">홈 화면 앱으로 실행 중입니다.</p>';
    }
    html += '<div class="card"><h2>홈 화면에 추가 <small>선택 사항</small></h2>' +
      '<p class="small muted">설치하지 않아도 링크만으로 모든 기능을 쓸 수 있습니다. 자주 쓴다면 홈 화면에 추가해 앱처럼 열 수 있습니다.</p>' + installHtml +
      (env.inApp ? '<div class="btn-stack" style="margin-top:8px"><button type="button" class="btn" id="btn-open-external">기본 브라우저로 열기</button></div>' : '') +
      '</div>';
    html += '<div class="card"><h2>앱 정보</h2>' +
      '<div class="kv"><div class="k">이름</div><div>' + APP_NAME + '</div><div class="k">버전</div><div>' + APP_VERSION + '</div><div class="k">데이터 전송</div><div>없음 (외부 서버로 어떤 데이터도 보내지 않음)</div><div class="k">오프라인</div><div>' + (state.swReady ? '지원 (한 번 열어두면 인터넷 없이도 실행)' : '이 브라우저에서는 미지원 또는 준비 중') + '</div></div>' +
      '<div class="btn-stack" style="margin-top:12px"><button type="button" class="btn" id="btn-reload">최신 버전으로 새로고침</button><button type="button" class="btn danger" id="btn-wipe">이 기기의 장부 전체 삭제</button></div>' +
      '</div>';
    return html;
  }
  function bindSettings() {
    var on = function (sel, fn) { var el = $(sel); if (el) el.addEventListener('click', fn); };
    on('#btn-copy-link', copyAppLink);
    on('#btn-share', shareApp);
    on('#btn-backup', backupJson);
    on('#btn-share-backup', shareBackup);
    on('#btn-csv-items', exportItemsCsv);
    on('#btn-csv-exp', exportExpensesCsv);
    on('#btn-install', function () {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      deferredInstall.userChoice.then(function () { deferredInstall = null; render(); });
    });
    on('#btn-open-external', openExternal);
    on('#btn-reload', function () { location.reload(); });
    on('#btn-wipe', function () {
      modal({ title: '장부 전체 삭제', html: '<p>이 기기·브라우저에 저장된 거래 <strong>' + state.data.items.length + '건</strong>과 기타 지출 <strong>' + state.data.expenses.length + '건</strong>을 모두 지웁니다.</p><p class="bad"><strong>되돌릴 수 없습니다.</strong> 먼저 백업 파일을 저장했는지 확인하세요.</p>',
        actions: [{ label: '취소', value: false }, { label: '모두 삭제', value: true, kind: 'danger' }], dismissValue: false }).then(function (ok) {
        if (!ok) return;
        state.data = emptyData();
        save();
        toast('장부를 모두 삭제했습니다.');
        render();
      });
    });
    var rf = $('#restore-file');
    if (rf) rf.addEventListener('change', function () { var f = rf.files && rf.files[0]; rf.value = ''; restoreFromFile(f); });
    if (navigator.storage && navigator.storage.estimate && !state.storageEstimate) {
      navigator.storage.estimate().then(function (e) {
        if (e && e.usage != null) {
          var kb = Math.round(e.usage / 1024);
          state.storageEstimate = (kb < 1024 ? kb + ' KB' : (kb / 1024).toFixed(1) + ' MB') + ' 사용';
          if (parseHash().name === 'settings') render();
        }
      }).catch(function () { /* ignore */ });
    }
  }

  // ---------- 인앱 브라우저 안내 ----------
  function openExternal() {
    var url = appUrl();
    if (env.kakao) {
      // 카카오톡 내장 브라우저에서 기본 브라우저로 열기
      location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(url);
      setTimeout(function () {
        modal({ title: '기본 브라우저에서 열기', html: '<p>자동으로 열리지 않으면 아래 방법으로 여세요.</p><ul class="list-plain">' +
          (env.android ? '<li>카카오톡 화면 오른쪽 위/아래 <strong>⋮</strong> 또는 <strong>공유</strong> 버튼 → <strong>다른 브라우저로 열기</strong></li>' : '') +
          (env.ios ? '<li>화면 아래 <strong>공유(□↑)</strong> 또는 <strong>⋯</strong> 버튼 → <strong>Safari로 열기</strong></li>' : '') +
          '<li>또는 "앱 링크 복사"로 주소를 복사해 Chrome·Safari 주소창에 붙여넣기</li></ul>' });
      }, 1200);
      return;
    }
    if (env.android) {
      var u = new URL(url);
      location.href = 'intent://' + u.host + u.pathname + '#Intent;scheme=https;action=android.intent.action.VIEW;end';
      return;
    }
    modal({ title: '기본 브라우저에서 열기', body: '화면의 공유 또는 메뉴 버튼에서 "Safari로 열기" 또는 "브라우저에서 열기"를 선택하세요. 또는 "앱 링크 복사"로 주소를 복사해 브라우저 주소창에 붙여넣으세요.' });
  }
  function showInAppBanner() {
    var el = $('#inapp-banner');
    if (!env.inApp) { el.hidden = true; return; }
    var dismissed = false;
    try { dismissed = sessionStorage.getItem('resale-ledger:banner') === '1'; } catch (e) { /* ignore */ }
    if (dismissed) { el.hidden = true; return; }
    var who = env.kakao ? '카카오톡' : '앱';
    el.innerHTML = '<strong>' + who + ' 안에서 열렸습니다.</strong> 여기서도 바로 사용할 수 있지만, 장부가 ' + who + ' 내장 브라우저에 따로 저장되고 백업 파일 저장이 안 될 수 있습니다. 계속 쓰려면 Chrome·Safari에서 여는 것을 권장합니다.' +
      '<div class="row"><button type="button" class="btn sm primary" id="banner-open">기본 브라우저로 열기</button><button type="button" class="btn sm" id="banner-copy">링크 복사</button><button type="button" class="btn sm ghost" id="banner-close">닫기</button></div>';
    el.hidden = false;
    $('#banner-open').addEventListener('click', openExternal);
    $('#banner-copy').addEventListener('click', copyAppLink);
    $('#banner-close').addEventListener('click', function () { el.hidden = true; try { sessionStorage.setItem('resale-ledger:banner', '1'); } catch (e) { /* ignore */ } });
  }

  // ---------- 금액 입력 자동 콤마 ----------
  document.addEventListener('input', function (e) {
    var el = e.target;
    if (!(el instanceof HTMLInputElement) || !el.classList.contains('money')) return;
    var raw = el.value;
    var caret = el.selectionStart || raw.length;
    var digitsBefore = raw.slice(0, caret).replace(/[^0-9]/g, '').length;
    var digits = raw.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
    var formatted = digits ? Number(digits).toLocaleString('ko-KR') : '';
    if (formatted !== raw) {
      el.value = formatted;
      var pos = 0, seen = 0;
      while (pos < formatted.length && seen < digitsBefore) { if (/[0-9]/.test(formatted[pos])) seen++; pos++; }
      try { el.setSelectionRange(pos, pos); } catch (err) { /* ignore */ }
    }
  });

  // ---------- 바인딩 ----------
  function bindView(r) {
    if (r.name === 'ledger') bindLedger();
    else if (r.name === 'add' || r.name === 'edit') bindForm(r);
    else if (r.name === 'expenses') bindExpenses();
    else if (r.name === 'settings') bindSettings();
  }

  // ---------- PWA ----------
  function setupPwa() {
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredInstall = e;
      if (parseHash().name === 'settings') render();
    });
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
    var wantReload = false, refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!wantReload || refreshing) return;
      refreshing = true;
      location.reload();
    });
    function askUpdate(worker) {
      toast('새 버전이 있습니다. 여기를 눌러 업데이트', { duration: 8000, onClick: function () { wantReload = true; worker.postMessage({ type: 'SKIP_WAITING' }); } });
    }
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      state.swReady = true;
      function watch(worker) {
        if (!worker) return;
        worker.addEventListener('statechange', function () {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) askUpdate(worker);
        });
      }
      if (reg.waiting && navigator.serviceWorker.controller) askUpdate(reg.waiting);
      reg.addEventListener('updatefound', function () { watch(reg.installing); });
    }).catch(function (e) { console.warn('SW 등록 실패', e); });
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(function () { /* ignore */ });
    }
  }

  // ---------- 시작 ----------
  load();
  showInAppBanner();
  window.addEventListener('hashchange', render);
  render();
  setupPwa();

  // 디버깅/검증용 (개인정보 없음)
  window.__ledger = { version: APP_VERSION, appUrl: appUrl, stats: function () { return calcStats(state.data.items); }, count: function () { return { items: state.data.items.length, expenses: state.data.expenses.length }; } };
})();
