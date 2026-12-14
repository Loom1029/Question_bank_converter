(function () {
  'use strict';

  var TYPE_ORDER = ['single', 'multi', 'judge', 'short', 'case'];
  var TYPE_NAMES = { single: '单选题', multi: '多选题', judge: '判断题', short: '简答题', case: '材料分析题' };
  var TYPE_ICONS = { single: 'A', multi: '多', judge: '判', short: '简', case: '材' };
  var LETTERS = 'ABCDEFGH';

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function cleanName(value) {
    return String(value == null ? '' : value).replace(/\s+/g, '');
  }
  function hashString(text) {
    var h = 2166136261;
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }
  function shuffle(list) {
    var arr = list.slice();
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }
  function sortLetters(value) {
    return String(value || '').toUpperCase().replace(/[^A-H]/g, '').split('')
      .filter(function (c, i, a) { return a.indexOf(c) === i; }).sort().join('');
  }

  function createPlayer(bank) {
    bank = bank || {};
    var items = Array.isArray(bank.items) ? bank.items.filter(function (it) { return it && it.stem; }) : [];
    var sections = Array.isArray(bank.sections) ? bank.sections.slice() : [];
    if (!sections.length) sections = [{ title: '题库', idx: 0 }];
    sections.forEach(function (sec, idx) { sec.idx = idx; });
    var byId = {};
    items.forEach(function (it, idx) {
      if (it.id == null) it.id = idx + 1;
      byId[it.id] = it;
    });
    var presentTypes = TYPE_ORDER.filter(function (t) { return items.some(function (it) { return it.type === t; }); });
    if (!presentTypes.length) presentTypes = TYPE_ORDER.slice();
    var fingerprint = [bank.title || '', items.length, items.length ? items[0].stem : '', items.length ? items[items.length - 1].stem : ''].join('|');
    var storageKey = 'quiz-note:' + hashString(fingerprint);

    function loadStore() {
      try {
        var raw = localStorage.getItem(storageKey);
        var parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch (err) { return {}; }
    }
    var saved = loadStore();
    var state = {
      ans: (saved.ans && typeof saved.ans === 'object') ? saved.ans : {},
      wrong: (saved.wrong && typeof saved.wrong === 'object') ? saved.wrong : {},
      sec: -1,
      types: presentTypes.slice(),
      kw: '',
      recite: false,
      pos: 0,
      mode: '',
      poolIds: null,
      exam: null,
      examAns: {},
      wrongFresh: {},
      pending: {},
      revealed: {},
      timerId: null,
      autoTimer: null,
      autoNext: saved.autoNext !== false,
      view: 'quiz'
    };

    Object.keys(state.ans).forEach(function (id) { if (!byId[id]) delete state.ans[id]; });
    Object.keys(state.wrong).forEach(function (id) { if (!byId[id]) delete state.wrong[id]; });

    function saveStore() {
      try {
        localStorage.setItem(storageKey, JSON.stringify({ ans: state.ans, wrong: state.wrong, autoNext: state.autoNext }));
      } catch (err) { /* localStorage may be unavailable on file:// */ }
    }

    var root = document.getElementById('quiz-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'quiz-root';
      document.body.appendChild(root);
    }

    var title = bank.title || '题库练习';
    var subtitleTypes = presentTypes.map(function (t) { return TYPE_NAMES[t]; }).join(' / ');
    root.innerHTML =
      '<header class="app-header">' +
        '<div class="header-inner">' +
          '<div class="header-top">' +
            '<div class="header-title-wrap">' +
              '<div class="eyebrow">OFFLINE PRACTICE</div>' +
              '<div class="title-line">' +
                '<h1 class="app-title">' + esc(title) + ' · 题库练习</h1>' +
                '<button class="btn btn-glass btn-sm chapter-entry-btn" id="btnOpenChapters" aria-controls="sidebar" aria-label="选择章节">章节 ▾</button>' +
              '</div>' +
              '<div class="app-sub">共 ' + items.length + ' 道题 · ' + sections.length + ' 个专题 <span class="app-sub-types">· ' + esc(subtitleTypes) + '</span><span class="app-sub-save"> · 进度保存在本机</span></div>' +
            '</div>' +
            '<div class="header-actions">' +
              '<button class="btn btn-light btn-sm" id="btnExam">开始模拟考试</button>' +
              '<button class="btn btn-glass btn-sm" id="btnWrong">错题重练</button>' +
              '<button class="btn btn-glass btn-sm" id="btnRand">随机抽 20 题</button>' +
              '<button class="btn btn-glass btn-sm" id="btnReset">清空进度</button>' +
            '</div>' +
          '</div>' +
          '<div class="header-stats">' +
            '<span class="stat">已做 <b id="sDone">0</b></span>' +
            '<span class="stat">答对 <b id="sOk">0</b></span>' +
            '<span class="stat">正确率 <b id="sRate">-</b></span>' +
            '<span class="stat">错题 <b id="sWrong">0</b></span>' +
            '<span class="header-progress" title="总体进度"><i id="sBar"></i></span>' +
            '<span class="exam-chip" id="examTimer">剩余 00:00</span>' +
          '</div>' +
        '</div>' +
      '</header>' +
      '<div class="app-wrap">' +
        '<div class="side-backdrop" id="sideBackdrop" aria-hidden="true"></div>' +
        '<aside class="sidebar" id="sidebar">' +
          '<div class="side-mobile-head"><span>筛选与设置</span><button class="modal-close" id="sideClose" aria-label="关闭筛选">×</button></div>' +
          '<section class="side-block">' +
            '<h3 class="side-title">专题范围 <small id="secHint"></small></h3>' +
            '<div class="sec-list" id="secList"></div>' +
          '</section>' +
          '<section class="side-block">' +
            '<h3 class="side-title">题型 <small>可多选</small></h3>' +
            '<div class="chip-row" id="typeChips"></div>' +
          '</section>' +
          '<section class="side-block">' +
            '<h3 class="side-title">搜索题目</h3>' +
            '<div class="search-box"><input id="kw" placeholder="输入关键词，如：法治" autocomplete="off"><span class="search-icon">⌕</span></div>' +
          '</section>' +
          '<section class="side-block">' +
            '<p class="side-hint">快捷键：<kbd>1</kbd>–<kbd>4</kbd> 选择选项，<kbd>T</kbd>/<kbd>F</kbd> 判断，<kbd>Enter</kbd> 下一题，<kbd>Shift</kbd>+<kbd>Enter</kbd> 上一题。<br>背题模式下直接显示答案与参考要点，不记录作答。</p>' +
          '</section>' +
          '<section class="side-block side-actions">' +
            '<button class="btn btn-ghost btn-sm" id="btnAuto" aria-pressed="true">自动下一题：开</button>' +
            '<button class="btn btn-ghost btn-sm" id="btnRecite">背题模式：关</button>' +
          '</section>' +
        '</aside>' +
        '<main class="main-col">' +
          '<div class="top-strip" id="topStrip"></div>' +
          '<div class="question-card" id="qbox"></div>' +
        '</main>' +
      '</div>' +
      '<footer class="app-footer"><div class="footer-inner">' +
        '<span>题库来源：' + esc(bank.sourceName || title) + ' · 本页面完全离线，作答记录仅保存在本机浏览器</span>' +
        '<span>共 ' + items.length + ' 题，祝复习顺利。</span>' +
      '</div></footer>' +
      '<div class="pager-dock" id="pagerDock" aria-label="切题">' +
        '<button class="dock-btn dock-prev" id="dockPrev" aria-label="上一题">← 上一题</button>' +
        '<span class="dock-pos" id="dockPos">1 / ' + items.length + '</span>' +
        '<button class="dock-btn dock-next" id="dockNext" aria-label="下一题">下一题 →</button>' +
      '</div>' +
      '<div id="modalHost"></div><div class="toast-host" id="toastHost" aria-live="polite"></div>';

    var qbox = root.querySelector('#qbox');
    var modalHost = root.querySelector('#modalHost');
    var toastHost = root.querySelector('#toastHost');

    function $(id) { return root.querySelector('#' + id); }

    function toast(message) {
      Array.prototype.forEach.call(toastHost.children, function (old) {
        if (old.textContent === message) old.remove();
      });
      var el = document.createElement('div');
      el.className = 'toast';
      el.textContent = message;
      toastHost.appendChild(el);
      while (toastHost.children.length > 2) toastHost.firstChild.remove();
      setTimeout(function () { el.remove(); }, 2600);
    }

    function isNarrow() {
      return window.matchMedia ? window.matchMedia('(max-width: 960px)').matches : window.innerWidth <= 960;
    }
    function openSidebar(fromChapters) {
      if (!isNarrow()) return;
      clearAutoAdvance();
      if (fromChapters) {
        var sidebar = $('sidebar');
        if (sidebar) sidebar.scrollTop = 0;
      }
      document.body.classList.add('side-open');
      var close = $('sideClose');
      if (close) close.focus();
    }
    function closeSidebar() {
      document.body.classList.remove('side-open');
    }
    function clearAutoAdvance() {
      if (state.autoTimer) {
        clearTimeout(state.autoTimer);
        state.autoTimer = null;
      }
    }
    function scheduleAutoAdvance(it, rec) {
      clearAutoAdvance();
      if (!rec || !state.autoNext || state.recite || state.exam) return;
      if (it.type !== 'single' && it.type !== 'multi' && it.type !== 'judge') return;
      var list = currentList();
      if (state.pos >= list.length - 1) return;
      var expectedId = it.id, expectedPos = state.pos;
      var delay = rec.ok ? 900 : 1800;
      if (it.type === 'multi') delay += 150;
      state.autoTimer = setTimeout(function () {
        state.autoTimer = null;
        if (!state.autoNext || state.recite || state.exam) return;
        var now = currentList();
        if (state.pos !== expectedPos || !now[state.pos] || now[state.pos].id !== expectedId) return;
        if (state.pos >= now.length - 1) return;
        state.pos++;
        renderQuestion();
        bringQuestionIntoView();
      }, delay);
    }
    function bringQuestionIntoView() {
      var rect = qbox.getBoundingClientRect();
      if (rect.top >= 0) return;
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: Math.max(0, window.scrollY + rect.top - 12), behavior: reduce ? 'auto' : 'smooth' });
    }

    function recOf(it) {
      var rec;
      if (state.mode === 'wrong') rec = state.wrongFresh[it.id];
      else rec = state.exam ? state.examAns[it.id] : state.ans[it.id];
      if (!rec) return null;
      if (typeof rec === 'object') return rec;
      if (rec === 'self-ok' || rec === 'self-bad') return { v: rec, ok: rec === 'self-ok' };
      return { v: rec, ok: false };
    }
    function normalizeObjective(rec, type) {
      if (!rec) return '';
      var v = rec.v;
      if (v == null) return '';
      if (type === 'judge') return v === true || v === 'T' || v === 'true' ? 'T' : (v === false || v === 'F' || v === 'false' ? 'F' : '');
      return sortLetters(v);
    }
    function correctLetter(it) { return it.type === 'judge' ? (it.ans === 'T' ? 'T' : (it.ans === 'F' ? 'F' : '')) : sortLetters(it.ans); }
    function checkObjective(it, value) {
      if (!value) return false;
      if (it.type === 'multi') {
        var a = sortLetters(value), b = sortLetters(it.ans);
        return a.length > 0 && a === b;
      }
      return value === (it.type === 'judge' ? (it.ans === 'T' ? 'T' : 'F') : String(it.ans || '').toUpperCase().slice(0, 1));
    }
    function answerText(it, value) {
      if (it.type === 'judge') return value === 'T' ? '正确' : (value === 'F' ? '错误' : '未作答');
      return value ? String(value) : '未作答';
    }
    function correctText(it) {
      if (it.type === 'judge') return it.ans === 'T' ? '正确' : (it.ans === 'F' ? '错误' : '未提供');
      return it.ans || '未提供';
    }
    function hasBlank(value) { return /[（(]\s*[）)]/.test(String(value || '')); }

    function updateStats() {
      var done = 0, ok = 0;
      items.forEach(function (it) {
        var rec = state.ans[it.id];
        if (rec) {
          done++;
          if (rec.ok) ok++;
        }
      });
      var wrong = 0;
      items.forEach(function (it) { if (state.wrong[it.id]) wrong++; });
      var rate = done ? Math.round(ok / done * 100) + '%' : '-';
      $('sDone').textContent = done;
      $('sOk').textContent = ok;
      $('sRate').textContent = rate;
      $('sWrong').textContent = wrong;
      $('sBar').style.width = (items.length ? Math.round(done / items.length * 100) : 0) + '%';
    }

    function baseFiltered() {
      var kw = state.kw.trim().toLowerCase();
      return items.filter(function (it) {
        if (state.sec >= 0 && it.sec !== state.sec) return false;
        if (state.types.indexOf(it.type) < 0) return false;
        if (!kw) return true;
        var hay = [it.stem, it.secTitle, it.ref, it.explanation].concat(it.extra || [])
          .concat((it.opts || []).map(function (o) { return o.k + ' ' + o.t; })).join(' ').toLowerCase();
        return hay.indexOf(kw) >= 0;
      });
    }
    function currentList() {
      if (state.mode === 'exam' && state.exam) {
        return state.exam.ids.map(function (id) { return byId[id]; }).filter(Boolean);
      }
      if (state.poolIds) return state.poolIds.map(function (id) { return byId[id]; }).filter(Boolean);
      return baseFiltered();
    }

    function stopTimer() {
      if (state.timerId) { clearInterval(state.timerId); state.timerId = null; }
    }
    function beginTimer() {
      stopTimer();
      function tick() {
        if (!state.exam) return;
        var left = state.exam.end - Date.now();
        if (left <= 0) {
          $('examTimer').textContent = '时间到';
          finishExam(true);
          return;
        }
        var m = Math.floor(left / 60000), s = Math.floor(left % 60000 / 1000);
        $('examTimer').textContent = '剩余 ' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
      }
      tick();
      state.timerId = setInterval(tick, 1000);
    }

    function leaveSpecial(silent) {
      if (state.exam && !silent) {
        if (!window.confirm('考试进行中，离开将退出本场考试且不记录本次作答，确定吗？')) return false;
      }
      stopTimer();
      state.exam = null;
      state.mode = '';
      state.poolIds = null;
      state.examAns = {};
      state.wrongFresh = {};
      state.pending = {};
      state.pos = 0;
      state.view = 'quiz';
      document.body.classList.remove('exam-on');
      return true;
    }

    function renderSide(updateSearch) {
      var secList = $('secList');
      var counts = {};
      items.forEach(function (it) { counts[it.sec] = (counts[it.sec] || 0) + 1; });
      var doneBySec = {};
      items.forEach(function (it) { if (state.ans[it.id]) doneBySec[it.sec] = (doneBySec[it.sec] || 0) + 1; });
      var html = '<button class="sec-item' + (state.sec < 0 ? ' on' : '') + '" data-s="-1"><span class="sec-name">全部专题</span><span class="sec-count">' + items.length + ' 题</span></button>';
      sections.forEach(function (sec) {
        var total = counts[sec.idx] || 0;
        var done = doneBySec[sec.idx] || 0;
        html += '<button class="sec-item' + (state.sec === sec.idx ? ' on' : '') + '" data-s="' + sec.idx + '" title="' + esc(sec.title) + '"><span class="sec-name">' + esc(sec.title) + '</span><span class="sec-count">' + done + '/' + total + '</span></button>';
      });
      secList.innerHTML = html;
      Array.prototype.forEach.call(secList.querySelectorAll('.sec-item'), function (el) {
        el.addEventListener('click', function () {
          if (state.exam) { toast('考试进行中，请先交卷或退出考试再切换范围'); return; }
          leaveSpecial();
          state.sec = parseInt(el.getAttribute('data-s'), 10);
          state.pos = 0;
          state.view = 'quiz';
          renderAll();
          closeSidebar();
        });
      });
      $('secHint').textContent = state.sec < 0 ? '全部' : '已筛选';

      var typeChips = $('typeChips');
      typeChips.innerHTML = presentTypes.map(function (t) {
        var count = items.filter(function (it) { return it.type === t; }).length;
        return '<button class="chip' + (state.types.indexOf(t) >= 0 ? ' on' : '') + '" data-t="' + t + '">' + TYPE_NAMES[t] + ' ' + count + '</button>';
      }).join('');
      Array.prototype.forEach.call(typeChips.querySelectorAll('.chip'), function (el) {
        el.addEventListener('click', function () {
          if (state.exam) { toast('考试进行中，请先交卷或退出考试再切换题型'); return; }
          leaveSpecial();
          var t = el.getAttribute('data-t');
          var idx = state.types.indexOf(t);
          if (idx >= 0) {
            if (state.types.length <= 1) { toast('至少保留一种题型'); return; }
            state.types.splice(idx, 1);
          } else {
            state.types.push(t);
          }
          state.pos = 0;
          state.view = 'quiz';
          renderAll();
          closeSidebar();
        });
      });
      if (updateSearch) $('kw').value = state.kw;
    }

    function modeInfo() {
      if (state.mode === 'exam' && state.exam) {
        return { cls: 'exam', label: '模拟考试', note: '共 ' + state.exam.total + ' 题 · 考试中答案暂不判定' };
      }
      if (state.mode === 'wrong') return { cls: 'wrong', label: '错题重练', note: '共 ' + (state.poolIds ? state.poolIds.length : 0) + ' 题 · 答对后自动移出错题本' };
      if (state.mode === 'random') return { cls: '', label: '随机抽题', note: '共 ' + (state.poolIds ? state.poolIds.length : 0) + ' 题 · 打乱顺序' };
      return { cls: '', label: '顺序练习', note: '当前筛选范围共 ' + baseFiltered().length + ' 题' };
    }

    function renderTop() {
      var info = modeInfo();
      var html = '<button class="btn btn-xs btn-ghost mobile-filter-btn" id="btnOpenSide">筛选</button>' +
        '<span class="mode-badge ' + info.cls + '">' + esc(info.label) + '</span>' +
        '<span>' + esc(info.note) + '</span><span class="spacer"></span>';
      if (state.mode) {
        html += '<button class="btn btn-xs btn-ghost" id="btnExitMode">' + (state.mode === 'exam' ? '退出考试' : '退出当前组卷') + '</button>';
      }
      if (state.mode === 'exam') {
        html += '<button class="btn btn-xs btn-light" id="btnSubmitExamTop">交卷并评分</button>';
      }
      $('topStrip').innerHTML = html;
      var openSide = $('btnOpenSide');
      if (openSide) openSide.addEventListener('click', function () { openSidebar(); });
      var exit = $('btnExitMode');
      if (exit) exit.addEventListener('click', function () {
        if (state.exam) {
          if (!window.confirm('确定退出本场考试？本次作答不会保存。')) return;
          leaveSpecial(true);
          state.pos = 0;
          renderAll();
        } else {
          leaveSpecial(true);
          state.pos = 0;
          renderAll();
        }
      });
      var topSubmit = $('btnSubmitExamTop');
      if (topSubmit) topSubmit.addEventListener('click', function () { finishExam(false); });
    }

    function renderStrip(list) {
      var html = '<div class="nav-strip" id="navStrip">';
      list.forEach(function (it, idx) {
        var rec = state.mode === 'wrong' ? state.wrongFresh[it.id] : state.ans[it.id];
        var cls = '';
        if (state.exam) {
          var er = state.examAns[it.id];
          if (er && (er.v || er.v === 'T' || er.v === 'F')) cls = 'done';
        } else if (rec) {
          cls = rec.ok ? 'ok' : 'no';
        }
        if (idx === state.pos) cls += ' cur';
        html += '<button class="nav-pill ' + cls + '" data-i="' + idx + '" title="第 ' + (idx + 1) + ' 题">' + (idx + 1) + '</button>';
      });
      html += '</div>';
      return html;
    }

    function renderDock(list) {
      var dock = $('pagerDock'), prev = $('dockPrev'), next = $('dockNext'), pos = $('dockPos');
      if (!dock) return;
      if (!list.length) { dock.classList.add('hidden'); return; }
      dock.classList.remove('hidden');
      prev.disabled = state.pos <= 0;
      next.disabled = state.pos >= list.length - 1;
      pos.textContent = (state.pos + 1) + ' / ' + list.length;
    }

    function selfRow(it, rec) {
      var html = '<div class="self-row"><span class="self-label">自评本题：</span>';
      html += '<button class="btn btn-xs btn-ghost' + (rec && rec.v === 'self-ok' ? ' on-ok' : '') + '" data-self="self-ok">已掌握</button>';
      html += '<button class="btn btn-xs btn-ghost' + (rec && rec.v === 'self-bad' ? ' on-bad' : '') + '" data-self="self-bad">需巩固</button>';
      if (rec && rec.v) {
        html += '<span>' + (rec.v === 'self-ok' ? '已记录：已掌握' : '已记录：需巩固，并加入错题本') + '</span>';
      }
      html += '</div>';
      return html;
    }

    function record(it, value) {
      var rec;
      if (it.type === 'short' || it.type === 'case') {
        if (value !== 'self-ok' && value !== 'self-bad') return;
        rec = { v: value, ok: value === 'self-ok', at: Date.now() };
      } else {
        var v = it.type === 'judge' ? (value === 'T' ? 'T' : (value === 'F' ? 'F' : '')) : (it.type === 'multi' ? sortLetters(value) : String(value || '').toUpperCase().slice(0, 1));
        if (!v) return;
        rec = { v: v, ok: checkObjective(it, v), at: Date.now() };
      }
      state.ans[it.id] = rec;
      if (rec.ok) delete state.wrong[it.id];
      else state.wrong[it.id] = 1;
      if (state.mode === 'wrong') state.wrongFresh[it.id] = rec;
      saveStore();
      return rec;
    }

    function renderQuestion() {
      clearAutoAdvance();
      var list = currentList();
      if (!list.length) {
        renderDock([]);
        var msg = state.mode === 'wrong'
          ? '错题本里暂时没有题目，先去练习吧。'
          : (state.kw ? '没有找到匹配「' + state.kw + '」的题目，换个关键词试试。' : '当前筛选条件下没有题目，请调整专题或题型。');
        qbox.innerHTML = '<div class="empty-state"><div class="empty-icon">◌</div><h3>这里暂时没有题目</h3><p>' + esc(msg) + '</p>' +
          '<div class="btn-row"><button class="btn btn-sm" id="btnResetFilter">重置筛选</button>' +
          (state.mode ? '<button class="btn btn-ghost btn-sm" id="btnExitEmpty">返回全部练习</button>' : '') + '</div></div>';
        var rf = $('btnResetFilter');
        if (rf) rf.addEventListener('click', function () {
          leaveSpecial(true);
          state.sec = -1; state.types = presentTypes.slice(); state.kw = '';
          state.pos = 0; state.view = 'quiz';
          renderAll(); renderSide(true); closeSidebar();
        });
        var ee = $('btnExitEmpty');
        if (ee) ee.addEventListener('click', function () { leaveSpecial(true); state.pos = 0; renderAll(); });
        return;
      }
      if (state.pos < 0) state.pos = 0;
      if (state.pos >= list.length) state.pos = list.length - 1;
      renderDock(list);
      var it = list[state.pos];
      var rec = recOf(it);
      var isExam = state.mode === 'exam';
      var locked = isExam ? false : (!!rec || state.recite);
      var html = renderStrip(list);
      html += '<div class="q-head">' +
        '<span class="tag">' + TYPE_ICONS[it.type] + ' · ' + TYPE_NAMES[it.type] + '</span>' +
        '<span class="tag sec">' + esc(it.secTitle || '') + (it.num ? ' · 第 ' + it.num + ' 题' : '') + '</span>' +
        (state.recite && !isExam ? '<span class="tag warn">背题模式</span>' : '') +
        (isExam ? '<span class="tag warn">交卷前不显示答案</span>' : '') +
        '</div>';
      if (state.recite && !isExam) html += '<div class="recite-banner">背题模式已开启：直接显示正确答案与参考要点，不记录作答。</div>';
      html += '<div class="q-stem"><span class="q-no">' + (state.pos + 1) + '.</span>' + esc(it.stem) + '</div>';
      if (it.extra && it.extra.length) {
        html += '<div class="q-material">' + esc(it.extra.join('\n')) + '</div>';
      }

      var objType = it.type === 'single' || it.type === 'multi' || it.type === 'judge';
      var selected = '';
      if (it.type === 'single' || it.type === 'multi') {
        if (isExam) selected = state.examAns[it.id] ? String(state.examAns[it.id].v || '') : '';
        else if (rec) selected = normalizeObjective(rec, it.type);
        else selected = state.pending[it.id] || '';
      } else if (it.type === 'judge') {
        if (isExam) selected = state.examAns[it.id] ? String(state.examAns[it.id].v || '') : '';
        else if (rec) selected = normalizeObjective(rec, it.type);
      }

      if (it.type === 'single' || it.type === 'multi') {
        var showAnswer = (!isExam && (!!rec || state.recite));
        html += '<div class="q-options">';
        (it.opts || []).forEach(function (o) {
          var cls = 'option';
          var inRight = String(it.ans || '').indexOf(o.k) >= 0;
          var inChosen = selected.indexOf(o.k) >= 0;
          if (isExam) { if (inChosen) cls += ' sel'; }
          else if (state.recite) { if (inRight) cls += ' right'; cls += ' locked'; }
          else if (rec) {
            if (inRight) cls += ' right';
            else if (inChosen) cls += ' wrong';
            cls += ' locked';
          } else if (inChosen) cls += ' sel';
          html += '<button class="' + cls + '" data-k="' + esc(o.k) + '"><span class="key">' + esc(o.k) + '</span><span class="txt">' + esc(o.t) + '</span></button>';
        });
        html += '</div>';
        if (it.type === 'multi' && !isExam && !rec && !state.recite) {
          html += '<div class="q-actions submit-actions"><button class="btn btn-sm" id="btnSubmitOne"' + (selected ? '' : ' disabled') + '>提交本题</button><span class="muted-note" style="color:var(--muted);font-size:12px">多选题可选多个选项后提交</span></div>';
        }
      } else if (it.type === 'judge') {
        var showJudgeAnswer = (!isExam && (!!rec || state.recite));
        html += '<div class="judge-row">';
        ['T', 'F'].forEach(function (v) {
          var cls = 'judge-btn';
          var isRight = (it.ans === 'T') === (v === 'T');
          var isChosen = selected === v;
          if (isExam) { if (isChosen) cls += ' sel'; }
          else if (state.recite) { if (isRight) cls += ' right'; cls += ' locked'; }
          else if (rec) {
            if (isRight) cls += ' right';
            else if (isChosen) cls += ' wrong';
            cls += ' locked';
          } else if (isChosen) cls += ' sel';
          html += '<button class="' + cls + '" data-v="' + v + '">' + (v === 'T' ? '正确' : '错误') + '</button>';
        });
        html += '</div>';
      } else {
        var revealed = !isExam && (!!rec || state.recite || state.revealed[it.id]);
        html += '<div class="subjective-tools">';
        if (revealed) {
          html += '<div class="ref-box"><div class="ref-head">参考答案</div><div class="ref-body">' + esc(it.ref || '暂无参考答案') + '</div></div>';
          if (!isExam && !state.recite) html += selfRow(it, rec);
        } else {
          html += '<div class="btn-row"><button class="btn btn-sm" id="btnReveal">查看参考答案</button><span style="font-size:12px;color:var(--muted)">建议先自己组织答案，再看参考要点</span></div>';
        }
        html += '</div>';
      }

      if (objType && !isExam) {
        if (rec) {
          var msg = rec.ok
            ? '<span>回答正确</span>'
            : '<span>回答错误，正确答案：<b>' + esc(correctText(it)) + '</b>' + (rec.v === '' ? '（未作答）' : '') + '</span>';
          html += '<div class="feedback ' + (rec.ok ? 'ok' : 'no') + '">' + msg + '</div>';
          if (!rec.ok) html += '<div style="margin-top:6px;font-size:12px;color:var(--sub)">本题已自动进入错题本。</div>';
        } else if (state.recite) {
          html += '<div class="feedback info">正确答案：<b>' + esc(correctText(it)) + '</b></div>';
        }
      }
      if (it.explanation && (rec || state.recite) && !isExam) {
        html += '<div class="explanation"><b>解析：</b>' + esc(it.explanation) + '</div>';
      }

      if (isExam) {
        html += '<div class="exam-submit-row"><button class="btn btn-sm" id="btnSubmitExam">交卷并评分</button></div>';
      }
      qbox.innerHTML = html;

      var strip = $('navStrip');
      if (strip) {
        Array.prototype.forEach.call(strip.querySelectorAll('.nav-pill'), function (el) {
          el.addEventListener('click', function () {
            state.pos = parseInt(el.getAttribute('data-i'), 10);
            renderQuestion();
          });
        });
        var cur = strip.querySelector('.nav-pill.cur');
        if (cur) {
          var stripRect = strip.getBoundingClientRect();
          var curRect = cur.getBoundingClientRect();
          var target = strip.scrollLeft + curRect.left - stripRect.left - (strip.clientWidth - curRect.width) / 2;
          strip.scrollLeft = Math.max(0, target);
        }
      }
      bindQuestion(it, list, rec, isExam);
    }

    function chooseMultiValue(it, value, isExam) {
      if (isExam) {
        var cur = state.examAns[it.id] ? sortLetters(state.examAns[it.id].v) : '';
        var next = cur.indexOf(value) >= 0 ? cur.replace(value, '') : sortLetters(cur + value);
        state.examAns[it.id] = { v: next };
        renderQuestion();
      } else if (!recOf(it) && !state.recite) {
        var pending = state.pending[it.id] || '';
        state.pending[it.id] = pending.indexOf(value) >= 0 ? pending.replace(value, '') : sortLetters(pending + value);
        renderQuestion();
      }
    }
    function chooseObjective(it, value) {
      if (state.mode === 'exam') {
        if (it.type === 'multi') { chooseMultiValue(it, value, true); return; }
        state.examAns[it.id] = { v: value };
        renderQuestion();
        return;
      }
      if (state.recite || recOf(it)) { if (state.recite) toast('背题模式已锁定作答，可关闭背题模式后练习'); return; }
      if (it.type === 'multi') { chooseMultiValue(it, value, false); return; }
      var saved = record(it, value);
      renderAll();
      scheduleAutoAdvance(it, saved);
    }

    function moveQuestion(delta) {
      var list = currentList();
      var target = state.pos + delta;
      if (target < 0 || target >= list.length) return;
      state.pos = target;
      renderQuestion();
      bringQuestionIntoView();
    }

    function bindQuestion(it, list, rec, isExam) {
      Array.prototype.forEach.call(qbox.querySelectorAll('.option:not(.locked)'), function (el) {
        el.addEventListener('click', function () {
          var k = el.getAttribute('data-k');
          if (state.recite || (!isExam && recOf(it))) return;
          chooseObjective(it, k);
        });
      });
      Array.prototype.forEach.call(qbox.querySelectorAll('.judge-btn:not(.locked)'), function (el) {
        el.addEventListener('click', function () {
          if (state.recite || (!isExam && recOf(it))) return;
          chooseObjective(it, el.getAttribute('data-v'));
        });
      });
      var submitOne = $('btnSubmitOne');
      if (submitOne) submitOne.addEventListener('click', function () {
        var value = state.pending[it.id] || '';
        if (!value) { toast('请先选择选项'); return; }
        state.pending[it.id] = '';
        var saved = record(it, value);
        renderAll();
        scheduleAutoAdvance(it, saved);
      });
      var reveal = $('btnReveal');
      if (reveal) reveal.addEventListener('click', function () {
        state.revealed[it.id] = true;
        renderQuestion();
      });
      Array.prototype.forEach.call(qbox.querySelectorAll('[data-self]'), function (el) {
        el.addEventListener('click', function () {
          if (isExam) return;
          record(it, el.getAttribute('data-self'));
          renderAll();
        });
      });
      var submit = $('btnSubmitExam');
      if (submit) submit.addEventListener('click', function () { finishExam(false); });
    }

    function openExamModal() {
      if (state.exam) { toast('已有一场考试正在进行中'); return; }
      var objectiveTypes = presentTypes.filter(function (t) { return t !== 'short' && t !== 'case'; });
      if (!objectiveTypes.length) { toast('当前题库没有可用于模拟考试的客观题'); return; }
      var secOptions = '<option value="-1">全部专题</option>' + sections.map(function (s) {
        return '<option value="' + s.idx + '">' + esc(s.title) + '</option>';
      }).join('');
      var typeChips = objectiveTypes.map(function (t) {
        return '<button class="chip on" data-et="' + t + '">' + TYPE_NAMES[t] + '</button>';
      }).join('');
      modalHost.innerHTML = '<div class="modal-mask" id="examMask"><div class="modal" role="dialog" aria-modal="true" aria-label="模拟考试设置">' +
        '<div class="modal-head"><div><h3>模拟考试设置</h3><p>考试中不显示答案，交卷后统一判分并回顾错题。</p></div><button class="modal-close" id="eClose" aria-label="关闭">×</button></div>' +
        '<div class="field"><label for="eSec">考试范围</label><select id="eSec">' + secOptions + '</select></div>' +
        '<div class="field"><label>包含题型</label><div class="chips" id="eTypes">' + typeChips + '</div></div>' +
        '<div class="field-row"><div class="field"><label for="eCount">题目数量</label><input id="eCount" type="number" min="1" max="400" value="30"></div>' +
        '<div class="field"><label for="eMin">考试时长（分钟）</label><input id="eMin" type="number" min="1" max="240" value="30"></div></div>' +
        '<p class="modal-note">提示：模拟考试仅包含单选、多选、判断题；简答与材料分析题请在练习模式中自评。</p>' +
        '<div class="modal-actions"><button class="btn btn-ghost btn-sm" id="eCancel">取消</button><button class="btn btn-sm" id="eGo">开始考试</button></div>' +
        '</div></div>';
      Array.prototype.forEach.call(modalHost.querySelectorAll('#eTypes .chip'), function (el) {
        el.addEventListener('click', function () { el.classList.toggle('on'); });
      });
      function close() { modalHost.innerHTML = ''; }
      $('eClose').addEventListener('click', close);
      $('eCancel').addEventListener('click', close);
      $('examMask').addEventListener('mousedown', function (e) { if (e.target === $('examMask')) close(); });
      $('eGo').addEventListener('click', function () {
        var sec = parseInt($('eSec').value, 10);
        var types = Array.prototype.map.call(modalHost.querySelectorAll('#eTypes .chip.on'), function (el) { return el.getAttribute('data-et'); });
        if (!types.length) { toast('至少选择一种题型'); return; }
        var cnt = parseInt($('eCount').value, 10);
        var min = parseInt($('eMin').value, 10);
        if (!(cnt > 0)) { toast('题目数量至少为 1'); return; }
        if (!(min > 0)) { toast('考试时长至少为 1 分钟'); return; }
        var cand = items.filter(function (it) {
          return (sec < 0 || it.sec === sec) && types.indexOf(it.type) >= 0;
        });
        if (!cand.length) { toast('该范围内没有符合条件的题目'); return; }
        if (cnt > cand.length) cnt = cand.length;
        var chosen = shuffle(cand).slice(0, cnt);
        close();
        startExam(chosen, min);
      });
    }

    function startExam(chosen, min) {
      stopTimer();
      if (state.exam) leaveSpecial(true);
      state.mode = 'exam';
      state.sec = -1;
      state.types = presentTypes.slice();
      state.kw = '';
      $('kw').value = '';
      state.exam = { ids: chosen.map(function (it) { return it.id; }), total: chosen.length, end: Date.now() + min * 60000, min: min };
      state.examAns = {};
      state.pending = {};
      state.pos = 0;
      state.view = 'quiz';
      document.body.classList.add('exam-on');
      modalHost.innerHTML = '';
      beginTimer();
      renderAll();
      updateHeaderButtons();
    }

    function finishExam(auto) {
      if (!state.exam) return;
      var ids = state.exam.ids.slice();
      var unanswered = 0;
      ids.forEach(function (id) {
        var rec = state.examAns[id];
        if (!rec || rec.v == null || rec.v === '') unanswered++;
      });
      if (!auto && unanswered > 0) {
        if (!window.confirm('还有 ' + unanswered + ' 道题未作答，确定交卷吗？')) return;
      }
      stopTimer();
      var total = ids.length;
      var okCount = 0;
      var rows = '';
      ids.forEach(function (id) {
        var it = byId[id];
        var rec = state.examAns[id];
        var value = rec && rec.v != null ? String(rec.v) : '';
        var ok = checkObjective(it, value);
        if (ok) okCount++;
        state.ans[it.id] = { v: value, ok: ok, at: Date.now() };
        if (!ok) state.wrong[it.id] = 1;
        else delete state.wrong[it.id];
        rows += '<div class="result-item ' + (ok ? 'ok' : 'no') + '">' +
          '<span class="r-st">' + (ok ? '正确' : '错误') + '</span>' +
          '<div class="r-text"><div class="r-stem">[' + TYPE_NAMES[it.type] + '] ' + esc(it.stem) + '</div>' +
          '<div class="r-ans">你的答案：<b>' + esc(answerText(it, value)) + '</b>　正确答案：<b>' + esc(correctText(it)) + '</b></div></div></div>';
      });
      saveStore();
      var totalForScore = total;
      var score = totalForScore ? Math.round(okCount / totalForScore * 100) : 0;
      state.exam = null;
      state.mode = '';
      state.poolIds = null;
      state.examAns = {};
      state.pending = {};
      state.pos = 0;
      document.body.classList.remove('exam-on');
      renderAll();
      updateHeaderButtons();

      var verdict = score >= 90 ? '成绩优秀，继续保持。' : (score >= 60 ? '总体达标，错题建议回看解析。' : '建议回到对应专题系统复习后再测。');
      modalHost.innerHTML = '<div class="modal-mask" id="resultMask"><div class="modal wide" role="dialog" aria-modal="true" aria-label="考试成绩">' +
        '<div class="modal-head"><div><h3>考试成绩</h3><p>本次模拟考试共 ' + total + ' 题，已按客观题自动判分。</p></div><button class="modal-close" id="rClose" aria-label="关闭">×</button></div>' +
        '<div class="score-hero"><div class="score-num">' + score + '<small>分</small></div>' +
        '<div class="score-sub">答对 ' + okCount + ' / ' + total + ' 题</div>' +
        '<div class="score-verdict ' + (score >= 60 ? 'ok' : 'no') + '">' + verdict + '</div>' +
        '<div class="result-summary-chips"><span class="rsum">正确 <b>' + okCount + '</b></span><span class="rsum">错误 <b>' + (total - okCount) + '</b></span><span class="rsum">总题数 <b>' + total + '</b></span></div></div>' +
        '<div class="result-list">' + rows + '</div>' +
        '<div class="modal-actions"><button class="btn btn-ghost btn-sm" id="rBack">返回练习</button><button class="btn btn-sm" id="rWrong">只看错题</button></div>' +
        '</div></div>';
      function close() { modalHost.innerHTML = ''; }
      $('rClose').addEventListener('click', close);
      $('rBack').addEventListener('click', close);
      $('rWrong').addEventListener('click', function () {
        close();
        var ids = ids.filter(function (id) { return state.wrong[id]; });
        if (!ids.length) { toast('本次没有错题，太棒了'); return; }
        state.mode = 'wrong';
        state.poolIds = ids;
        state.wrongFresh = {};
        state.pending = {};
        state.revealed = {};
        state.pos = 0;
        state.view = 'quiz';
        renderAll();
      });
    }

    function updateHeaderButtons() {
      var on = !!state.exam;
      ['btnExam', 'btnWrong', 'btnRand', 'btnReset', 'btnRecite'].forEach(function (id) {
        var el = $(id);
        if (el) el.disabled = on;
      });
    }

    function renderAll() {
      updateStats();
      renderTop();
      renderSide(false);
      renderQuestion();
      updateHeaderButtons();
    }

    function renderAutoButton() {
      var btn = $('btnAuto');
      if (!btn) return;
      btn.textContent = '自动下一题：' + (state.autoNext ? '开' : '关');
      btn.setAttribute('aria-pressed', state.autoNext ? 'true' : 'false');
    }

    function bindGlobal() {
      renderAutoButton();
      $('btnOpenChapters').addEventListener('click', function () { openSidebar(true); });
      $('btnAuto').addEventListener('click', function () {
        state.autoNext = !state.autoNext;
        clearAutoAdvance();
        renderAutoButton();
        saveStore();
        toast('已' + (state.autoNext ? '开启' : '关闭') + '选择题自动下一题');
      });
      $('sideBackdrop').addEventListener('click', closeSidebar);
      $('sideClose').addEventListener('click', closeSidebar);
      window.addEventListener('resize', function () { if (!isNarrow()) closeSidebar(); });
      $('dockPrev').addEventListener('click', function () { moveQuestion(-1); });
      $('dockNext').addEventListener('click', function () { moveQuestion(1); });
      $('btnExam').addEventListener('click', function () { if (!state.exam) openExamModal(); });
      $('btnWrong').addEventListener('click', function () {
        if (state.exam) return;
        var ids = items.filter(function (it) { return state.wrong[it.id]; }).map(function (it) { return it.id; });
        if (!ids.length) { toast('错题本是空的，先去练习吧'); return; }
        leaveSpecial(true);
        state.mode = 'wrong';
        state.poolIds = ids;
        state.wrongFresh = {};
        state.pending = {};
        state.revealed = {};
        state.pos = 0;
        state.view = 'quiz';
        renderAll();
      });
      $('btnRand').addEventListener('click', function () {
        if (state.exam) return;
        var cand = baseFiltered();
        if (!cand.length) { toast('当前筛选范围没有题目'); return; }
        leaveSpecial(true);
        state.mode = 'random';
        state.poolIds = shuffle(cand).slice(0, 20).map(function (it) { return it.id; });
        state.pos = 0;
        state.view = 'quiz';
        renderAll();
      });
      $('btnReset').addEventListener('click', function () {
        if (state.exam) return;
        if (!window.confirm('确定清空全部作答记录与错题本？此操作不可恢复。')) return;
        state.ans = {};
        state.wrong = {};
        state.wrongFresh = {};
        state.pending = {};
        state.revealed = {};
        saveStore();
        state.pos = 0;
        if (state.mode === 'wrong') leaveSpecial(true);
        renderAll();
        toast('已清空作答记录');
      });
      $('btnRecite').addEventListener('click', function () {
        if (state.exam) return;
        state.recite = !state.recite;
        $('btnRecite').textContent = '背题模式：' + (state.recite ? '开' : '关');
        renderQuestion();
      });
      var kwTimer = null;
      $('kw').addEventListener('input', function (e) {
        var value = e.target.value;
        if (state.exam) { toast('考试进行中，暂不能搜索筛题'); return; }
        clearTimeout(kwTimer);
        kwTimer = setTimeout(function () {
          if (state.mode) leaveSpecial(true);
          state.kw = value.trim();
          state.pos = 0;
          state.view = 'quiz';
          renderAll();
          closeSidebar();
        }, 180);
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && document.body.classList.contains('side-open')) {
          closeSidebar();
          return;
        }
        var target = e.target;
        if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
        if (modalHost.innerHTML) {
          if (e.key === 'Escape') modalHost.innerHTML = '';
          return;
        }
        if (target && target.tagName === 'BUTTON') return;
        var list = currentList();
        if (!list.length) return;
        var it = list[state.pos];
        if (!it) return;
        var isExam = state.mode === 'exam';
        if (e.key === 'Enter') {
          e.preventDefault();
          if (e.shiftKey) { if (state.pos > 0) { state.pos--; renderQuestion(); } }
          else if (state.pos < list.length - 1) { state.pos++; renderQuestion(); }
          return;
        }
        if (e.key === 'ArrowLeft') { if (state.pos > 0) { state.pos--; renderQuestion(); } return; }
        if (e.key === 'ArrowRight') { if (state.pos < list.length - 1) { state.pos++; renderQuestion(); } return; }
        if (state.recite && !isExam) return;
        if (it.type === 'single' || it.type === 'multi') {
          var key = /^[1-8]$/.test(e.key) ? LETTERS[parseInt(e.key, 10) - 1] : (/^[a-hA-H]$/.test(e.key) ? e.key.toUpperCase() : '');
          if (!key) return;
          if ((it.opts || []).some(function (o) { return o.k === key; })) {
            e.preventDefault();
            chooseObjective(it, key);
          }
        } else if (it.type === 'judge') {
          if (e.key === 't' || e.key === 'T') { e.preventDefault(); chooseObjective(it, 'T'); }
          if (e.key === 'f' || e.key === 'F') { e.preventDefault(); chooseObjective(it, 'F'); }
        }
      });
    }

    bindGlobal();
    renderAll();
    return { state: state, renderAll: renderAll };
  }

  window.QuizPlayer = { mount: createPlayer };

  function autoMount(data) {
    if (data) window.QuizPlayer.mount(data);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      if (window.QUIZ_DATA) autoMount(window.QUIZ_DATA);
    });
  } else if (window.QUIZ_DATA) {
    autoMount(window.QUIZ_DATA);
  }
})();
