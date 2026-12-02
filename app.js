/* 중고거래 장부 — app.js
 * 정적 웹앱. 장부는 이 브라우저의 localStorage에 저장됩니다.
 * 선택 사항인 "기기 간 동기화"를 켜면 사용자가 지정한 GitHub 비공개 저장소에만 장부 파일을 올리고 내려받습니다.
 * 그 밖의 외부 서버로는 어떤 데이터도 전송하지 않습니다.
 */
(function () {
  'use strict';

  var APP_NAME = '중고거래 장부';
  var APP_VERSION = '1.2.0';
  var STORAGE_KEY = 'resale-ledger:v1';
  var UI_KEY = 'resale-ledger:ui';
  var SYNC_KEY = 'resale-ledger:sync';
  var SYNC_FILE = 'ledger.json';
  var TOMBSTONE_DAYS = 180;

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
  function fmtAgo(iso) {
    if (!iso) return '없음';
    var diff = Date.now() - new Date(iso).getTime();
    if (isNaN(diff)) return '없음';
    if (diff < 60000) return '방금';
    if (diff < 3600000) return Math.floor(diff / 60000) + '분 전';
    if (diff < 86400000) return Math.floor(diff / 3600000) + '시간 전';
    return Math.floor(diff / 86400000) + '일 전';
  }
  function monthOf(s) { return s && /^\d{4}-\d{2}/.test(s) ? s.slice(0, 7) : ''; }
  function b64encodeUtf8(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decodeUtf8(b64) {
    var bin = atob(String(b64).replace(/\s/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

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
  function externalUrl() {
    var base = appUrl();
    var h = location.hash || '';
    if (h.indexOf('#/quick') === 0) return base + h;
    return base;
  }
  function defaultOwner() {
    // GitHub Pages(아이디.github.io)에서 열렸으면 그 아이디를 기본값으로 제안
    var m = /^([a-z0-9-]+)\.github\.io$/i.exec(location.hostname);
    return m ? m[1] : '';
  }

  // ---------- 저장 ----------
  function emptyData() {
    return { app: 'resale-ledger', version: 2, items: [], expenses: [], deleted: [], settings: { createdAt: nowIso(), lastBackupAt: null } };
  }
  function normalizeItem(it) {
    it = it || {};
    return {
      id: String(it.id || uid()),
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
  }
  function normalizeExpense(e) {
    e = e || {};
    return {
      id: String(e.id || uid()),
      date: String(e.date || ''),
      name: String(e.name || '').trim(),
      amount: num(e.amount),
      memo: String(e.memo || ''),
      createdAt: e.createdAt || nowIso(),
      updatedAt: e.updatedAt || e.createdAt || nowIso()
    };
  }
  function normalizeTomb(t) {
    if (!t || !t.id || !t.at) return null;
    return { id: String(t.id), kind: t.kind === 'expense' ? 'expense' : 'item', at: String(t.at) };
  }
  function normalize(d) {
    var base = emptyData();
    if (!d || typeof d !== 'object') return base;
    base.items = Array.isArray(d.items) ? d.items.map(normalizeItem) : [];
    base.expenses = Array.isArray(d.expenses) ? d.expenses.map(normalizeExpense) : [];
    base.deleted = Array.isArray(d.deleted) ? d.deleted.map(normalizeTomb).filter(Boolean) : [];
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
  function save(opts) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.data));
      state.storageOk = true;
    } catch (e) {
      console.warn('save failed', e);
      state.storageOk = false;
      toast('저장하지 못했습니다. 브라우저 저장 공간이나 시크릿 모드 여부를 확인하세요.');
    }
    if (!(opts && opts.silent)) scheduleSync(1500);
  }
  function saveUi() { try { sessionStorage.setItem(UI_KEY, JSON.stringify(state.ui)); } catch (e) { /* ignore */ } }
  function markDeleted(kind, id) {
    state.data.deleted = (state.data.deleted || []).filter(function (t) { return !(t.kind === kind && t.id === id); });
    state.data.deleted.push({ id: String(id), kind: kind, at: nowIso() });
  }

  // ---------- 병합 (백업 복원·동기화 공용) ----------
  function mergeData(a, b) {
    var tomb = {};
    [].concat(a.deleted || [], b.deleted || []).forEach(function (t) {
      var k = t.kind + ':' + t.id;
      if (!tomb[k] || String(t.at) > String(tomb[k].at)) tomb[k] = t;
    });
    function mergeList(x, y, kind) {
      var map = {};
      x.concat(y).forEach(function (o) {
        var old = map[o.id];
        if (!old || String(o.updatedAt || '') > String(old.updatedAt || '')) map[o.id] = o;
      });
      Object.keys(map).forEach(function (id) {
        var t = tomb[kind + ':' + id];
        if (!t) return;
        if (String(t.at) >= String(map[id].updatedAt || '')) delete map[id]; // 삭제가 더 최근
        else delete tomb[kind + ':' + id]; // 삭제 뒤에 다시 수정됨 → 살림
      });
      return Object.keys(map).map(function (k) { return map[k]; });
    }
    var items = mergeList(a.items || [], b.items || [], 'item');
    var expenses = mergeList(a.expenses || [], b.expenses || [], 'expense');
    var limit = Date.now() - TOMBSTONE_DAYS * 86400000;
    var deleted = Object.keys(tomb).map(function (k) { return tomb[k]; }).filter(function (t) { var ms = Date.parse(t.at); return isNaN(ms) || ms > limit; });
    return { items: items, expenses: expenses, deleted: deleted };
  }
  function fingerprint(set) {
    function norm(arr, key) { return (arr || []).slice().sort(function (p, q) { return String(p[key]) < String(q[key]) ? -1 : String(p[key]) > String(q[key]) ? 1 : 0; }); }
    return JSON.stringify({ i: norm(set.items, 'id'), e: norm(set.expenses, 'id'), d: norm((set.deleted || []).map(function (t) { return t.kind + ':' + t.id + ':' + t.at; }).map(function (s) { return { k: s }; }), 'k') });
  }
  function localSet() { return { items: state.data.items, expenses: state.data.expenses, deleted: state.data.deleted || [] }; }
  function applySet(set) { state.data.items = set.items; state.data.expenses = set.expenses; state.data.deleted = set.deleted; }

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
      var acts = o.actions || [{ label: '확인', value: true, kind: 'primary' }];
      var actions = acts.map(function (a, i) {
        return '<button type="button" class="btn ' + (a.kind || '') + '" data-i="' + i + '">' + esc(a.label) + '</button>';
      }).join('');
      root.innerHTML = '<div class="modal-bg"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
        '<h3 id="modal-title">' + esc(o.title || '') + '</h3>' +
        '<div class="body">' + (o.html || esc(o.body || '')) + '</div>' +
        '<div class="actions">' + actions + '</div></div></div>';
      function close(v) { root.innerHTML = ''; resolve(v); }
      $$('.modal .actions button', root).forEach(function (b) {
        b.addEventListener('click', function () { close(acts[Number(b.dataset.i)].value); });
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
    return { app: 'resale-ledger', version: 2, exportedAt: nowIso(), items: state.data.items, expenses: state.data.expenses, deleted: state.data.deleted || [] };
  }
  function backupFilename() { return '중고거래장부_백업_' + stamp() + '.json'; }
  function backupJson() {
    var text = JSON.stringify(backupPayload(), null, 2);
    downloadBlob(new Blob([text], { type: 'application/json' }), backupFilename());
    state.data.settings.lastBackupAt = nowIso();
    save({ silent: true });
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
        save({ silent: true }); render();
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
        '<p class="muted small">덮어쓰기: 현재 장부를 지우고 파일 내용으로 바꿉니다.<br>병합: 같은 항목(ID)은 더 최근에 수정된 쪽을 남기고, 나머지는 모두 합칩니다.</p>' +
        (sync.cfg ? '<p class="muted small">동기화가 켜져 있으면 복원 결과가 다른 기기에도 반영됩니다.</p>' : '');
      return modal({ title: '백업 복원', html: html, actions: [
        { label: '취소', value: 'cancel' },
        { label: '병합', value: 'merge' },
        { label: '덮어쓰기', value: 'replace', kind: 'danger' }
      ], dismissValue: 'cancel' }).then(function (mode) {
        if (mode === 'cancel') return;
        if (mode === 'replace') {
          // 현재 항목 중 파일에 없는 것은 삭제 처리(동기화 시 다른 기기에서도 사라지도록)
          var now = nowIso();
          var keepI = {}; incoming.items.forEach(function (x) { keepI[x.id] = true; });
          var keepE = {}; incoming.expenses.forEach(function (x) { keepE[x.id] = true; });
          var tombs = incoming.deleted.slice();
          state.data.items.forEach(function (x) { if (!keepI[x.id]) tombs.push({ id: x.id, kind: 'item', at: now }); });
          state.data.expenses.forEach(function (x) { if (!keepE[x.id]) tombs.push({ id: x.id, kind: 'expense', at: now }); });
          // 복원된 항목은 지금 시각으로 갱신해 예전 삭제 기록보다 우선하도록 함
          incoming.items.forEach(function (x) { x.updatedAt = now; });
          incoming.expenses.forEach(function (x) { x.updatedAt = now; });
          applySet({ items: incoming.items, expenses: incoming.expenses, deleted: tombs });
        } else {
          applySet(mergeData(localSet(), incoming));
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

  // ---------- 기기 간 동기화 (GitHub 비공개 저장소) ----------
  var sync = { cfg: null, status: 'off', lastSyncAt: null, error: '', busy: false, pending: false, timer: null, retries: 0 };
  function loadSync() {
    try {
      var c = JSON.parse(localStorage.getItem(SYNC_KEY) || 'null');
      if (c && c.owner && c.repo && c.token) {
        sync.cfg = { owner: String(c.owner), repo: String(c.repo), token: String(c.token) };
        sync.lastSyncAt = c.lastSyncAt || null;
        sync.status = 'idle';
      }
    } catch (e) { /* ignore */ }
  }
  function saveSyncCfg() {
    try {
      if (!sync.cfg) { localStorage.removeItem(SYNC_KEY); return; }
      localStorage.setItem(SYNC_KEY, JSON.stringify({ owner: sync.cfg.owner, repo: sync.cfg.repo, token: sync.cfg.token, lastSyncAt: sync.lastSyncAt }));
    } catch (e) { /* ignore */ }
  }
  function ghHeaders(cfg, json) {
    var h = { 'Authorization': 'Bearer ' + cfg.token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }
  function ghRepoUrl(cfg) { return 'https://api.github.com/repos/' + encodeURIComponent(cfg.owner) + '/' + encodeURIComponent(cfg.repo); }
  function ghFileUrl(cfg) { return ghRepoUrl(cfg) + '/contents/' + SYNC_FILE; }
  function httpError(r) { var e = new Error('HTTP ' + r.status); e.status = r.status; return e; }
  function ghCheckRepo(cfg) {
    return fetch(ghRepoUrl(cfg), { headers: ghHeaders(cfg), cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw httpError(r);
      return r.json();
    }).then(function (j) {
      if (j.permissions && j.permissions.push === false) { var e = new Error('no push'); e.status = 403; throw e; }
      if (j.private === false) { var e2 = new Error('public repo'); e2.code = 'PUBLIC'; throw e2; }
      return j;
    });
  }
  function ghGet(cfg) {
    return fetch(ghFileUrl(cfg) + '?_=' + Date.now(), { headers: ghHeaders(cfg), cache: 'no-store' }).then(function (r) {
      if (r.status === 404) return { exists: false };
      if (!r.ok) throw httpError(r);
      return r.json().then(function (j) {
        var data = null;
        try { data = JSON.parse(b64decodeUtf8(j.content)); } catch (e) { data = null; }
        return { exists: true, sha: j.sha, data: data };
      });
    });
  }
  function ghPut(cfg, dataObj, sha) {
    var body = { message: '장부 동기화 ' + nowIso(), content: b64encodeUtf8(JSON.stringify(dataObj, null, 1)) };
    if (sha) body.sha = sha;
    return fetch(ghFileUrl(cfg), { method: 'PUT', headers: ghHeaders(cfg, true), body: JSON.stringify(body) }).then(function (r) {
      if (!r.ok) throw httpError(r);
      return r.json();
    });
  }
  function syncErrorMessage(e) {
    if (!navigator.onLine) return '오프라인 — 연결되면 자동으로 다시 시도합니다';
    var s = e && e.status;
    if (s === 401) return '토큰이 잘못됐거나 만료됐습니다. 새 토큰을 발급해 다시 연결하세요';
    if (s === 403) return '권한이 부족합니다. 토큰의 Repository permissions → Contents 를 Read and write 로 발급하세요';
    if (s === 404) return '저장소를 찾을 수 없습니다. 아이디·저장소 이름과 토큰의 저장소 접근 권한을 확인하세요';
    if (s === 409 || s === 422) return '동시에 수정되어 잠시 후 다시 시도합니다';
    if (e && e.code === 'PUBLIC') return '이 저장소는 공개(Public) 저장소입니다. 장부는 반드시 비공개(Private) 저장소에 연결하세요';
    if (e && /Failed to fetch|NetworkError|Load failed/i.test(e.message || '')) return '네트워크 오류';
    return (e && e.message) || '알 수 없는 오류';
  }
  function setSyncStatus(status) {
    sync.status = status;
    updateBadge();
    var el = $('#sync-status');
    if (el) el.innerHTML = syncStatusHtml();
    updateQuickSyncNotice();
  }
  function syncStatusHtml() {
    if (!sync.cfg) return '';
    var map = { syncing: '동기화 중…', ok: '동기화됨 (' + fmtAgo(sync.lastSyncAt) + ')', idle: '대기 중', offline: '오프라인 — 연결되면 자동 동기화', error: '오류: ' + esc(sync.error) };
    var cls = sync.status === 'error' ? 'bad' : sync.status === 'ok' ? 'good' : 'muted';
    return '<span class="' + cls + '">' + (map[sync.status] || sync.status) + '</span>';
  }
  function updateBadge() {
    var b = $('#storage-badge');
    if (!b) return;
    if (!state.storageOk) { b.textContent = '저장 안 됨'; b.className = 'badge muted'; return; }
    if (!sync.cfg) { b.textContent = '이 기기에만 저장'; b.className = 'badge muted'; return; }
    var t = { syncing: '동기화 중…', ok: '동기화됨 · ' + fmtAgo(sync.lastSyncAt), idle: '동기화 대기', offline: '오프라인 · 나중에 동기화', error: '동기화 오류' }[sync.status] || '동기화';
    b.textContent = t;
    b.className = 'badge ' + (sync.status === 'error' ? 'personal' : sync.status === 'ok' ? 'sold' : 'stock');
  }
  function scheduleSync(ms) {
    if (!sync.cfg) return;
    clearTimeout(sync.timer);
    sync.timer = setTimeout(function () { runSync('change'); }, ms || 1500);
  }
  function isFormRoute() { var n = parseHash().name; return n === 'add' || n === 'edit' || n === 'quick'; }
  function runSync(reason) {
    if (!sync.cfg) return Promise.resolve(false);
    if (sync.busy) { sync.pending = true; return Promise.resolve(false); }
    if (!navigator.onLine) { setSyncStatus('offline'); return Promise.resolve(false); }
    sync.busy = true;
    setSyncStatus('syncing');
    var cfg = sync.cfg;
    return ghGet(cfg).then(function (res) {
      var remote = res.exists && res.data ? normalize(res.data) : null;
      var local = localSet();
      var merged = remote ? mergeData(local, remote) : mergeData(local, { items: [], expenses: [], deleted: [] });
      var localChanged = fingerprint(merged) !== fingerprint(local);
      var remoteChanged = !remote || fingerprint(merged) !== fingerprint({ items: remote.items, expenses: remote.expenses, deleted: remote.deleted });
      if (localChanged) {
        applySet(merged);
        save({ silent: true });
        if (!isFormRoute()) render();
        else onQuickSyncUpdate(true);
      }
      if (remoteChanged) {
        var payload = { app: 'resale-ledger', version: 2, savedAt: nowIso(), items: merged.items, expenses: merged.expenses, deleted: merged.deleted };
        return ghPut(cfg, payload, res.exists ? res.sha : null);
      }
    }).then(function () {
      sync.lastSyncAt = nowIso();
      sync.error = '';
      sync.retries = 0;
      saveSyncCfg();
      setSyncStatus('ok');
      return true;
    }).catch(function (e) {
      console.warn('sync failed', e);
      sync.error = syncErrorMessage(e);
      setSyncStatus(navigator.onLine ? 'error' : 'offline');
      if (e && (e.status === 409 || e.status === 422) && sync.retries < 3) { sync.retries++; sync.pending = true; }
      return false;
    }).then(function (ok) {
      sync.busy = false;
      if (sync.pending) { sync.pending = false; scheduleSync(ok ? 800 : 2000); }
      return ok;
    });
  }
  function connectSync(owner, repo, token) {
    owner = String(owner || '').trim(); repo = String(repo || '').trim(); token = String(token || '').trim();
    if (!owner || !repo || !token) { toast('아이디, 저장소 이름, 토큰을 모두 입력하세요.'); return Promise.resolve(false); }
    var cfg = { owner: owner, repo: repo, token: token };
    toast('연결을 확인하는 중…');
    return ghCheckRepo(cfg).then(function () {
      sync.cfg = cfg;
      sync.error = '';
      sync.retries = 0;
      saveSyncCfg();
      setSyncStatus('idle');
      return runSync('connect').then(function (ok) {
        toast(ok ? '동기화가 연결됐습니다.' : '연결은 됐지만 첫 동기화에 실패했습니다: ' + sync.error, { duration: 5000 });
        render();
        return ok;
      });
    }).catch(function (e) {
      sync.error = syncErrorMessage(e);
      modal({ title: '연결 실패', body: sync.error });
      return false;
    });
  }
  function disconnectSync() {
    sync.cfg = null; sync.status = 'off'; sync.error = ''; sync.lastSyncAt = null;
    clearTimeout(sync.timer);
    saveSyncCfg();
    updateBadge();
  }
  function syncSetupLink() {
    var c = sync.cfg;
    return appUrl() + '#/sync-setup?c=' + encodeURIComponent(b64encodeUtf8(JSON.stringify({ o: c.owner, r: c.repo, t: c.token })));
  }
  function handleSetupLink() {
    var h = location.hash || '';
    if (h.indexOf('#/sync-setup') !== 0) return false;
    var m = /[?&]c=([^&]+)/.exec(h);
    var cfg = null;
    try { var j = JSON.parse(b64decodeUtf8(decodeURIComponent(m[1]))); cfg = { owner: String(j.o || ''), repo: String(j.r || ''), token: String(j.t || '') }; } catch (e) { cfg = null; }
    try { history.replaceState(null, '', location.pathname + location.search + '#/settings'); } catch (e) { location.hash = '#/settings'; }
    if (!cfg || !cfg.owner || !cfg.repo || !cfg.token) { modal({ title: '설정 링크 오류', body: '동기화 설정 링크가 올바르지 않습니다. 원래 기기에서 링크를 다시 복사해 주세요.' }); return true; }
    modal({ title: '기기 간 동기화 연결', html: '<p>이 기기를 <strong>' + esc(cfg.owner) + '/' + esc(cfg.repo) + '</strong> 저장소와 동기화하도록 연결할까요?</p>' + (sync.cfg ? '<p class="bad small">이미 연결된 설정(' + esc(sync.cfg.owner) + '/' + esc(sync.cfg.repo) + ')을 바꿉니다.</p>' : '') + '<p class="muted small">현재 이 기기에 있는 장부는 지워지지 않고 합쳐집니다.</p>',
      actions: [{ label: '취소', value: false }, { label: '연결', value: true, kind: 'primary' }], dismissValue: false }).then(function (ok) {
      if (!ok) return;
      connectSync(cfg.owner, cfg.repo, cfg.token);
    });
    return true;
  }
  function setupSyncTriggers() {
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') scheduleSync(300); });
    window.addEventListener('online', function () { scheduleSync(300); });
    window.addEventListener('offline', function () { if (sync.cfg) setSyncStatus('offline'); });
    window.addEventListener('pageshow', function () { scheduleSync(300); });
    setInterval(function () { if (sync.cfg && document.visibilityState === 'visible' && !sync.busy) runSync('interval'); }, 120000);
    setInterval(function () { if (sync.cfg && sync.status === 'ok') updateBadge(); }, 30000);
  }

  // ---------- AI 빠른 등록 · 파서 · 매칭 ----------
  var CAT_ALIAS = {
    phone: 'phone', '휴대폰': 'phone', '핸드폰': 'phone', '스마트폰': 'phone', '폰': 'phone', '모바일': 'phone', '전화기': 'phone', '갤럭시': 'phone', '아이폰': 'phone', mobile: 'phone', smartphone: 'phone', cellphone: 'phone',
    laptop: 'laptop', '노트북': 'laptop', '랩탑': 'laptop', '맥북': 'laptop', '갤럭시북': 'laptop', '그램': 'laptop', '태블릿': 'laptop', '아이패드': 'laptop', pc: 'laptop', '컴퓨터': 'laptop', notebook: 'laptop', macbook: 'laptop', tablet: 'laptop',
    accessory: 'accessory', '주변기기': 'accessory', '악세사리': 'accessory', '악세서리': 'accessory', '액세서리': 'accessory', '사은품': 'accessory', '주변': 'accessory', '이어폰': 'accessory', '헤드폰': 'accessory', '버즈': 'accessory', '에어팟': 'accessory', '워치': 'accessory', '케이스': 'accessory', '충전기': 'accessory', '키보드': 'accessory', '마우스': 'accessory', '모니터': 'accessory', acc: 'accessory', accessories: 'accessory',
    other: 'other', '기타': 'other', etc: 'other'
  };
  function normalizeCategory(v, fallback) {
    var raw = String(v == null ? '' : v).trim();
    if (!raw) return fallback || 'phone';
    var key = raw.toLowerCase().replace(/\s+/g, '');
    if (CAT_ALIAS[key]) return CAT_ALIAS[key];
    if (/주변|악세|액세|사은품|버즈|에어팟|워치|충전기|케이스|키보드|마우스|모니터|이어폰|헤드폰|accessor/i.test(key)) return 'accessory';
    if (/노트북|맥북|랩탑|갤럭시북|그램|태블릿|아이패드|laptop|notebook|macbook|tablet/i.test(key)) return 'laptop';
    if (/휴대폰|핸드폰|스마트폰|아이폰|갤럭시|모바일|phone|mobile/i.test(key)) return 'phone';
    if (/기타|other|etc/i.test(key)) return 'other';
    return 'other';
  }
  function inferCategoryFromName(name) {
    var s = String(name || '').toLowerCase();
    if (!s) return 'phone';
    if (/버즈|buds|에어팟|airpod|워치|watch|케이스|충전기|어댑터|키보드|마우스|모니터|이어폰|헤드폰|펜슬|pencil|스트랩|거치대|허브|케이블|파우치|악세|액세|사은품/.test(s)) return 'accessory';
    if (/맥북|macbook|노트북|laptop|notebook|그램|갤럭시북|씽크패드|thinkpad|아이패드|ipad|갤럭시탭|태블릿|tablet|서피스|surface/.test(s)) return 'laptop';
    return 'phone';
  }
  function normalizeStatus(v) {
    var key = String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, '');
    if (!key) return '';
    if (/^(sold|soldout|판매완료|판매|완료|매도|팔림|팔음)$/.test(key)) return 'sold';
    if (/^(stock|보유|보유중|재고|매입|구매)$/.test(key)) return 'stock';
    return '';
  }
  function parseBoolFlag(v) {
    if (v === true || v === 1) return true;
    var s = String(v == null ? '' : v).trim().toLowerCase();
    return /^(1|true|y|yes|예|실사용|사용중)$/.test(s);
  }
  function hasMoneyInput(v) {
    if (typeof v === 'number') return isFinite(v);
    if (v == null) return false;
    var s = String(v).trim();
    if (!s) return false;
    return /\d|무료|만원|천원/.test(s);
  }
  function parseSubUnit(part) {
    var t = String(part || '').replace(/\s+/g, '');
    if (!t) return 0;
    var sum = 0;
    var m;
    m = /^([\d.]+)?천/.exec(t);
    if (m) { sum += (m[1] ? parseFloat(m[1]) : 1) * 1000; t = t.slice(m[0].length); }
    m = /^([\d.]+)?백/.exec(t);
    if (m) { sum += (m[1] ? parseFloat(m[1]) : 1) * 100; t = t.slice(m[0].length); }
    m = /^([\d.]+)?십/.exec(t);
    if (m) { sum += (m[1] ? parseFloat(m[1]) : 1) * 10; t = t.slice(m[0].length); }
    m = /^([\d.]+)/.exec(t);
    if (m) { sum += parseFloat(m[1]); }
    return isFinite(sum) ? sum : 0;
  }
  function parseSmartMoney(raw) {
    if (typeof raw === 'number') return isFinite(raw) ? Math.round(raw) : 0;
    var s = String(raw == null ? '' : raw).trim();
    if (!s || /^(없음|무료|x|n\/a|-+)$/i.test(s)) return 0;
    var m = /[+-]?(?:\d[\d.,]*(?:\s*[억만천백십])*|(?:[만천백]\s*(?:\d|원)))[\d.,\s억만천백십]*원?/.exec(s);
    if (!m) return parseMoney(s);
    var chunk = m[0].trim();
    var neg = /^-/.test(chunk);
    chunk = chunk.replace(/^[+-]/, '').replace(/원$/, '').replace(/,/g, '').trim();
    var total = 0;
    if (/[억만천백십]/.test(chunk)) {
      var idx = chunk.indexOf('억');
      if (idx >= 0) {
        var leftE = chunk.slice(0, idx).trim();
        total += (leftE ? parseSubUnit(leftE) : 1) * 100000000;
        chunk = chunk.slice(idx + 1);
      }
      idx = chunk.indexOf('만');
      if (idx >= 0) {
        var leftM = chunk.slice(0, idx).trim();
        total += (leftM ? parseSubUnit(leftM) : 1) * 10000;
        chunk = chunk.slice(idx + 1);
      }
      total += parseSubUnit(chunk);
      total = Math.round(total);
    } else {
      var f = parseFloat(chunk.replace(/[^0-9.]/g, ''));
      total = isFinite(f) ? Math.round(f) : 0;
    }
    return neg ? -total : total;
  }
  function shiftDateStr(days) {
    var d = new Date();
    d.setDate(d.getDate() + days);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function validDateStr(y, mo, day) {
    y = Number(y); mo = Number(mo); day = Number(day);
    if (y < 100) y += 2000;
    if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || day < 1 || day > 31) return '';
    return y + '-' + pad(mo) + '-' + pad(day);
  }
  function parseSmartDate(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return '';
    if (/^(오늘|today)$/i.test(s)) return todayStr();
    if (/^(어제|yesterday)$/i.test(s)) return shiftDateStr(-1);
    if (/^(그제|그저께)$/.test(s)) return shiftDateStr(-2);
    var m = /(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/.exec(s);
    if (m) return validDateStr(m[1], m[2], m[3]);
    m = /^(\d{4})(\d{2})(\d{2})$/.exec(s.replace(/\s+/g, ''));
    if (m) return validDateStr(m[1], m[2], m[3]);
    m = /\b(\d{2})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\b/.exec(s);
    if (m) return validDateStr(m[1], m[2], m[3]);
    m = /(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(s);
    if (m) return validDateStr(new Date().getFullYear(), m[1], m[2]);
    m = /^(\d{1,2})\s*[./]\s*(\d{1,2})$/.exec(s);
    if (m) return validDateStr(new Date().getFullYear(), m[1], m[2]);
    return '';
  }
  function parseGiftList(v) {
    var arr = Array.isArray(v) ? v : String(v == null ? '' : v).split(',');
    return arr.map(function (x) { return String(x == null ? '' : x).trim(); })
      .filter(function (x) { return x && !/^(없음|none|n\/a|-+)$/i.test(x); });
  }
  function quickModeOf(q) {
    var m = String((q && q.mode) || '').trim().toLowerCase();
    if (m === 'sell' || m === '판매' || m === '판매완료' || m === '매도') return 'sell';
    if (m === 'expense' || m === 'exp' || m === '지출' || m === '기타지출') return 'expense';
    return 'add';
  }

  // 보유 기기 유사도 매칭
  var MATCH_SYNONYMS = [
    [/갤럭시/g, ' galaxy '], [/아이폰/g, ' iphone '], [/아이패드/g, ' ipad '], [/맥북/g, ' macbook '],
    [/울트라/g, ' ultra '], [/프로/g, ' pro '], [/플러스/g, ' plus '], [/맥스/g, ' max '],
    [/미니/g, ' mini '], [/에어팟/g, ' airpods '], [/에어/g, ' air '], [/버즈/g, ' buds '],
    [/워치/g, ' watch '], [/폴드/g, ' fold '], [/플립/g, ' flip '],
    [/기가/g, ' gb '], [/테라/g, ' tb ']
  ];
  function normForMatch(s) {
    var t = String(s || '').toLowerCase();
    for (var i = 0; i < MATCH_SYNONYMS.length; i++) t = t.replace(MATCH_SYNONYMS[i][0], MATCH_SYNONYMS[i][1]);
    t = t.replace(/(\d+)(gb|tb)\b/g, '$1 $2');
    t = t.replace(/([가-힣])([a-z0-9])/g, '$1 $2').replace(/([a-z0-9])([가-힣])/g, '$1 $2');
    t = t.replace(/[^a-z0-9가-힣]+/g, ' ').trim();
    return t;
  }
  function bigramDice(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.length < 2 || b.length < 2) return a.indexOf(b) >= 0 || b.indexOf(a) >= 0 ? 0.5 : 0;
    var map = {};
    var i, bg;
    for (i = 0; i < a.length - 1; i++) { bg = a.slice(i, i + 2); map[bg] = (map[bg] || 0) + 1; }
    var hit = 0;
    for (i = 0; i < b.length - 1; i++) {
      bg = b.slice(i, i + 2);
      if (map[bg] > 0) { hit++; map[bg]--; }
    }
    return (2 * hit) / ((a.length - 1) + (b.length - 1));
  }
  function scoreDeviceMatch(queryName, querySpec, queryCat, item) {
    var qNorm = normForMatch([queryName, querySpec].join(' '));
    var qComp = qNorm.replace(/\s+/g, '');
    if (!qComp) return 0;
    var iNameNorm = normForMatch(item.name);
    var iFullNorm = normForMatch([item.name, item.spec].join(' '));
    var iNameComp = iNameNorm.replace(/\s+/g, '');
    var iFullComp = iFullNorm.replace(/\s+/g, '');
    if (!iFullComp) return 0;
    var base = 0;
    if (qComp === iNameComp || qComp === iFullComp) {
      base = 1;
    } else {
      var contain = 0;
      if (iFullComp.indexOf(qComp) >= 0) contain = 0.75 + 0.22 * (qComp.length / iFullComp.length);
      else if (qComp.indexOf(iNameComp) >= 0 && iNameComp.length >= 2) contain = 0.72 + 0.22 * (iNameComp.length / qComp.length);
      var qToks = qNorm.split(' ').filter(Boolean);
      var iToks = iFullNorm.split(' ').filter(Boolean);
      var matched = 0;
      for (var i = 0; i < qToks.length; i++) {
        var qt = qToks[i];
        var best = 0;
        for (var j = 0; j < iToks.length; j++) {
          var it = iToks[j];
          if (qt === it) { best = 1; break; }
          if (qt.length >= 2 && it.length >= 2 && (it.indexOf(qt) >= 0 || qt.indexOf(it) >= 0)) best = Math.max(best, 0.7);
        }
        matched += best;
      }
      var recall = qToks.length ? matched / qToks.length : 0;
      var f1 = (qToks.length + iToks.length) ? (2 * matched) / (qToks.length + iToks.length) : 0;
      var tokScore = 0.65 * recall + 0.35 * f1;
      var dice = Math.max(bigramDice(qComp, iNameComp), bigramDice(qComp, iFullComp));
      base = Math.max(contain, 0.58 * tokScore + 0.42 * dice);
    }
    if (queryCat && CAT[queryCat] && item.category === queryCat) base = Math.min(1, base + 0.03);
    return base;
  }
  function rankedStockItems(queryName, querySpec, queryCat) {
    var list = state.data.items.filter(function (it) { return it.status !== 'sold'; });
    var hasQ = !!String(queryName || querySpec || '').trim();
    return list.map(function (it) {
      return { item: it, score: hasQ ? scoreDeviceMatch(queryName, querySpec, queryCat, it) : 0 };
    }).sort(function (a, b) {
      if (Math.abs(b.score - a.score) > 0.001) return b.score - a.score;
      return String(b.item.buyDate).localeCompare(String(a.item.buyDate)) || String(b.item.createdAt).localeCompare(String(a.item.createdAt));
    });
  }

  // AI 입력 텍스트 자동 파싱 (#/quick?... 링크 · JSON · 한국어 키:값 요약)
  function parseQueryString(qs) {
    var out = {};
    if (!qs) return out;
    try {
      var sp = new URLSearchParams(qs);
      sp.forEach(function (v, k) { out[k] = v; });
      return out;
    } catch (e) {
      qs.split('&').forEach(function (pair) {
        if (!pair) return;
        var eq = pair.indexOf('=');
        var k = eq >= 0 ? pair.slice(0, eq) : pair;
        var v = eq >= 0 ? pair.slice(eq + 1) : '';
        try { k = decodeURIComponent(k.replace(/\+/g, ' ')); } catch (err) { /* ignore */ }
        try { v = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (err) { /* ignore */ }
        if (k) out[k] = v;
      });
      return out;
    }
  }
  var AI_FIELD_MAP = {
    mode: 'mode', type: 'mode', '모드': 'mode', '유형': 'mode', '작업': 'mode', '거래유형': 'mode', '등록유형': 'mode', '구분': 'mode',
    cat: 'cat', category: 'cat', '분류': 'cat', '카테고리': 'cat', '종류': 'cat', '품목': 'cat',
    status: 'status', '상태': 'status', '거래상태': 'status', '진행상태': 'status',
    name: 'name', title: 'name', item: 'name', '모델명': 'name', '기기명': 'name', '제품명': 'name', '상품명': 'name', '품명': 'name', '이름': 'name', '항목': 'name', '항목명': 'name', '지출항목': 'name', '내용': 'name', '내역': 'name',
    spec: 'spec', '상세': 'spec', '상세정보': 'spec', '스펙': 'spec', '사양': 'spec', '옵션': 'spec', '용량': 'spec', '색상': 'spec', '구성': 'spec',
    personal: 'personal', '실사용': 'personal', '개인사용': 'personal', '내사용': 'personal',
    buydate: 'buyDate', '매입일': 'buyDate', '매입날짜': 'buyDate', '구매일': 'buyDate', '구매날짜': 'buyDate', '구입일': 'buyDate', '구입날짜': 'buyDate',
    buyprice: 'buyPrice', '매입가': 'buyPrice', '매입가격': 'buyPrice', '매입금액': 'buyPrice', '구매가': 'buyPrice', '구매가격': 'buyPrice', '구매금액': 'buyPrice', '구입가': 'buyPrice', '원가': 'buyPrice',
    buyfrom: 'buyFrom', '매입처': 'buyFrom', '구매처': 'buyFrom', '구입처': 'buyFrom', '매입경로': 'buyFrom', '구매경로': 'buyFrom',
    buyextra: 'buyExtra', '매입부대비용': 'buyExtra', '매입부대비': 'buyExtra', '매입배송비': 'buyExtra', '매입수수료': 'buyExtra', '구매부대비용': 'buyExtra', '구매배송비': 'buyExtra',
    selldate: 'sellDate', '판매일': 'sellDate', '판매날짜': 'sellDate', '매도일': 'sellDate',
    sellprice: 'sellPrice', '판매가': 'sellPrice', '판매가격': 'sellPrice', '판매금액': 'sellPrice', '매도가': 'sellPrice',
    sellto: 'sellTo', '판매처': 'sellTo', '판매경로': 'sellTo', '매도처': 'sellTo',
    sellextra: 'sellExtra', '판매부대비용': 'sellExtra', '판매부대비': 'sellExtra', '판매배송비': 'sellExtra', '판매수수료': 'sellExtra', '수수료': 'sellExtra', '플랫폼수수료': 'sellExtra',
    extra: 'extra', '부대비용': 'extra', '부대비': 'extra', '배송비': 'extra', '택배비': 'extra', '배송비수수료': 'extra',
    date: 'date', '날짜': 'date', '일자': 'date', '거래일': 'date', '지출일': 'date',
    amount: 'amount', price: 'price', cost: 'amount', '금액': 'amount', '지출금액': 'amount', '비용': 'amount', '가격': 'price',
    memo: 'memo', note: 'memo', '메모': 'memo', '비고': 'memo', '특이사항': 'memo', '참고': 'memo', '기타메모': 'memo', '일련번호': 'memo',
    gift: 'gift', gifts: 'gift', '사은품': 'gift', '증정품': 'gift', '덤': 'gift', '추가구성품': 'gift'
  };
  function finalizeParsedAi(raw, opts) {
    opts = opts || {};
    var out = {};
    var modeHint = String(raw.mode || '').trim().toLowerCase();
    var mode = '';
    if (/^(expense|exp|지출|기타지출|비용)$/.test(modeHint)) mode = 'expense';
    else if (/^(sell|판매|판매완료|매도)$/.test(modeHint)) mode = 'sell';
    else if (/^(add|buy|매입|구매|추가|등록|보유|재고)$/.test(modeHint)) mode = 'add';

    var hasBuyPrice = hasMoneyInput(raw.buyPrice);
    var hasSellPrice = hasMoneyInput(raw.sellPrice);
    var hasAmount = hasMoneyInput(raw.amount);
    var hasPrice = hasMoneyInput(raw.price);

    if (!mode) {
      if (hasAmount && !hasBuyPrice && !hasSellPrice && !raw.cat && !raw.spec && !raw.gift && !raw.buyFrom && !raw.sellTo) mode = 'expense';
      else if ((hasSellPrice || raw.sellTo || raw.sellDate) && !hasBuyPrice && !raw.buyFrom && !raw.buyDate && !raw.gift) mode = 'sell';
      else if (raw._expenseKeyHint && !hasBuyPrice && !hasSellPrice) mode = 'expense';
      else mode = 'add';
    } else if (mode === 'sell' && !opts.strictMode && hasBuyPrice && hasSellPrice) {
      mode = 'add';
      if (!raw.status) raw.status = 'sold';
    }
    out.mode = mode;

    if (mode === 'expense') {
      var ed = parseSmartDate(raw.date || raw.buyDate || raw.sellDate);
      if (ed) out.date = ed;
      if (raw.name) out.name = String(raw.name).trim();
      var amtSrc = hasAmount ? raw.amount : (hasPrice ? raw.price : raw.buyPrice);
      if (hasMoneyInput(amtSrc)) out.amount = String(parseSmartMoney(amtSrc));
      if (raw.memo) out.memo = String(raw.memo).trim();
    } else if (mode === 'sell') {
      if (raw.cat) out.cat = normalizeCategory(raw.cat);
      if (raw.name) out.name = String(raw.name).trim();
      if (raw.spec) out.spec = String(raw.spec).trim();
      var sd = parseSmartDate(raw.sellDate || raw.date);
      if (sd) out.sellDate = sd;
      var spSrc = hasSellPrice ? raw.sellPrice : (hasPrice ? raw.price : raw.amount);
      if (hasMoneyInput(spSrc)) out.sellPrice = String(parseSmartMoney(spSrc));
      if (raw.sellTo) out.sellTo = String(raw.sellTo).trim();
      var seSrc = hasMoneyInput(raw.sellExtra) ? raw.sellExtra : raw.extra;
      if (hasMoneyInput(seSrc)) out.sellExtra = String(parseSmartMoney(seSrc));
      if (raw.memo) out.memo = String(raw.memo).trim();
      var sbd = parseSmartDate(raw.buyDate);
      if (sbd) out.buyDate = sbd;
      if (hasBuyPrice) out.buyPrice = String(parseSmartMoney(raw.buyPrice));
      if (raw.buyFrom) out.buyFrom = String(raw.buyFrom).trim();
      if (hasMoneyInput(raw.buyExtra)) out.buyExtra = String(parseSmartMoney(raw.buyExtra));
    } else {
      if (raw.cat) out.cat = normalizeCategory(raw.cat);
      else if (raw.name) out.cat = inferCategoryFromName(raw.name);
      var st = normalizeStatus(raw.status);
      if (!st && (hasSellPrice || raw.sellDate || raw.sellTo)) st = 'sold';
      if (st) out.status = st;
      if (raw.name) out.name = String(raw.name).trim();
      if (raw.spec) out.spec = String(raw.spec).trim();
      if (parseBoolFlag(raw.personal)) out.personal = '1';
      var bd = parseSmartDate(raw.buyDate || raw.date);
      if (bd) out.buyDate = bd;
      var bpSrc = hasBuyPrice ? raw.buyPrice : (hasPrice ? raw.price : (hasAmount && !hasSellPrice ? raw.amount : null));
      if (hasMoneyInput(bpSrc)) out.buyPrice = String(parseSmartMoney(bpSrc));
      if (raw.buyFrom) out.buyFrom = String(raw.buyFrom).trim();
      var beSrc = hasMoneyInput(raw.buyExtra) ? raw.buyExtra : (!hasSellPrice ? raw.extra : null);
      if (hasMoneyInput(beSrc)) out.buyExtra = String(parseSmartMoney(beSrc));
      var asd = parseSmartDate(raw.sellDate);
      if (asd) out.sellDate = asd;
      if (hasSellPrice) out.sellPrice = String(parseSmartMoney(raw.sellPrice));
      if (raw.sellTo) out.sellTo = String(raw.sellTo).trim();
      var aseSrc = hasMoneyInput(raw.sellExtra) ? raw.sellExtra : (hasSellPrice ? raw.extra : null);
      if (hasMoneyInput(aseSrc)) out.sellExtra = String(parseSmartMoney(aseSrc));
      if (raw.memo) out.memo = String(raw.memo).trim();
      var gifts = parseGiftList(raw.gift);
      if (gifts.length) out.gift = gifts.join(',');
    }

    var hasData = !!(out.name || out.buyPrice != null || out.sellPrice != null || out.amount != null || out.gift || out.memo);
    return hasData ? out : null;
  }
  function mapRawObject(obj) {
    var raw = {};
    Object.keys(obj || {}).forEach(function (k) {
      var v = obj[k];
      if (v == null || v === '') return;
      var nk = String(k).trim().toLowerCase().replace(/[\s_-]+/g, '');
      var field = AI_FIELD_MAP[nk];
      if (!field) return;
      if (field === 'gift' && Array.isArray(v)) v = v.join(',');
      if (nk === '항목' || nk === '항목명' || nk === '지출항목' || nk === '지출금액' || nk === '지출일') raw._expenseKeyHint = true;
      raw[field] = v;
    });
    return raw;
  }
  function parseAiInput(text) {
    var s = String(text == null ? '' : text).trim();
    if (!s) return null;

    // 1) #/quick?... 링크 우선 추출
    var linkMatch = /#\/quick\?([^\s<>)"'`\]\n]+)/i.exec(s);
    if (linkMatch && linkMatch[1]) {
      var qObj = parseQueryString(linkMatch[1]);
      var fromLink = finalizeParsedAi(mapRawObject(qObj), { strictMode: true });
      if (fromLink) return fromLink;
    }

    // 2) JSON (코드블록 또는 { ... })
    var jsonCandidates = [];
    var fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
    if (fence && fence[1]) jsonCandidates.push(fence[1].trim());
    var firstBrace = s.indexOf('{');
    var lastBrace = s.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) jsonCandidates.push(s.slice(firstBrace, lastBrace + 1));
    for (var i = 0; i < jsonCandidates.length; i++) {
      try {
        var parsed = JSON.parse(jsonCandidates[i]);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          var fromJson = finalizeParsedAi(mapRawObject(parsed), { strictMode: !!parsed.mode });
          if (fromJson) return fromJson;
        }
      } catch (e) { /* try next */ }
    }

    // 3) 한국어 "키: 값" 요약 파싱
    var lines = s.split(/\r?\n/);
    var kv = {};
    var seenSell = false;
    var matchedCount = 0;
    for (var li = 0; li < lines.length; li++) {
      var line = lines[li].trim();
      if (!line) continue;
      line = line.replace(/^(?:[-*•·▪▸>]+|\d+[.)])\s*/, '');
      var sep = line.search(/[:：]/);
      if (sep <= 0) continue;
      var rawKey = line.slice(0, sep).replace(/[*_`\[\]()]/g, '').replace(/^[^\w가-힣]+/, '').trim();
      if (!rawKey || /^https?$/i.test(rawKey)) continue;
      var nk = rawKey.toLowerCase().replace(/[\s_-]+/g, '');
      var field = AI_FIELD_MAP[nk];
      if (!field) continue;
      var val = line.slice(sep + 1).trim().replace(/^[*_`]+|[*_`]+$/g, '').trim();
      if (!val) continue;
      if (/^(없음|-+|n\/a)$/i.test(val) && field !== 'buyExtra' && field !== 'sellExtra') continue;
      matchedCount++;
      if (nk === '항목' || nk === '항목명' || nk === '지출항목' || nk === '지출금액' || nk === '지출일') kv._expenseKeyHint = true;
      if (field === 'sellDate' || field === 'sellPrice' || field === 'sellTo' || field === 'sellExtra') seenSell = true;
      if (field === 'extra') {
        if (seenSell || kv.mode === '판매' || kv.mode === '판매완료' || kv.mode === 'sell') kv.sellExtra = val;
        else kv.buyExtra = val;
      } else if (field === 'spec' && kv.spec) {
        kv.spec = kv.spec + ' ' + val;
      } else if (field === 'memo' && kv.memo) {
        kv.memo = kv.memo + '\n' + val;
      } else {
        kv[field] = val;
      }
    }
    if (matchedCount > 0) {
      var fromKv = finalizeParsedAi(kv, { strictMode: false });
      if (fromKv) return fromKv;
    }
    return null;
  }
  function buildQuickHash(obj) {
    var sp = new URLSearchParams();
    var order = ['mode', 'cat', 'status', 'name', 'spec', 'personal', 'buyDate', 'buyPrice', 'buyFrom', 'buyExtra', 'sellDate', 'sellPrice', 'sellTo', 'sellExtra', 'gift', 'date', 'amount', 'memo'];
    order.forEach(function (k) {
      if (obj[k] != null && String(obj[k]) !== '') sp.set(k, String(obj[k]));
    });
    return '#/quick?' + sp.toString();
  }
  function aiPromptText(platform) {
    var base = appUrl() + '#/quick?';
    var common = [
      '사용자가 중고거래(매입·판매·기타 지출) 내용을 자유롭게 말하거나 영수증/채팅 캡처를 보여주면, "중고거래 장부" 웹앱에 원클릭으로 등록할 수 있는 링크와 복사용 요약을 만들어 주세요.',
      '',
      '[기본 URL]',
      base,
      '',
      '[모드별 파라미터 규칙]',
      '1) 매입 / 거래 추가: mode=add (기본)',
      '   - cat: phone(휴대폰) | laptop(노트북) | accessory(주변기기) | other(기타)',
      '   - status: stock(보유, 기본) | sold(매입과 판매를 한 번에 입력할 때)',
      '   - name: 모델명 (필수), spec: 상세(용량·색상·자급제·미개봉 등)',
      '   - buyDate: YYYY-MM-DD (생략 시 오늘), buyPrice: 숫자 원 단위 (예: 1450000)',
      '   - buyFrom: 매입처, buyExtra: 매입 부대비용(배송비·수수료 합계 1칸, 숫자)',
      '   - status=sold일 때: sellDate, sellPrice, sellTo, sellExtra(판매 부대비용 1칸, 숫자)',
      '   - gift: 사은품 목록(쉼표 구분, 예: 버즈3 프로,정품 케이스 → 0원 주변기기 재고로 동시 등록)',
      '   - memo: 메모',
      '2) 보유 기기 판매완료: mode=sell',
      '   - name: 보유 중인 기기 모델명(자동 유사도 매칭), sellDate, sellPrice, sellTo, sellExtra, memo',
      '3) 기타 지출(보험·교통비·소모품 등): mode=expense',
      '   - date: YYYY-MM-DD, name: 지출 항목명, amount: 숫자 원 단위, memo',
      '',
      '[중요 규칙]',
      '- 모든 금액은 "만원/천원"을 정수 원 단위 숫자로 변환하세요 (예: 145만 5천원 → 1455000).',
      '- 부대비용(buyExtra, sellExtra)은 배송비와 수수료를 합산해 숫자 1칸으로 넣으세요.',
      '- URL 파라미터 값은 반드시 URL 인코딩(공백은 %20 또는 +, 특수문자 인코딩)하고, 모르는 항목은 임의로 지어내지 말고 생략하세요.',
      '',
      '[출력 형식]',
      '1. 맨 위에 원클릭 마크다운 링크 1개: [장부에 바로 등록하기](' + base + '...)',
      '2. 아래에 앱의 "✨ AI 정리 내용 붙여넣기"에 바로 붙여넣을 수 있는 짧은 한국어 "키: 값" 요약(4~8줄)을 함께 출력하세요.'
    ].join('\n');

    if (platform === 'gemini') {
      return '# 중고거래 장부 빠른 등록 Gem(스킬) 지침\n\n' +
        '당신은 "중고거래 장부" 앱 전용 빠른 등록 도우미입니다. 불필요한 서론 없이 바로 등록 링크와 요약만 깔끔하게 출력하세요.\n\n' +
        common + '\n\n' +
        '[예시]\n' +
        '사용자: 오늘 당근에서 갤럭시 S26 울트라 256기가 화이트 미개봉 145만원에 샀어. 택배비 4천원, 사은품 버즈3 프로.\n' +
        '응답:\n' +
        '[장부에 바로 등록하기](' + base + 'mode=add&cat=phone&status=stock&name=%EA%B0%A4%EB%9F%AD%EC%8B%9C%20S26%20%EC%9A%B8%ED%8A%B8%EB%9D%BC&spec=256GB%20%ED%99%94%EC%9D%B4%ED%8A%B8%20%EB%AF%B8%EA%B0%9C%EB%B4%89&buyPrice=1450000&buyFrom=%EB%8B%B9%EA%B7%BC&buyExtra=4000&gift=%EB%B2%84%EC%A6%883%20%ED%94%84%EB%A1%9C)\n\n' +
        '- 구분: 매입\n- 분류: 휴대폰\n- 모델명: 갤럭시 S26 울트라\n- 상세: 256GB 화이트 미개봉\n- 매입가: 1,450,000원\n- 매입처: 당근\n- 매입 부대비용: 4,000원\n- 사은품: 버즈3 프로';
    }
    if (platform === 'chatgpt') {
      return '역할: "중고거래 장부" 웹앱 자동 입력 도우미\n' +
        '내가 중고거래 매입·판매·지출 내용을 채팅이나 이미지로 보내면, 아래 규칙에 맞춰 원클릭 등록 링크와 요약을 간결하게 만들어 줘.\n\n' +
        common;
    }
    return '<instructions>\n' +
      '당신은 "중고거래 장부" 웹앱의 빠른 입력 도우미입니다. 사용자가 입력한 거래 내역(채팅, 영수증, 메모)을 파싱해 즉시 클릭 가능한 등록 링크와 복사용 한국어 요약을 출력하세요.\n\n' +
      common + '\n' +
      '</instructions>';
  }

  function openAiPasteModal() {
    var root = $('#modal-root');
    var hasRead = !!(navigator.clipboard && navigator.clipboard.readText && env.secure);
    root.innerHTML = '<div class="modal-bg"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="ai-modal-title">' +
      '<h3 id="ai-modal-title">✨ AI 정리 내용 붙여넣기</h3>' +
      '<div class="body">' +
      '<p class="small muted">AI가 만든 <code>#/quick?...</code> 링크, JSON, 또는 한국어 "키: 값" 요약(만원·천원 단위 포함)을 붙여넣으면 확인 화면으로 이동합니다.</p>' +
      '<textarea id="ai-paste-input" class="ai-textarea" placeholder="예:\n모델명: 갤럭시 S26 울트라\n상세: 256GB 화이트\n매입가: 145만원\n매입처: 당근\n매입 부대비용: 4천원\n사은품: 버즈3 프로, 정품 케이스"></textarea>' +
      '<div class="row" style="margin-top:8px">' +
      (hasRead ? '<button type="button" class="btn sm" id="ai-btn-clip">클립보드에서 붙여넣기</button>' : '') +
      '<button type="button" class="btn sm ghost" id="ai-btn-clear">지우기</button>' +
      '</div>' +
      '<p id="ai-paste-err" class="bad small" style="margin:8px 0 0" hidden></p>' +
      '</div>' +
      '<div class="actions">' +
      '<button type="button" class="btn" id="ai-btn-cancel">취소</button>' +
      '<button type="button" class="btn primary" id="ai-btn-go">확인 화면으로 이동</button>' +
      '</div></div></div>';

    var ta = $('#ai-paste-input', root);
    var errEl = $('#ai-paste-err', root);
    function close() {
      document.removeEventListener('keydown', onKey);
      root.innerHTML = '';
    }
    function submit() {
      var parsed = parseAiInput(ta.value);
      if (!parsed) {
        errEl.textContent = '거래 내용을 인식하지 못했습니다. #/quick?... 링크, JSON, 또는 "모델명: ..." 형식으로 붙여넣어 주세요.';
        errEl.hidden = false;
        ta.focus();
        return;
      }
      close();
      var nextHash = buildQuickHash(parsed);
      if (location.hash === nextHash) render();
      else location.hash = nextHash;
    }
    function onKey(e) {
      if (e.key === 'Escape') close();
    }
    document.addEventListener('keydown', onKey);
    $('.modal-bg', root).addEventListener('click', function (e) { if (e.target === e.currentTarget) close(); });
    $('#ai-btn-cancel', root).addEventListener('click', close);
    $('#ai-btn-go', root).addEventListener('click', submit);
    $('#ai-btn-clear', root).addEventListener('click', function () { ta.value = ''; errEl.hidden = true; ta.focus(); });
    var clipBtn = $('#ai-btn-clip', root);
    if (clipBtn) {
      clipBtn.addEventListener('click', function () {
        navigator.clipboard.readText().then(function (txt) {
          if (!txt) { toast('클립보드가 비어 있습니다.'); return; }
          ta.value = txt;
          errEl.hidden = true;
          toast('클립보드 내용을 붙여넣었습니다.');
        }, function () {
          toast('클립보드 읽기가 차단됐습니다. 입력칸을 길게 눌러 직접 붙여넣으세요.');
        });
      });
    }
    ta.addEventListener('input', function () { errEl.hidden = true; });
    ta.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); submit(); }
    });
    if (!env.ios) ta.focus();
  }

  // ---------- 화면: AI 빠른 등록 (#/quick) ----------
  var quickSellState = null;
  function navigateAfterQuickSave(targetHash) {
    targetHash = targetHash || '#/ledger';
    quickSellState = null;
    try {
      history.replaceState(null, '', location.pathname + location.search + targetHash);
      render();
    } catch (e) {
      location.replace(targetHash);
    }
  }
  function updateQuickSyncNotice() {
    var el = $('#qs-sync-note');
    if (!el) return;
    if (sync.cfg && sync.status === 'syncing') {
      el.textContent = '동기화 중… 완료되면 보유 기기 목록이 자동으로 갱신됩니다.';
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }
  function onQuickSyncUpdate(localChanged) {
    if (parseHash().name !== 'quick') return;
    if (quickSellState && typeof quickSellState.refresh === 'function') {
      quickSellState.refresh(!!localChanged);
    }
  }
  function renderQuick(params, query) {
    query = query || {};
    var mode = quickModeOf(query);
    if (mode === 'sell') return renderQuickSell(query);
    if (mode === 'expense') return renderQuickExpense(query);
    return renderQuickAdd(query);
  }
  function renderQuickAdd(q) {
    quickSellState = null;
    var cat = q.cat || q.category ? normalizeCategory(q.cat || q.category) : inferCategoryFromName(q.name);
    var sellPriceHas = hasMoneyInput(q.sellPrice);
    var sellPriceNum = sellPriceHas ? parseSmartMoney(q.sellPrice) : 0;
    var sellDateStr = parseSmartDate(q.sellDate);
    var st = normalizeStatus(q.status) || ((sellPriceNum > 0 || sellDateStr || q.sellTo) ? 'sold' : 'stock');
    var buyDateStr = parseSmartDate(q.buyDate || q.date) || todayStr();
    if (st === 'sold' && !sellDateStr) sellDateStr = todayStr();
    var buyPriceHas = hasMoneyInput(q.buyPrice);
    var buyPriceNum = buyPriceHas ? parseSmartMoney(q.buyPrice) : 0;
    var buyExtraNum = hasMoneyInput(q.buyExtra) ? parseSmartMoney(q.buyExtra) : 0;
    var sellExtraNum = hasMoneyInput(q.sellExtra) ? parseSmartMoney(q.sellExtra) : 0;
    var gifts = parseGiftList(q.gift || q.gifts);
    var personal = parseBoolFlag(q.personal);

    var catOpts = CATEGORIES.map(function (c) { return '<option value="' + c.id + '"' + (cat === c.id ? ' selected' : '') + '>' + c.label + '</option>'; }).join('');
    var money = function (name, val, showZero) {
      var text = (val || showZero) ? fmtNum(val) : '';
      return '<input type="text" class="money" inputmode="numeric" autocomplete="off" name="' + name + '" value="' + esc(text) + '" placeholder="0">';
    };
    var giftCard = '';
    if (gifts.length) {
      giftCard = '<div class="card"><h2>사은품 동시 등록 <small>0원 · 주변기기 보유 재고</small></h2>' +
        '<p class="small muted">체크된 사은품은 원가 0원(주변기기 · 보유) 재고로 함께 등록됩니다.</p>' +
        '<div class="gift-list">' +
        gifts.map(function (g, idx) {
          return '<div class="gift-item"><label><input type="checkbox" name="giftCheck" value="' + esc(g) + '" data-gift-idx="' + idx + '" checked><span>' + esc(g) + '</span></label><span class="badge cat">주변기기 · 0원</span></div>';
        }).join('') +
        '</div></div>';
    }
    return '<div class="notice info"><div class="quick-head"><strong>✨ AI 빠른 등록 · 거래 추가</strong><button type="button" class="btn sm" id="btn-quick-paste">다시 붙여넣기</button></div><div class="small">내용을 확인·수정하고 아래 버튼으로 장부에 저장하세요.</div></div>' +
      '<form id="quick-add-form" novalidate>' +
      '<div class="card"><h2>거래 정보</h2>' +
      '<div class="field-row"><div class="field"><label>분류 <span class="req">*</span></label><select name="category">' + catOpts + '</select></div>' +
      '<div class="field"><label>상태</label><div class="seg" id="seg-status"><button type="button" data-v="stock" class="' + (st === 'stock' ? 'on' : '') + '">보유</button><button type="button" data-v="sold" class="' + (st === 'sold' ? 'on' : '') + '">판매완료</button></div><input type="hidden" name="status" value="' + st + '"></div></div>' +
      '<div class="field"><label>모델명 <span class="req">*</span></label><input type="text" name="name" value="' + esc(q.name || '') + '" placeholder="예: 갤럭시 S26 울트라" autocomplete="off" required></div>' +
      '<div class="field"><label>상세</label><input type="text" name="spec" value="' + esc(q.spec || '') + '" placeholder="예: 256GB 화이트, 자급제, 미개봉" autocomplete="off"></div>' +
      '<div class="field" id="personal-wrap"' + (st === 'sold' ? ' hidden' : '') + '><label class="check"><input type="checkbox" name="personal"' + (personal ? ' checked' : '') + '> 내가 실사용 중인 기기</label></div>' +
      '</div>' +
      '<div class="card"><h2>매입</h2>' +
      '<div class="field-row"><div class="field"><label>매입일</label><input type="date" name="buyDate" value="' + esc(buyDateStr) + '"></div>' +
      '<div class="field"><label>매입가 <span class="req">*</span></label>' + money('buyPrice', buyPriceNum, buyPriceHas) + '</div></div>' +
      '<div class="field-row"><div class="field"><label>매입처</label><input type="text" name="buyFrom" value="' + esc(q.buyFrom || '') + '" placeholder="예: 당근, 번개장터, 오프라인" autocomplete="off"></div>' +
      '<div class="field"><label>매입 부대비용</label>' + money('buyExtra', buyExtraNum, false) + '<div class="hint">배송비·수수료 등</div></div></div>' +
      '</div>' +
      '<div class="card" id="sell-card"' + (st === 'sold' ? '' : ' hidden') + '><h2>판매</h2>' +
      '<div class="field-row"><div class="field"><label>판매일</label><input type="date" name="sellDate" value="' + esc(sellDateStr) + '"></div>' +
      '<div class="field"><label>판매가 <span class="req">*</span></label>' + money('sellPrice', sellPriceNum, sellPriceHas) + '</div></div>' +
      '<div class="field-row"><div class="field"><label>판매처</label><input type="text" name="sellTo" value="' + esc(q.sellTo || '') + '" placeholder="예: 당근, 번개장터" autocomplete="off"></div>' +
      '<div class="field"><label>판매 부대비용</label>' + money('sellExtra', sellExtraNum, false) + '<div class="hint">플랫폼 수수료·배송비 등</div></div></div>' +
      '</div>' +
      giftCard +
      '<div class="card"><div class="field"><label>메모</label><textarea name="memo" placeholder="일련번호 끝자리, 구성품, 특이사항 등">' + esc(q.memo || '') + '</textarea></div>' +
      '<div class="calc" id="calc"></div></div>' +
      '<div class="btn-stack">' +
      '<button type="submit" class="btn primary block">장부에 저장</button>' +
      '<a class="btn ghost block" href="#/ledger">취소</a>' +
      '</div>' +
      '</form>';
  }
  function bindQuickAdd() {
    var form = $('#quick-add-form');
    if (!form) return;
    var rp = $('#btn-quick-paste');
    if (rp) rp.addEventListener('click', openAiPasteModal);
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
    function checkedGifts() {
      return $$('input[name="giftCheck"]:checked', form).map(function (el) { return el.value.trim(); }).filter(Boolean);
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
      var gc = checkedGifts().length;
      if (gc) html += '<div><span>사은품 동시 등록</span><span>주변기기 ' + gc + '건 (0원 보유)</span></div>';
      $('#calc').innerHTML = html;
    }
    $$('#seg-status button', form).forEach(function (b) {
      b.addEventListener('click', function () {
        $$('#seg-status button', form).forEach(function (x) { x.classList.toggle('on', x === b); });
        form.elements.status.value = b.dataset.v;
        var sold = b.dataset.v === 'sold';
        $('#sell-card').hidden = !sold;
        $('#personal-wrap').hidden = sold;
        if (sold && !form.elements.sellDate.value) form.elements.sellDate.value = todayStr();
        updateCalc();
      });
    });
    form.addEventListener('input', updateCalc);
    form.addEventListener('change', updateCalc);
    updateCalc();
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = values();
      if (!v.name.trim()) { toast('모델명을 입력하세요.'); form.elements.name.focus(); return; }
      if (!form.elements.buyPrice.value.trim()) { toast('매입가를 입력하세요.'); form.elements.buyPrice.focus(); return; }
      if (v.status === 'sold' && !form.elements.sellPrice.value.trim()) { toast('판매가를 입력하세요.'); form.elements.sellPrice.focus(); return; }
      if (v.status === 'sold') v.personal = false;
      var now = nowIso();
      state.data.items.push(normalizeItem(Object.assign(v, { id: uid(), createdAt: now, updatedAt: now })));
      var gifts = checkedGifts();
      gifts.forEach(function (gName) {
        state.data.items.push(normalizeItem({
          id: uid(),
          category: 'accessory',
          name: gName,
          spec: '',
          status: 'stock',
          personal: false,
          buyDate: v.buyDate || todayStr(),
          buyPrice: 0,
          buyFrom: v.buyFrom || '',
          buyExtra: 0,
          sellDate: '',
          sellPrice: 0,
          sellTo: '',
          sellExtra: 0,
          memo: v.name.trim() ? (v.name.trim() + ' 사은품') : '사은품',
          createdAt: now,
          updatedAt: now
        }));
      });
      save();
      toast(gifts.length ? '거래와 사은품 ' + gifts.length + '건을 장부에 추가했습니다.' : '장부에 추가했습니다.');
      navigateAfterQuickSave('#/ledger');
    });
  }

  function renderQuickSell(q) {
    var queryName = String(q.name || '').trim();
    var querySpec = String(q.spec || '').trim();
    var queryCat = q.cat || q.category ? normalizeCategory(q.cat || q.category) : inferCategoryFromName(queryName);
    var sellDateStr = parseSmartDate(q.sellDate || q.date) || todayStr();
    var sellPriceHas = hasMoneyInput(q.sellPrice != null ? q.sellPrice : (q.price != null ? q.price : q.amount));
    var sellPriceNum = sellPriceHas ? parseSmartMoney(q.sellPrice != null ? q.sellPrice : (q.price != null ? q.price : q.amount)) : 0;
    var sellExtraNum = hasMoneyInput(q.sellExtra != null ? q.sellExtra : q.extra) ? parseSmartMoney(q.sellExtra != null ? q.sellExtra : q.extra) : 0;
    var buyDateStr = parseSmartDate(q.buyDate) || todayStr();
    var buyPriceHas = hasMoneyInput(q.buyPrice);
    var buyPriceNum = buyPriceHas ? parseSmartMoney(q.buyPrice) : 0;
    var buyExtraNum = hasMoneyInput(q.buyExtra) ? parseSmartMoney(q.buyExtra) : 0;

    var catOpts = CATEGORIES.map(function (c) { return '<option value="' + c.id + '"' + (queryCat === c.id ? ' selected' : '') + '>' + c.label + '</option>'; }).join('');
    var money = function (name, val, showZero) {
      var text = (val || showZero) ? fmtNum(val) : '';
      return '<input type="text" class="money" inputmode="numeric" autocomplete="off" name="' + name + '" value="' + esc(text) + '" placeholder="0">';
    };

    return '<div class="notice info"><div class="quick-head"><strong>✨ AI 빠른 등록 · 판매완료</strong><button type="button" class="btn sm" id="btn-quick-paste">다시 붙여넣기</button></div><div class="small">보유 중인 기기를 확인하고 확정수익을 검토한 뒤 저장하세요.</div></div>' +
      '<form id="quick-sell-form" novalidate>' +
      '<div class="card"><h2>판매할 보유 기기 선택</h2>' +
      '<div id="qs-sync-note" class="notice info small"' + (sync.cfg && sync.status === 'syncing' ? '' : ' hidden') + '>동기화 중… 완료되면 보유 기기 목록이 자동으로 갱신됩니다.</div>' +
      '<div class="field"><label>대상 기기 <span class="req">*</span></label><select name="targetId" id="qs-target"></select></div>' +
      '<div id="qs-match-info"></div>' +
      '</div>' +
      '<div class="card" id="qs-new-fields" hidden><h2>새 판매완료 거래 매입 정보</h2>' +
      '<div class="field-row"><div class="field"><label>분류 <span class="req">*</span></label><select name="category">' + catOpts + '</select></div>' +
      '<div class="field"><label>매입일</label><input type="date" name="buyDate" value="' + esc(buyDateStr) + '"></div></div>' +
      '<div class="field"><label>모델명 <span class="req">*</span></label><input type="text" name="name" value="' + esc(queryName) + '" placeholder="예: 갤럭시 S26 울트라" autocomplete="off"></div>' +
      '<div class="field"><label>상세</label><input type="text" name="spec" value="' + esc(querySpec) + '" placeholder="예: 256GB 화이트" autocomplete="off"></div>' +
      '<div class="field-row"><div class="field"><label>매입가 <span class="req">*</span></label>' + money('buyPrice', buyPriceNum, buyPriceHas) + '</div>' +
      '<div class="field"><label>매입 부대비용</label>' + money('buyExtra', buyExtraNum, false) + '<div class="hint">배송비·수수료 등</div></div></div>' +
      '<div class="field"><label>매입처</label><input type="text" name="buyFrom" value="' + esc(q.buyFrom || '') + '" placeholder="예: 당근, 번개장터" autocomplete="off"></div>' +
      '</div>' +
      '<div class="card"><h2>판매 정보</h2>' +
      '<div class="field-row"><div class="field"><label>판매일</label><input type="date" name="sellDate" value="' + esc(sellDateStr) + '"></div>' +
      '<div class="field"><label>판매가 <span class="req">*</span></label>' + money('sellPrice', sellPriceNum, sellPriceHas) + '</div></div>' +
      '<div class="field-row"><div class="field"><label>판매처</label><input type="text" name="sellTo" value="' + esc(q.sellTo || q.to || '') + '" placeholder="예: 당근, 번개장터" autocomplete="off"></div>' +
      '<div class="field"><label>판매 부대비용</label>' + money('sellExtra', sellExtraNum, false) + '<div class="hint">플랫폼 수수료·배송비 등</div></div></div>' +
      '<div class="field"><label id="qs-memo-label">판매 메모</label><textarea name="memo" placeholder="거래 특이사항 등">' + esc(q.memo || '') + '</textarea></div>' +
      '<div class="calc" id="qs-calc"></div>' +
      '</div>' +
      '<div class="btn-stack">' +
      '<button type="submit" class="btn primary block" id="qs-submit">판매완료로 저장</button>' +
      '<a class="btn ghost block" href="#/ledger">취소</a>' +
      '</div>' +
      '</form>';
  }
  function bindQuickSell(q) {
    var form = $('#quick-sell-form');
    if (!form) return;
    var rp = $('#btn-quick-paste');
    if (rp) rp.addEventListener('click', openAiPasteModal);

    var queryName = String(q.name || '').trim();
    var querySpec = String(q.spec || '').trim();
    var queryCat = q.cat || q.category ? normalizeCategory(q.cat || q.category) : '';
    var targetSel = $('#qs-target');
    var matchInfo = $('#qs-match-info');
    var newFields = $('#qs-new-fields');
    var memoLabel = $('#qs-memo-label');
    var submitBtn = $('#qs-submit');
    var userPicked = false;
    var bestMatchId = null;

    function buildOptions(fromSync) {
      var prevVal = targetSel.value;
      var ranked = rankedStockItems(queryName, querySpec, queryCat);
      var top = ranked.length ? ranked[0] : null;
      var hasAutoMatch = !!(top && (queryName || querySpec) && top.score >= 0.28);
      bestMatchId = hasAutoMatch ? top.item.id : null;

      var opts = ranked.map(function (entry, idx) {
        var it = entry.item;
        var prefix = (idx === 0 && hasAutoMatch) ? '★ ' : '';
        var label = prefix + it.name + (it.spec ? ' (' + it.spec + ')' : '') + ' · ' + fmtDate(it.buyDate) + ' · 원가 ' + fmtWon(itemCost(it));
        return '<option value="' + esc(it.id) + '">' + esc(label) + '</option>';
      });
      opts.push('<option value="__new__">+ 새 판매완료 거래로 등록</option>');
      targetSel.innerHTML = opts.join('');

      var nextVal = '__new__';
      if (userPicked && prevVal) {
        var stillExists = prevVal === '__new__' || ranked.some(function (e) { return e.item.id === prevVal; });
        if (stillExists) nextVal = prevVal;
        else nextVal = hasAutoMatch ? top.item.id : (!queryName && !querySpec && top ? top.item.id : '__new__');
      } else {
        if (hasAutoMatch) nextVal = top.item.id;
        else if (!queryName && !querySpec && top) nextVal = top.item.id;
        else nextVal = '__new__';
      }
      targetSel.value = nextVal;
      updateTargetUi();
      if (fromSync) toast('동기화로 보유 기기 목록을 갱신했습니다.');
    }

    function updateTargetUi() {
      var id = targetSel.value;
      var isNew = id === '__new__';
      newFields.hidden = !isNew;
      submitBtn.textContent = isNew ? '새 판매완료 거래로 저장' : '판매완료로 저장';
      memoLabel.textContent = isNew ? '메모' : '추가 메모 (기존 메모 뒤에 이어 붙음)';
      if (isNew) {
        var stockCount = state.data.items.filter(function (it) { return it.status !== 'sold'; }).length;
        var msg = stockCount
          ? (queryName ? '"' + esc(queryName) + '"와 일치하는 보유 기기를 찾지 못했습니다. 위에서 보유 기기를 직접 고르거나, 아래 매입 정보를 입력해 새 판매완료 거래로 등록하세요.' : '새 판매완료 거래로 등록합니다. 보유 기기를 판매 처리하려면 위에서 선택하세요.')
          : '현재 보유 중인 기기가 없습니다. 아래 매입 정보를 입력해 새 판매완료 거래로 바로 등록할 수 있습니다.';
        matchInfo.innerHTML = '<div class="notice warn small" style="margin:8px 0 0">' + msg + '</div>';
      } else {
        var it = findItem(id);
        if (it) {
          var autoTag = (id === bestMatchId && !userPicked) ? ' <span class="badge stock">자동 매칭</span>' : '';
          matchInfo.innerHTML = '<div class="match-box">' +
            '<div class="m-title">' + esc(it.name) + autoTag + '</div>' +
            (it.spec ? '<div class="m-sub">' + esc(it.spec) + '</div>' : '') +
            '<div class="m-sub">매입 ' + esc(fmtDate(it.buyDate)) + (it.buyFrom ? ' · ' + esc(it.buyFrom) : '') + ' · 매입가 ' + fmtWon(it.buyPrice) + (it.buyExtra ? ' + 부대비용 ' + fmtWon(it.buyExtra) : '') + ' = <strong>총 원가 ' + fmtWon(itemCost(it)) + '</strong></div>' +
            (it.memo ? '<div class="m-sub">기존 메모: ' + esc(it.memo) + '</div>' : '') +
            '</div>';
        } else {
          matchInfo.innerHTML = '';
        }
      }
      updateCalc();
    }

    function updateCalc() {
      var f = form.elements;
      var sellPrice = parseMoney(f.sellPrice.value);
      var sellExtra = parseMoney(f.sellExtra.value);
      var sellNet = sellPrice - sellExtra;
      var cost = 0;
      if (targetSel.value === '__new__') {
        cost = parseMoney(f.buyPrice.value) + parseMoney(f.buyExtra.value);
      } else {
        var it = findItem(targetSel.value);
        cost = it ? itemCost(it) : 0;
      }
      var profit = sellNet - cost;
      $('#qs-calc').innerHTML =
        '<div><span>총 원가 (매입가 + 매입 부대비용)</span><span>' + fmtWon(cost) + '</span></div>' +
        '<div><span>판매 실수령 (판매가 − 판매 부대비용)</span><span>' + fmtWon(sellNet) + '</span></div>' +
        '<div class="total"><span>확정수익 미리보기</span><span class="' + (profit >= 0 ? 'good' : 'bad') + '">' + fmtSigned(profit) + '</span></div>';
    }

    targetSel.addEventListener('change', function () {
      userPicked = true;
      updateTargetUi();
    });
    form.addEventListener('input', updateCalc);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = form.elements;
      if (!f.sellPrice.value.trim()) { toast('판매가를 입력하세요.'); f.sellPrice.focus(); return; }
      var sellDate = f.sellDate.value || todayStr();
      var sellPrice = parseMoney(f.sellPrice.value);
      var sellTo = f.sellTo.value.trim();
      var sellExtra = parseMoney(f.sellExtra.value);
      var memoText = f.memo.value.trim();
      var now = nowIso();

      if (targetSel.value === '__new__') {
        var name = f.name.value.trim();
        if (!name) { toast('모델명을 입력하세요.'); f.name.focus(); return; }
        if (!f.buyPrice.value.trim()) { toast('매입가를 입력하세요.'); f.buyPrice.focus(); return; }
        var created = normalizeItem({
          id: uid(),
          category: f.category.value,
          name: name,
          spec: f.spec.value,
          status: 'sold',
          personal: false,
          buyDate: f.buyDate.value || todayStr(),
          buyPrice: parseMoney(f.buyPrice.value),
          buyFrom: f.buyFrom.value,
          buyExtra: parseMoney(f.buyExtra.value),
          sellDate: sellDate,
          sellPrice: sellPrice,
          sellTo: sellTo,
          sellExtra: sellExtra,
          memo: memoText,
          createdAt: now,
          updatedAt: now
        });
        state.data.items.push(created);
        save();
        toast('판매완료 거래를 추가했습니다. (' + fmtSigned(itemProfit(created)) + ')');
        navigateAfterQuickSave('#/ledger');
        return;
      }

      var it = findItem(targetSel.value);
      if (!it || it.status === 'sold') {
        toast('선택한 기기가 이미 판매됐거나 삭제됐습니다. 목록을 갱신합니다.');
        userPicked = false;
        buildOptions(false);
        return;
      }
      var mergedMemo = it.memo ? (memoText ? it.memo + '\n' + memoText : it.memo) : memoText;
      Object.assign(it, normalizeItem(Object.assign({}, it, {
        status: 'sold',
        personal: false,
        sellDate: sellDate,
        sellPrice: sellPrice,
        sellTo: sellTo,
        sellExtra: sellExtra,
        memo: mergedMemo,
        updatedAt: now
      })));
      save();
      toast('판매완료로 저장했습니다. (확정수익 ' + fmtSigned(itemProfit(it)) + ')');
      navigateAfterQuickSave('#/ledger');
    });

    quickSellState = {
      refresh: function (localChanged) {
        updateQuickSyncNotice();
        if (localChanged) buildOptions(true);
      }
    };
    buildOptions(false);
    updateQuickSyncNotice();
  }

  function renderQuickExpense(q) {
    quickSellState = null;
    var dStr = parseSmartDate(q.date || q.buyDate) || todayStr();
    var amtHas = hasMoneyInput(q.amount != null ? q.amount : (q.price != null ? q.price : q.cost));
    var amtNum = amtHas ? parseSmartMoney(q.amount != null ? q.amount : (q.price != null ? q.price : q.cost)) : 0;
    var nameStr = String(q.name || q.title || q.item || '').trim();
    var memoStr = String(q.memo || '').trim();
    return '<div class="notice info"><div class="quick-head"><strong>✨ AI 빠른 등록 · 기타 지출</strong><button type="button" class="btn sm" id="btn-quick-paste">다시 붙여넣기</button></div><div class="small">지출 내용을 확인·수정하고 저장하세요.</div></div>' +
      '<form id="quick-exp-form" class="card" novalidate><h2>지출 정보</h2>' +
      '<div class="field-row"><div class="field"><label>날짜</label><input type="date" name="date" value="' + esc(dStr) + '"></div>' +
      '<div class="field"><label>금액 <span class="req">*</span></label><input type="text" class="money" inputmode="numeric" name="amount" value="' + esc(amtHas ? fmtNum(amtNum) : '') + '" placeholder="0" autocomplete="off"></div></div>' +
      '<div class="field"><label>항목 <span class="req">*</span></label><input type="text" name="name" value="' + esc(nameStr) + '" placeholder="예: 삼성케어플러스 9월" autocomplete="off"></div>' +
      '<div class="field"><label>메모</label><input type="text" name="memo" value="' + esc(memoStr) + '" autocomplete="off"></div>' +
      '<div class="btn-stack">' +
      '<button type="submit" class="btn primary block">지출 저장</button>' +
      '<a class="btn ghost block" href="#/expenses">취소</a>' +
      '</div></form>';
  }
  function bindQuickExpense() {
    var form = $('#quick-exp-form');
    if (!form) return;
    var rp = $('#btn-quick-paste');
    if (rp) rp.addEventListener('click', openAiPasteModal);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = form.elements;
      var v = { date: f.date.value || todayStr(), name: f.name.value.trim(), amount: parseMoney(f.amount.value), memo: f.memo.value };
      if (!v.name) { toast('항목을 입력하세요.'); f.name.focus(); return; }
      if (!f.amount.value.trim()) { toast('금액을 입력하세요.'); f.amount.focus(); return; }
      var now = nowIso();
      state.data.expenses.push(normalizeExpense(Object.assign(v, { id: uid(), createdAt: now, updatedAt: now })));
      save();
      toast('지출을 추가했습니다.');
      navigateAfterQuickSave('#/ledger');
    });
  }
  function bindQuick(r) {
    var mode = quickModeOf(r.query);
    if (mode === 'sell') bindQuickSell(r.query || {});
    else if (mode === 'expense') bindQuickExpense(r.query || {});
    else bindQuickAdd(r.query || {});
  }

  // ---------- 라우터 ----------
  var routes = { ledger: renderLedger, add: renderForm, edit: renderForm, quick: renderQuick, summary: renderSummary, expenses: renderExpenses, settings: renderSettings };
  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '');
    var qIdx = h.indexOf('?');
    var path = qIdx >= 0 ? h.slice(0, qIdx) : h;
    var rawQuery = qIdx >= 0 ? h.slice(qIdx + 1) : '';
    var parts = path.split('/');
    var name = routes[parts[0]] ? parts[0] : 'ledger';
    var params = parts.slice(1).filter(function (s) { return s !== ''; });
    return { name: name, params: params, query: parseQueryString(rawQuery), rawQuery: rawQuery };
  }
  var lastRoute = '';
  function render() {
    var r = parseHash();
    var view = $('#view');
    var key = r.name + '/' + r.params.join('/') + (r.rawQuery ? '?' + r.rawQuery : '');
    if (r.name !== 'quick') quickSellState = null;
    var html = routes[r.name](r.params, r.query);
    if (html === false) return; // 리다이렉트됨
    view.innerHTML = html;
    if (key !== lastRoute) { window.scrollTo(0, 0); }
    lastRoute = key;
    var qMode = r.name === 'quick' ? quickModeOf(r.query) : '';
    $$('.tabbar a').forEach(function (a) {
      var tab = a.dataset.tab;
      var active = tab === r.name ||
        (tab === 'add' && (r.name === 'edit' || (r.name === 'quick' && qMode !== 'expense'))) ||
        (tab === 'expenses' && r.name === 'quick' && qMode === 'expense');
      a.classList.toggle('active', active);
      if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    bindView(r);
    updateBadge();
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
    if (!all.length && !sync.cfg) {
      html += '<div class="notice info"><strong>처음 오셨군요.</strong> 장부는 이 기기의 이 브라우저(' + esc(browserName()) + ')에 저장됩니다. 갤럭시·아이폰 등 다른 기기에서도 같은 장부를 보려면 <a href="#/settings">설정 → 기기 간 동기화</a>를 연결하세요.</div>';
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
    var aiBar = editing ? '' :
      '<div class="card ai-paste-card">' +
      '<button type="button" class="btn ai-btn block" id="btn-ai-paste">✨ AI 정리 내용 붙여넣기</button>' +
      '<p class="tiny muted" style="margin:6px 0 0;text-align:center;word-break:keep-all">#/quick 링크 · JSON · 한국어 요약(만원·천원 포함) 자동 인식</p>' +
      '</div>';
    return aiBar + '<form id="item-form" novalidate>' +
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
    var aiPasteBtn = $('#btn-ai-paste');
    if (aiPasteBtn) aiPasteBtn.addEventListener('click', openAiPasteModal);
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
        markDeleted('item', id);
        save();
        toast('삭제했습니다.');
        location.hash = '#/ledger';
      });
    });
    var first = form.elements.name;
    if (!editing && first && !env.ios) setTimeout(function () { if (!$('#modal-root').innerHTML && parseHash().name === 'add') first.focus(); }, 50);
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
          markDeleted('expense', b.dataset.del);
          if (state.editingExpense === b.dataset.del) state.editingExpense = null;
          save(); render(); toast('삭제했습니다.');
        });
      });
    });
  }

  // ---------- 화면: 설정 ----------
  var deferredInstall = null;
  function renderSyncCard() {
    var html = '<div class="card" id="sync-card"><h2>기기 간 동기화 <small>GitHub 비공개 저장소</small></h2>';
    if (sync.cfg) {
      html += '<div class="notice info small" style="margin-bottom:10px"><strong>연결됨:</strong> ' + esc(sync.cfg.owner) + '/' + esc(sync.cfg.repo) + '<br>상태: <span id="sync-status">' + syncStatusHtml() + '</span></div>' +
        '<p class="small muted">이 기기에서 적은 내용은 몇 초 안에 저장소에 올라가고, 다른 기기는 앱을 열 때(그리고 2분마다) 자동으로 받아옵니다. 두 기기에서 각각 적어도 합쳐지며, 삭제도 반영됩니다.</p>' +
        '<div class="btn-stack">' +
        '<button type="button" class="btn primary" id="btn-sync-now">지금 동기화</button>' +
        '<button type="button" class="btn" id="btn-sync-link">다른 기기용 설정 링크 복사</button>' +
        '<button type="button" class="btn danger" id="btn-sync-off">연결 해제 (이 기기만)</button>' +
        '</div>' +
        '<p class="tiny muted" style="margin:8px 0 0">설정 링크에는 토큰이 들어 있습니다. 카카오톡 "나와의 채팅" 등 <strong>내 기기로만</strong> 보내고, 다른 기기에서 링크를 열어 연결한 뒤에는 메시지를 지우세요.</p>';
    } else {
      html += '<p class="small muted">갤럭시·아이폰 등 여러 기기에서 <strong>같은 장부</strong>를 쓰려면, 본인 GitHub 계정의 <strong>비공개(Private)</strong> 저장소에 장부 파일을 자동으로 올리고 내려받도록 연결하세요. 무료이며, 장부는 본인 계정 안에만 저장됩니다. 발급 방법은 설명서의 "기기 간 동기화"를 보세요.</p>' +
        '<form id="sync-form" novalidate>' +
        '<div class="field"><label>GitHub 아이디</label><input type="text" name="owner" value="' + esc(defaultOwner()) + '" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="예: my-github-id"></div>' +
        '<div class="field"><label>비공개 저장소 이름</label><input type="text" name="repo" value="resale-ledger-data" autocomplete="off" autocapitalize="none" spellcheck="false"></div>' +
        '<div class="field"><label>토큰 (Fine-grained personal access token)</label><input type="password" name="token" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="github_pat_로 시작"><div class="hint">저장소 접근: 위 저장소만 · 권한: Contents → Read and write</div></div>' +
        '<button type="submit" class="btn primary block">연결 확인 후 동기화 시작</button>' +
        '</form>' +
        '<p class="tiny muted" style="margin:8px 0 0">이미 다른 기기에서 연결했다면, 그 기기의 설정에서 "다른 기기용 설정 링크 복사"로 링크를 만들어 이 기기에서 열면 입력 없이 연결됩니다.</p>';
    }
    return html + '</div>';
  }
  function renderAiCard() {
    return '<div class="card" id="ai-card"><h2>AI 채팅창 자동 입력 <small>Gemini · ChatGPT · Claude</small></h2>' +
      '<p class="small muted">평소 쓰는 AI 채팅창에 매입·판매·지출 내용을 말하면, 클릭 한 번으로 장부에 입력되는 링크(<code>#/quick?...</code>)와 복사용 요약을 만들어 줍니다. 아래 프롬프트를 복사해 AI 지침에 한 번만 넣어두세요.</p>' +
      '<div class="btn-stack">' +
      '<button type="button" class="btn primary" id="btn-copy-gemini">Gemini 스킬(Gem) 프롬프트 복사</button>' +
      '<button type="button" class="btn" id="btn-copy-chatgpt">ChatGPT 프롬프트 복사</button>' +
      '<button type="button" class="btn" id="btn-copy-claude">Claude 프롬프트 복사</button>' +
      '<button type="button" class="btn ai-btn" id="btn-settings-ai-paste">✨ AI 정리 내용 붙여넣기</button>' +
      '</div>' +
      '<details class="ai-details"><summary>사용 방법 · 지원 기능 보기</summary>' +
      '<ul>' +
      '<li><strong>매입/추가</strong>(<code>mode=add</code>): 분류·모델명·매입가·부대비용·사은품(0원 주변기기 재고 동시 등록)</li>' +
      '<li><strong>판매완료</strong>(<code>mode=sell</code>): 보유 기기 자동 유사도 매칭 + 확정수익 미리보기</li>' +
      '<li><strong>기타 지출</strong>(<code>mode=expense</code>): 날짜·항목·금액 빠른 등록</li>' +
      '<li>AI 앱에서 링크가 바로 열리지 않으면 응답을 복사해 <strong>✨ AI 정리 내용 붙여넣기</strong>에 붙여넣으세요.</li>' +
      '</ul></details>' +
      '<p class="tiny muted" style="margin:8px 0 0">앱은 외부 AI 서버와 직접 통신하지 않습니다. 사용자가 AI 응답 링크를 열거나 붙여넣을 때만 이 브라우저 안에서 처리합니다.</p>' +
      '</div>';
  }
  function renderSettings() {
    var d = state.data;
    var url = appUrl();
    var est = state.storageEstimate;
    var html = '';
    html += renderSyncCard();
    html += renderAiCard();
    html += '<div class="card"><h2>앱 링크 공유</h2>' +
      '<p class="small muted">아래 주소를 카카오톡 "나와의 채팅"이나 다른 사람에게 보내면, 받은 사람은 링크를 눌러 바로 이 앱을 쓸 수 있습니다. 공유되는 것은 <strong>앱 주소와 소개 문구뿐</strong>이며, 내 장부 내용은 포함되지 않습니다. 링크를 연 사람에게는 빈 장부가 열립니다.</p>' +
      '<div class="urlbox" id="app-url">' + esc(url) + '</div>' +
      '<div class="btn-grid"><button type="button" class="btn primary" id="btn-copy-link">앱 링크 복사</button><button type="button" class="btn" id="btn-share">공유하기</button></div>' +
      '<p class="tiny muted" style="margin:8px 0 0">공유하기는 지원되는 휴대폰에서 공유창을 엽니다. 지원되지 않으면 링크 복사로 대신합니다.</p>' +
      '</div>';
    html += '<div class="card"><h2>장부 데이터 안내</h2>' +
      (sync.cfg
        ? '<div class="notice info small" style="margin-bottom:10px">이 기기의 장부는 <strong>' + esc(sync.cfg.owner) + '/' + esc(sync.cfg.repo) + '</strong> 비공개 저장소와 동기화됩니다. 앱 주소를 다른 사람이 열어도 내 장부는 보이지 않습니다(토큰이 있는 기기만 접근).</div>'
        : '<div class="notice warn small" style="margin-bottom:10px"><strong>기기 간 자동 동기화가 꺼져 있습니다.</strong> 장부는 지금 사용 중인 이 기기의 이 브라우저(' + esc(browserName()) + ')에만 저장됩니다. 같은 주소를 다른 기기나 다른 브라우저에서 열면 빈 장부가 보입니다. 위의 "기기 간 동기화"를 연결하면 해결됩니다.</div>') +
      '<div class="kv"><div class="k">저장 위치</div><div>' + esc(browserName()) + ' · 이 기기' + (sync.cfg ? ' + GitHub 비공개 저장소' : '') + '</div>' +
      '<div class="k">거래 기록</div><div>' + d.items.length + '건</div>' +
      '<div class="k">기타 지출</div><div>' + d.expenses.length + '건</div>' +
      '<div class="k">마지막 백업</div><div>' + esc(fmtDateTime(d.settings.lastBackupAt)) + '</div>' +
      (est ? '<div class="k">저장 공간</div><div>' + est + '</div>' : '') +
      '</div>' +
      (env.ios ? '<p class="tiny muted" style="margin:10px 0 0">아이폰은 Safari와 홈 화면에 추가한 앱의 저장 공간이 서로 다릅니다. 동기화를 켰다면 홈 화면 앱에서 설정 링크로 한 번 더 연결하고, 아니면 백업 → 복원을 이용하세요.</p>' : '') +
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
      '<div class="kv"><div class="k">이름</div><div>' + APP_NAME + '</div><div class="k">버전</div><div>' + APP_VERSION + '</div><div class="k">데이터 전송</div><div>' + (sync.cfg ? '내 GitHub 비공개 저장소로만 (동기화)' : '없음 (외부 서버로 어떤 데이터도 보내지 않음)') + '</div><div class="k">오프라인</div><div>' + (state.swReady ? '지원 (한 번 열어두면 인터넷 없이도 실행)' : '이 브라우저에서는 미지원 또는 준비 중') + '</div></div>' +
      '<div class="btn-stack" style="margin-top:12px"><button type="button" class="btn" id="btn-reload">최신 버전으로 새로고침</button><button type="button" class="btn danger" id="btn-wipe">이 기기의 장부 전체 삭제</button></div>' +
      '</div>';
    return html;
  }
  function bindSettings() {
    var on = function (sel, fn) { var el = $(sel); if (el) el.addEventListener('click', fn); };
    on('#btn-copy-gemini', function () {
      copyText(aiPromptText('gemini')).then(function (ok) {
        toast(ok ? 'Gemini 스킬(Gem) 프롬프트를 복사했습니다. Gemini Gem 지침에 붙여넣으세요.' : '복사에 실패했습니다.', { duration: 3500 });
      });
    });
    on('#btn-copy-chatgpt', function () {
      copyText(aiPromptText('chatgpt')).then(function (ok) {
        toast(ok ? 'ChatGPT 프롬프트를 복사했습니다. 맞춤 지침이나 채팅창에 붙여넣으세요.' : '복사에 실패했습니다.', { duration: 3500 });
      });
    });
    on('#btn-copy-claude', function () {
      copyText(aiPromptText('claude')).then(function (ok) {
        toast(ok ? 'Claude 프롬프트를 복사했습니다. 프로젝트 지침이나 채팅창에 붙여넣으세요.' : '복사에 실패했습니다.', { duration: 3500 });
      });
    });
    on('#btn-settings-ai-paste', openAiPasteModal);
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
      modal({ title: '장부 전체 삭제', html: '<p>이 기기·브라우저에 저장된 거래 <strong>' + state.data.items.length + '건</strong>과 기타 지출 <strong>' + state.data.expenses.length + '건</strong>을 모두 지웁니다.</p>' + (sync.cfg ? '<p class="small">동기화 연결도 이 기기에서 해제됩니다. GitHub 저장소의 사본과 다른 기기의 장부는 지워지지 않습니다.</p>' : '') + '<p class="bad"><strong>되돌릴 수 없습니다.</strong> 먼저 백업 파일을 저장했는지 확인하세요.</p>',
        actions: [{ label: '취소', value: false }, { label: '모두 삭제', value: true, kind: 'danger' }], dismissValue: false }).then(function (ok) {
        if (!ok) return;
        disconnectSync();
        state.data = emptyData();
        save({ silent: true });
        toast('장부를 모두 삭제했습니다.');
        render();
      });
    });
    var rf = $('#restore-file');
    if (rf) rf.addEventListener('change', function () { var f = rf.files && rf.files[0]; rf.value = ''; restoreFromFile(f); });
    // 동기화
    var sf = $('#sync-form');
    if (sf) sf.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = sf.elements;
      var btn = sf.querySelector('button[type=submit]');
      btn.disabled = true;
      connectSync(f.owner.value, f.repo.value, f.token.value).then(function () { btn.disabled = false; });
    });
    on('#btn-sync-now', function () { runSync('manual').then(function (ok) { toast(ok ? '동기화했습니다.' : '동기화 실패: ' + sync.error, { duration: 4000 }); }); });
    on('#btn-sync-link', function () {
      confirmModal('다른 기기용 설정 링크', '이 링크에는 동기화 토큰이 들어 있습니다. 내 다른 기기(카카오톡 나와의 채팅 등)로만 보내고, 연결한 뒤에는 메시지를 지우세요.', '링크 복사').then(function (ok) {
        if (!ok) return;
        copyText(syncSetupLink()).then(function (done) { toast(done ? '설정 링크를 복사했습니다. 다른 기기에서 열어 "연결"을 누르세요.' : '복사에 실패했습니다.', { duration: 4000 }); });
      });
    });
    on('#btn-sync-off', function () {
      confirmModal('동기화 연결 해제', '이 기기의 동기화 연결만 끊습니다. 이 기기의 장부와 GitHub 저장소의 사본, 다른 기기의 장부는 그대로 남습니다.', '연결 해제', true).then(function (ok) {
        if (!ok) return;
        disconnectSync();
        toast('동기화 연결을 해제했습니다.');
        render();
      });
    });
    if (navigator.storage && navigator.storage.estimate && !state.storageEstimate) {
      navigator.storage.estimate().then(function (e) {
        if (e && e.usage != null) {
          var kb = Math.round(e.usage / 1024);
          state.storageEstimate = (kb < 1024 ? kb + ' KB' : (kb / 1024).toFixed(1) + ' MB') + ' 사용';
          if (parseHash().name === 'settings' && !$('#sync-form input[name=token]:focus')) render();
        }
      }).catch(function () { /* ignore */ });
    }
  }

  // ---------- 인앱 브라우저 안내 ----------
  function externalIntentUrl(url) {
    var u = new URL(url);
    var scheme = u.protocol ? u.protocol.replace(':', '') : 'https';
    var safeHash = u.hash ? '#' + u.hash.slice(1).replace(/#/g, '%23') : '';
    return 'intent://' + u.host + u.pathname + u.search + safeHash + '#Intent;scheme=' + scheme + ';action=android.intent.action.VIEW;end';
  }
  function openExternal() {
    var url = externalUrl();
    var isQuick = (location.hash || '').indexOf('#/quick') === 0;
    if (env.kakao) {
      // 카카오톡 내장 브라우저에서 기본 브라우저로 열기 (#/quick 해시 유지)
      location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(url);
      setTimeout(function () {
        modal({ title: '기본 브라우저에서 열기', html: '<p>자동으로 열리지 않으면 아래 방법으로 여세요.</p><ul class="list-plain">' +
          (env.android ? '<li>카카오톡 화면 오른쪽 위/아래 <strong>⋮</strong> 또는 <strong>공유</strong> 버튼 → <strong>다른 브라우저로 열기</strong></li>' : '') +
          (env.ios ? '<li>화면 아래 <strong>공유(□↑)</strong> 또는 <strong>⋯</strong> 버튼 → <strong>Safari로 열기</strong></li>' : '') +
          '<li>또는 "' + (isQuick ? '링크 복사' : '앱 링크 복사') + '"로 주소를 복사해 Chrome·Safari 주소창에 붙여넣기</li></ul>' });
      }, 1200);
      return;
    }
    if (env.android) {
      location.href = externalIntentUrl(url);
      return;
    }
    modal({ title: '기본 브라우저에서 열기', body: '화면의 공유 또는 메뉴 버튼에서 "Safari로 열기" 또는 "브라우저에서 열기"를 선택하세요. 또는 "' + (isQuick ? '링크 복사' : '앱 링크 복사') + '"로 주소를 복사해 브라우저 주소창에 붙여넣으세요.' });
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
    $('#banner-copy').addEventListener('click', function () {
      if ((location.hash || '').indexOf('#/quick') === 0) {
        copyText(externalUrl()).then(function (ok) {
          toast(ok ? '등록 링크를 복사했습니다. Chrome·Safari 주소창에 붙여넣으세요.' : '복사에 실패했습니다.');
        });
      } else {
        copyAppLink();
      }
    });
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
    else if (r.name === 'quick') bindQuick(r);
    else if (r.name === 'expenses') bindExpenses();
    else if (r.name === 'settings') bindSettings();
  }

  // ---------- PWA ----------
  function setupPwa() {
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredInstall = e;
      if (parseHash().name === 'settings' && !$('#sync-form input[name=token]:focus')) render();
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
  loadSync();
  showInAppBanner();
  window.addEventListener('hashchange', render);
  var badge = $('#storage-badge');
  if (badge) { badge.style.cursor = 'pointer'; badge.addEventListener('click', function () { location.hash = '#/settings'; }); }
  var viaSetupLink = handleSetupLink();
  render();
  setupPwa();
  setupSyncTriggers();
  if (!viaSetupLink) runSync('start');

  // 디버깅/검증용 (개인정보 없음)
  window.__ledger = { version: APP_VERSION, appUrl: appUrl, externalUrl: externalUrl, externalIntentUrl: externalIntentUrl, parseAi: parseAiInput, stats: function () { return calcStats(state.data.items); }, count: function () { return { items: state.data.items.length, expenses: state.data.expenses.length, deleted: (state.data.deleted || []).length }; }, syncStatus: function () { return { status: sync.status, error: sync.error, lastSyncAt: sync.lastSyncAt, connected: !!sync.cfg }; }, sync: function () { return runSync('debug'); } };
})();
