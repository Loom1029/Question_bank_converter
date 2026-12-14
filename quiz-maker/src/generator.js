/*!
 * 题库练习页生成器前端逻辑
 * 本地解析 doc/docx，内联播放器生成完全离线的单文件练习页。
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var TYPE_LABELS = {
    single: '单选题',
    multi: '多选题',
    judge: '判断题',
    short: '简答题',
    case: '材料分析题'
  };
  var state = {
    banks: [],
    activeId: null,
    seq: 0
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(message, duration) {
    var host = $('toastHost');
    if (!host) return;
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    host.appendChild(el);
    window.setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, duration || 2800);
  }

  function safeJson(value) {
    return JSON.stringify(value)
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  function inlineScript(code) {
    return String(code).replace(/<\/script/gi, '<\\/script');
  }

  function sanitizeFileName(name) {
    var s = String(name || '题库练习页')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[.\s]+|[.\s]+$/g, '')
      .trim();
    if (s.length > 80) s = s.slice(0, 80).trim();
    return s || '题库练习页';
  }

  function readyBanks() {
    return state.banks.filter(function (b) { return b.status === 'ready'; });
  }

  function activeEntry() {
    for (var i = 0; i < state.banks.length; i++) {
      if (state.banks[i].id === state.activeId) return state.banks[i];
    }
    return null;
  }

  function countAnswerGaps(bank) {
    if (bank.stats && typeof bank.stats.missingAnswer === 'number') return bank.stats.missingAnswer;
    var n = 0;
    (bank.items || []).forEach(function (it) {
      var ok = (it.type === 'short' || it.type === 'case') ? !!(it.ref || it.ans) : !!it.ans;
      if (!ok) n++;
    });
    return n;
  }

  function allWarnings(bank) {
    var list = (bank.warnings || []).slice();
    var gaps = countAnswerGaps(bank);
    if (gaps > 0) list.unshift('有 ' + gaps + ' 道题缺少答案，生成后这些题将无法自动判分或展示参考答案。');
    return list;
  }

  // ---------------------------------------------------------------------------
  // 队列
  // ---------------------------------------------------------------------------

  function renderQueue() {
    var section = $('queueSection');
    var list = $('fileQueue');
    var count = $('queueCount');
    var headerCount = $('headerCount');
    if (headerCount) headerCount.textContent = String(readyBanks().length);
    if (!section || !list) return;
    if (!state.banks.length) {
      section.hidden = true;
      list.innerHTML = '';
      return;
    }
    section.hidden = false;
    if (count) count.textContent = String(state.banks.length);
    list.innerHTML = state.banks.map(function (entry) {
      var cls = 'file-card';
      var ico = 'DOC';
      var meta = '';
      var tabindex = '0';
      if (entry.status === 'parsing') {
        cls += ' parsing';
        ico = '…';
        meta = '<span class="spinner"></span>正在解析，请稍候…';
      } else if (entry.status === 'error') {
        cls += ' error';
        ico = 'ERR';
        meta = '<span class="err">' + esc(entry.error || '解析失败') + '</span>';
        tabindex = '-1';
      } else {
        if (entry.id === state.activeId) cls += ' on';
        ico = /\.docx?$/i.test(entry.fileName || '') ? 'DOCX' : 'DOC';
        var bank = entry.bank;
        var stats = bank.stats || { total: (bank.items || []).length, sections: (bank.sections || []).length };
        var bits = [stats.total + ' 题', stats.sections + ' 个专题'];
        var wc = allWarnings(bank).length;
        if (wc) bits.push('<span class="warn">' + wc + ' 条提醒</span>');
        meta = bits.join(' · ');
        tabindex = '0';
      }
      return [
        '<div class="' + cls + '" role="button" tabindex="' + tabindex + '" data-id="' + esc(entry.id) + '">',
        '  <div class="file-ico">' + esc(ico) + '</div>',
        '  <div class="file-body">',
        '    <div class="file-name" title="' + esc(entry.fileName) + '">' + esc(entry.fileName) + '</div>',
        '    <div class="file-meta">' + meta + '</div>',
        '  </div>',
        '  <button type="button" class="file-remove" aria-label="移除该文件" title="移除">×</button>',
        '</div>'
      ].join('');
    }).join('');
  }

  function renderAll() {
    renderQueue();
    renderActive();
  }

  // ---------------------------------------------------------------------------
  // 解析结果与预览
  // ---------------------------------------------------------------------------

  function answerLabel(it) {
    if (it.type === 'judge') return it.ans === 'T' ? '正确' : (it.ans === 'F' ? '错误' : '（缺答案）');
    if (it.type === 'short' || it.type === 'case') return it.ref || '（缺参考答案）';
    return it.ans || '（缺答案）';
  }

  function pickPreviewItems(bank) {
    var picks = [];
    var order = ['single', 'multi', 'judge', 'short', 'case'];
    order.forEach(function (type) {
      var found = (bank.items || []).find(function (it) { return it.type === type; });
      if (found) picks.push(found);
    });
    if (!picks.length) picks = (bank.items || []).slice(0, 4);
    return picks.slice(0, 5);
  }

  function previewItemHtml(it) {
    var label = TYPE_LABELS[it.type] || it.type || '题目';
    var tags = '<span class="ptag">' + esc(label) + '</span>' +
      '<span class="ptag sec">' + esc(it.secTitle || '未分节') + ' · 第 ' + esc(it.num != null ? it.num : '') + ' 题</span>';
    var opts = '';
    if ((it.type === 'single' || it.type === 'multi') && it.opts && it.opts.length) {
      opts = '<div class="preview-opts">' + it.opts.map(function (o) {
        return '<div>' + esc(o.k) + '. ' + esc(o.t) + '</div>';
      }).join('') + '</div>';
    }
    var answer = '';
    if (it.type === 'short' || it.type === 'case') {
      answer = '<div class="preview-answer"><b>参考答案：</b></div><div class="preview-ref">' + esc(answerLabel(it)) + '</div>';
    } else {
      answer = '<div class="preview-answer"><b>答案：</b>' + esc(answerLabel(it)) + '</div>';
    }
    return '<div class="preview-item">' +
      '<div class="preview-tags">' + tags + '</div>' +
      '<div class="preview-stem">' + esc(it.stem || '（题干为空）') + '</div>' +
      opts + answer +
      '</div>';
  }

  function renderActive() {
    var panel = $('activePanel');
    var entry = activeEntry();
    if (!panel) return;
    if (!entry || entry.status !== 'ready') {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    var bank = entry.bank;
    var stats = bank.stats || {};
    var total = typeof stats.total === 'number' ? stats.total : (bank.items || []).length;
    var tc = stats.typeCounts || {};
    var missing = countAnswerGaps(bank);

    var titleInput = $('genTitle');
    if (titleInput && document.activeElement !== titleInput) titleInput.value = bank.title || entry.fileName;

    var fileTag = $('activeFileName');
    if (fileTag) fileTag.textContent = entry.fileName;

    var cards = [
      ['总题数', total, ''],
      ['单选题', tc.single || 0, ''],
      ['多选题', tc.multi || 0, ''],
      ['判断题', tc.judge || 0, ''],
      ['简答题', tc.short || 0, ''],
      ['材料题', tc.case || 0, ''],
      ['缺答案', missing, missing > 0 ? 'warn' : 'ok']
    ];
    var grid = $('statGrid');
    if (grid) {
      grid.innerHTML = cards.map(function (c) {
        return '<div class="stat-card ' + c[2] + '">' +
          '<div class="stat-label">' + c[0] + '</div>' +
          '<div class="stat-value">' + c[1] + '</div>' +
          '</div>';
      }).join('');
    }

    var warnings = allWarnings(bank);
    var warnBox = $('warnBox');
    if (warnBox) {
      if (!warnings.length) {
        warnBox.className = 'warn-box all-ok';
        warnBox.innerHTML = '✓ 校验通过，未发现缺题号、缺答案或选项异常。';
      } else {
        warnBox.className = 'warn-box';
        var shown = warnings.slice(0, 100);
        var more = warnings.length > shown.length ? '<li>……还有 ' + (warnings.length - shown.length) + ' 条，完整提醒会随解析结果保留。</li>' : '';
        warnBox.innerHTML = '<details open><summary>解析提醒（' + warnings.length + ' 条）</summary><ul>' +
          shown.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') +
          more + '</ul></details>';
      }
    }

    var picks = pickPreviewItems(bank);
    var list = $('previewList');
    if (list) list.innerHTML = picks.map(previewItemHtml).join('');

    var prevTitle = $('previewIntro');
    if (prevTitle) prevTitle.textContent = '各题型示例 · 共 ' + total + ' 题';
  }

  // ---------------------------------------------------------------------------
  // 生成 HTML
  // ---------------------------------------------------------------------------

  function bankForOutput(bank) {
    return {
      title: bank.title || '题库练习',
      sourceName: bank.sourceName || '',
      sections: (bank.sections || []).map(function (s) { return { title: s.title }; }),
      items: (bank.items || []).map(function (it) {
        return {
          id: it.id,
          sec: it.sec,
          secTitle: it.secTitle,
          type: it.type,
          num: it.num,
          stem: it.stem,
          opts: it.opts || [],
          ans: it.ans || '',
          ref: it.ref || '',
          extra: it.extra || [],
          explanation: it.explanation || ''
        };
      })
    };
  }

  function buildPracticeHtml(bank) {
    var bundle = window.__PLAYER_BUNDLE__;
    if (!bundle || !bundle.css || !bundle.js) {
      throw new Error('播放器资源未加载，请刷新页面后重试');
    }
    var data = bankForOutput(bank);
    var title = data.title || '题库练习';
    return [
      '<!DOCTYPE html>',
      '<html lang="zh-CN">',
      '<head>',
      '<meta charset="UTF-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<meta name="color-scheme" content="light">',
      '<title>' + esc(title) + ' · 题库练习</title>',
      '<style>',
      inlineScript(bundle.css),
      '</style>',
      '</head>',
      '<body>',
      '<div id="quiz-root"></div>',
      '<script>window.QUIZ_DATA = ' + safeJson(data) + ';</script>',
      '<script>',
      inlineScript(bundle.js),
      '</script>',
      '</body>',
      '</html>'
    ].join('\n');
  }

  function outputFileName(bank) {
    var base = sanitizeFileName(bank.title || '题库练习');
    if (/题库练习页$/.test(base)) return base + '.html';
    return base + '-题库练习页.html';
  }

  function requireActive() {
    var entry = activeEntry();
    if (!entry || entry.status !== 'ready') {
      toast('请先选择一份已解析成功的题库');
      return null;
    }
    if (!entry.bank.items || !entry.bank.items.length) {
      toast('这份题库没有识别到题目，无法生成');
      return null;
    }
    return entry;
  }

  function downloadActive() {
    var entry = requireActive();
    if (!entry) return;
    try {
      var html = buildPracticeHtml(entry.bank);
      var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = outputFileName(entry.bank);
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 20000);
      toast('已生成：' + outputFileName(entry.bank), 3600);
    } catch (e) {
      toast('生成失败：' + (e && e.message ? e.message : e), 4200);
    }
  }

  function previewActive() {
    var entry = requireActive();
    if (!entry) return;
    try {
      var html = buildPracticeHtml(entry.bank);
      var win = window.open('', '_blank');
      if (!win) {
        toast('浏览器拦截了新窗口，请允许弹出窗口后重试，或直接下载文件', 4200);
        return;
      }
      win.document.open();
      win.document.write(html);
      win.document.close();
      win.focus();
      toast('已在新窗口打开预览');
    } catch (e) {
      toast('预览失败：' + (e && e.message ? e.message : e), 4200);
    }
  }

  // ---------------------------------------------------------------------------
  // 文件处理
  // ---------------------------------------------------------------------------

  function supportedFile(file) {
    return /\.(docx?)$/i.test(file && file.name ? file.name : '');
  }

  async function parseEntry(entry, file) {
    try {
      if (!window.QuizParser || typeof window.QuizParser.parseArrayBuffer !== 'function') {
        throw new Error('解析组件未加载，请刷新页面后重试');
      }
      var buffer = await file.arrayBuffer();
      var parser = window.QuizParser;
      var bank = await parser.parseArrayBuffer(buffer, file.name);
      if (!bank || !bank.items || !bank.items.length) {
        throw new Error('文档中没有识别到题目。请确认内容包含「单选题 / 多选题 / 判断题 / 简答题 / 材料题」等题型标题和题目编号。');
      }
      bank.sourceName = file.name;
      if (!bank.title) bank.title = file.name.replace(/\.[^.]+$/, '');
      entry.bank = bank;
      entry.status = 'ready';
      entry.error = '';
      if (!state.activeId) state.activeId = entry.id;
    } catch (e) {
      entry.status = 'error';
      entry.bank = null;
      entry.error = e && e.message ? e.message : String(e);
    }
  }

  async function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var valid = files.filter(supportedFile);
    var skipped = files.length - valid.length;
    if (skipped > 0) toast('已跳过 ' + skipped + ' 个不支持的文件（仅支持 .doc / .docx）');
    if (!valid.length) return;

    var entries = valid.map(function (file) {
      var entry = {
        id: 'bank-' + (++state.seq),
        fileName: file.name,
        status: 'parsing',
        bank: null,
        error: ''
      };
      state.banks.push(entry);
      return { entry: entry, file: file };
    });
    renderAll();
    await new Promise(function (resolve) { window.setTimeout(resolve, 30); });

    for (var i = 0; i < entries.length; i++) {
      await parseEntry(entries[i].entry, entries[i].file);
      renderAll();
    }

    var ok = valid.length - entries.filter(function (x) { return x.entry.status === 'error'; }).length;
    if (ok === valid.length) toast('解析完成：' + ok + ' 份题库');
    else if (ok > 0) toast('已解析 ' + ok + ' 份，另有 ' + (valid.length - ok) + ' 份失败');
    else toast('解析失败，请查看文件卡片上的错误提示', 4200);
  }

  function removeBank(id) {
    var idx = -1;
    for (var i = 0; i < state.banks.length; i++) {
      if (state.banks[i].id === id) { idx = i; break; }
    }
    if (idx < 0) return;
    state.banks.splice(idx, 1);
    if (state.activeId === id) {
      var next = readyBanks()[0];
      state.activeId = next ? next.id : null;
    }
    renderAll();
  }

  // ---------------------------------------------------------------------------
  // 事件
  // ---------------------------------------------------------------------------

  function bindEvents() {
    var dropZone = $('dropZone');
    var fileInput = $('fileInput');
    var pickBtn = $('pickBtn');
    var queue = $('fileQueue');
    var dragDepth = 0;

    function openPicker() {
      if (fileInput) fileInput.click();
    }

    if (dropZone) {
      dropZone.addEventListener('click', function (e) {
        if (e.target.closest && e.target.closest('#pickBtn')) return;
        openPicker();
      });
      dropZone.addEventListener('keydown', function (e) {
        if (e.target.closest && e.target.closest('#pickBtn')) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openPicker();
        }
      });
      ['dragenter', 'dragover'].forEach(function (name) {
        dropZone.addEventListener(name, function (e) {
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
          if (name === 'dragenter') {
            dragDepth++;
            dropZone.classList.add('dragging');
          }
        });
      });
      dropZone.addEventListener('dragleave', function (e) {
        e.preventDefault();
        dragDepth = Math.max(0, dragDepth - 1);
        if (!dragDepth) dropZone.classList.remove('dragging');
      });
      dropZone.addEventListener('drop', function (e) {
        e.preventDefault();
        dragDepth = 0;
        dropZone.classList.remove('dragging');
        if (e.dataTransfer && e.dataTransfer.files) handleFiles(e.dataTransfer.files);
      });
    }

    if (pickBtn) {
      pickBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        openPicker();
      });
    }

    if (fileInput) {
      fileInput.addEventListener('change', function () {
        if (fileInput.files && fileInput.files.length) handleFiles(fileInput.files);
        fileInput.value = '';
      });
    }

    if (queue) {
      queue.addEventListener('click', function (e) {
        var removeBtn = e.target.closest ? e.target.closest('.file-remove') : null;
        var card = e.target.closest ? e.target.closest('.file-card') : null;
        if (!card) return;
        var id = card.getAttribute('data-id');
        if (removeBtn) {
          e.stopPropagation();
          removeBank(id);
          return;
        }
        var entry = state.banks.filter(function (b) { return b.id === id; })[0];
        if (entry && entry.status === 'ready') {
          state.activeId = entry.id;
          renderAll();
        }
      });
      queue.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        var card = e.target.closest ? e.target.closest('.file-card') : null;
        if (!card || e.target.closest('.file-remove')) return;
        e.preventDefault();
        var id = card.getAttribute('data-id');
        var entry = state.banks.filter(function (b) { return b.id === id; })[0];
        if (entry && entry.status === 'ready') {
          state.activeId = entry.id;
          renderAll();
        }
      });
    }

    var titleInput = $('genTitle');
    if (titleInput) {
      titleInput.addEventListener('input', function () {
        var entry = activeEntry();
        if (entry && entry.bank) entry.bank.title = titleInput.value;
      });
    }

    var btnDownload = $('btnDownload');
    if (btnDownload) btnDownload.addEventListener('click', downloadActive);
    var btnPreview = $('btnPreview');
    if (btnPreview) btnPreview.addEventListener('click', previewActive);
    var btnRemove = $('btnRemove');
    if (btnRemove) {
      btnRemove.addEventListener('click', function () {
        var entry = activeEntry();
        if (entry) removeBank(entry.id);
      });
    }

    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });
  }

  function init() {
    bindEvents();
    renderAll();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
