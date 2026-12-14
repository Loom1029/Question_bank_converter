import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');
const generatorFile = path.join(rootDir, '题库练习页生成器.html');
const sampleDocx = 'C:/Users/lenovo/Desktop/考试题目/大一期末/政治/《思想道德与法治》题库2023版更新（2026年）.docx';
const maogaiDocx = 'C:/Users/lenovo/Desktop/考试题目/大一期末/毛概/“毛泽东思想和中国特色社会主义理论体系概论”辅导2023版(1)(1).docx';
const oldDoc = 'C:/Users/lenovo/Desktop/考试题目/大一期末/毛概/（材料分析）“概论”课专题教学习题(1).doc';
const edgePath = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const port = 9333;
const shotDir = path.join(__dirname, 'screenshots');
const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'quiz-maker-e2e-'));
const profileDir = path.join(tmpDir, 'profile');
const downloadDir = path.join(tmpDir, 'downloads');
mkdirSync(profileDir, { recursive: true });
mkdirSync(downloadDir, { recursive: true });
mkdirSync(shotDir, { recursive: true });

if (!existsSync(generatorFile)) throw new Error('缺少生成器文件：' + generatorFile);
if (!existsSync(sampleDocx)) throw new Error('缺少测试题库：' + sampleDocx);
if (!existsSync(maogaiDocx)) throw new Error('缺少毛概测试题库：' + maogaiDocx);
if (!existsSync(oldDoc)) throw new Error('缺少旧版 .doc 测试题库：' + oldDoc);

const parser = createRequire(import.meta.url)(path.resolve(__dirname, '..', 'src', 'parser.js'));
const sampleBank = await parser.parseArrayBuffer(readFileSync(sampleDocx), path.basename(sampleDocx));

const edge = spawn(edgePath, [
  '--headless=new',
  '--remote-debugging-port=' + port,
  '--user-data-dir=' + profileDir,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-gpu',
  '--window-size=1440,1000',
  'about:blank'
], { stdio: 'ignore', windowsHide: true });

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
async function waitFor(fn, timeoutMs, label) {
  const start = Date.now();
  let lastError;
  while (Date.now() - start < timeoutMs) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (e) { lastError = e; }
    await sleep(200);
  }
  throw new Error('等待超时：' + label + (lastError ? '（' + lastError.message + '）' : ''));
}

let ws;
let messageId = 0;
const pending = new Map();
const runtimeErrors = [];
const consoleErrors = [];

async function connect() {
  await waitFor(async () => {
    const res = await fetch('http://127.0.0.1:' + port + '/json/list');
    if (!res.ok) return false;
    const list = await res.json();
    const page = list.find(t => t.type === 'page');
    if (!page) return false;
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WebSocket 连接超时')), 5000);
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('WebSocket 连接失败')); });
    });
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        runtimeErrors.push(msg.params.exceptionDetails.text + ' ' + JSON.stringify(msg.params.exceptionDetails.exception && msg.params.exceptionDetails.exception.description));
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        consoleErrors.push(msg.params.args.map(a => a.value || a.description || '').join(' '));
      }
    });
    return true;
  }, 15000, 'Edge 调试端口');

  await send('Runtime.enable');
  await send('Page.enable');
  await send('DOM.enable');
  try { await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir }); } catch (_) {}
}

function send(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++messageId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true
  });
  if (result.exceptionDetails) {
    throw new Error('页面脚本异常：' + result.exceptionDetails.text + ' ' +
      (result.exceptionDetails.exception ? result.exceptionDetails.exception.description : ''));
  }
  return result.result.value;
}

async function waitExpr(expression, timeoutMs, label) {
  return waitFor(async () => {
    const v = await evaluate(expression);
    return v || false;
  }, timeoutMs, label);
}

async function screenshot(name, fullPage) {
  let params = { format: 'png', fromSurface: true };
  if (fullPage) {
    const metrics = await send('Page.getLayoutMetrics');
    const size = metrics.cssContentSize || metrics.contentSize;
    const height = Math.min(Math.max(size.height, 900), 2600);
    params = { format: 'png', fromSurface: true, captureBeyondViewport: true, clip: { x: 0, y: 0, width: Math.max(size.width, 1280), height, scale: 1 } };
  } else {
    params = { format: 'png', fromSurface: true };
  }
  const shot = await send('Page.captureScreenshot', params);
  const file = path.join(shotDir, name);
  writeFileSync(file, Buffer.from(shot.data, 'base64'));
  console.log('截图：' + file);
}

function check(condition, message) {
  if (!condition) throw new Error('断言失败：' + message);
  console.log('通过：' + message);
}

function searchableText(it) {
  return [it.stem, it.secTitle, it.ref, it.explanation].concat(it.extra || [])
    .concat((it.opts || []).map(function (o) { return o.k + ' ' + o.t; })).join(' ').toLowerCase();
}

function uniqueSearchPhrase(it) {
  var tokens = String(it.stem || '').split(/\s+/).filter(Boolean).sort(function (a, b) { return b.length - a.length; });
  for (var t = 0; t < tokens.length; t++) {
    var tok = tokens[t];
    for (var n = Math.min(tok.length, 6); n <= tok.length; n += 2) {
      var phrase = tok.slice(0, n);
      if (phrase.length >= 6 && sampleBank.items.filter(function (other) {
        return searchableText(other).indexOf(phrase.toLowerCase()) >= 0;
      }).length === 1) return phrase;
    }
  }
  throw new Error('无法为目标题生成唯一搜索词：' + it.stem.slice(0, 30));
}

async function searchExact(it, label) {
  var phrase = uniqueSearchPhrase(it);
  await evaluate(`(() => {
    var el = document.getElementById('kw');
    el.value = ${JSON.stringify(phrase)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await waitExpr(`(() => {
    var stem = document.querySelector('#qbox .q-stem');
    var counter = document.getElementById('dockPos');
    return !!stem && stem.textContent.toLowerCase().indexOf(${JSON.stringify(phrase.toLowerCase())}) >= 0 &&
      !!counter && counter.textContent.replace(/\\s+/g, '') === '1/1';
  })()`, 6000, label);
}

async function clearSearch() {
  await evaluate(`(() => {
    var el = document.getElementById('kw');
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await waitExpr(`document.querySelectorAll('#navStrip .nav-pill').length === ${sampleBank.items.length}`, 6000, '清空搜索');
}

async function statDone() {
  return evaluate(`({ done: document.getElementById('sDone').textContent, ok: document.getElementById('sOk').textContent, wrong: document.getElementById('sWrong').textContent, rate: document.getElementById('sRate').textContent })`);
}

async function click(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
}

async function expectText(selector, text, label) {
  await waitExpr(`(() => { var el = document.querySelector(${JSON.stringify(selector)}); return !!el && el.textContent.indexOf(${JSON.stringify(text)}) >= 0; })()`, 5000, label);
}

try {
  await connect();
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: pathToFileURL(generatorFile).href });
  await waitExpr('document.readyState === "complete" && !!document.getElementById("dropZone")', 10000, '生成器加载');

  const basics = await evaluate(`({
    title: document.title,
    parser: typeof window.QuizParser,
    parseFn: typeof (window.QuizParser && window.QuizParser.parseArrayBuffer),
    bundle: !!(window.__PLAYER_BUNDLE__ && window.__PLAYER_BUNDLE__.css && window.__PLAYER_BUNDLE__.js),
    dropZone: !!document.getElementById('dropZone')
  })`);
  check(basics.parser === 'object' && basics.parseFn === 'function', '生成器内嵌解析器可用');
  check(basics.bundle, '生成器内嵌播放器资源可用');
  check(basics.dropZone, '拖拽区域存在');

  const docNode = await send('DOM.querySelector', { nodeId: (await send('DOM.getDocument')).root.nodeId, selector: '#fileInput' });
  await send('DOM.setFileInputFiles', { nodeId: docNode.nodeId, files: [sampleDocx] });
  await waitExpr(`!document.getElementById('activePanel').hidden && document.querySelectorAll('.file-card').length === 1 && !document.querySelector('.file-card .spinner')`, 30000, '思政 docx 解析');
  const parsed = await evaluate(`({
    stats: Array.from(document.querySelectorAll('#statGrid .stat-card')).map(c => c.innerText.replace(/\\n/g, ':')),
    active: document.getElementById('activeFileName').textContent,
    title: document.getElementById('genTitle').value,
    warnings: document.getElementById('warnBox').innerText,
    queue: Array.from(document.querySelectorAll('.file-card .file-meta')).map(e => e.innerText),
    previews: document.querySelectorAll('.preview-item').length,
    headerCount: document.getElementById('headerCount').textContent
  })`);
  console.log('解析统计：' + parsed.stats.join(' | '));
  console.log('标题：' + parsed.title);
  check(parsed.stats.includes('总题数:359'), '解析出 359 道题');
  check(parsed.active.includes('.docx'), '显示当前文件名');
  check(parsed.previews >= 4, '各题型预览已生成');
  check(parsed.headerCount === '1', '顶部已就绪题库计数为 1');
  check(parsed.title && parsed.title.length > 0, '标题自动提取');
  console.log('提醒：' + parsed.warnings.replace(/\n/g, ' '));
  await screenshot('generator-parsed.png', true);

  const previewResult = await evaluate(`(() => {
    var titleInput = document.getElementById('genTitle');
    var original = titleInput.value;
    titleInput.value = '测试标题';
    titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    var previewHtml = '';
    window.open = function () {
      return {
        document: { open: function () {}, write: function (h) { previewHtml = h; }, close: function () {} },
        focus: function () {}
      };
    };
    document.getElementById('btnPreview').click();
    titleInput.value = original;
    titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    return {
      hasData: previewHtml.indexOf('window.QUIZ_DATA') >= 0,
      customTitle: previewHtml.indexOf('测试标题 · 题库练习') >= 0,
      length: previewHtml.length
    };
  })()`);
  check(previewResult.hasData && previewResult.customTitle, '新窗口预览生成完整练习页并同步标题');

  await evaluate(`document.getElementById('btnDownload').click()`);
  const downloaded = await waitFor(() => {
    const names = readdirSync(downloadDir).filter(n => n.toLowerCase().endsWith('.html'));
    return names.length ? names[0] : null;
  }, 15000, '生成 HTML 下载');
  const downloadedFile = path.join(downloadDir, downloaded);
  const html = readFileSync(downloadedFile, 'utf8');
  check(html.includes('window.QUIZ_DATA'), '下载文件包含题库数据');
  check(html.includes('"type":"case"'), '下载文件包含材料分析题');
  check(html.startsWith('<!DOCTYPE html>'), '下载文件是完整 HTML');
  check(html.includes('· 题库练习</title>'), '下载文件标题正确');
  console.log('下载文件：' + downloaded + '，' + (Buffer.byteLength(html) / 1024).toFixed(1) + ' KB');

  await send('Page.navigate', { url: pathToFileURL(downloadedFile).href });
  await waitExpr('document.readyState === "complete" && !!document.querySelector("#qbox .q-stem")', 15000, '练习页加载');
  const player = await evaluate(`({
    title: document.title,
    sections: document.querySelectorAll('#secList button').length,
    stem: document.querySelector('#qbox .q-stem').innerText,
    options: document.querySelectorAll('#qbox .option').length,
    counter: document.getElementById('dockPos').innerText,
    statText: document.getElementById('sDone').innerText,
    navCount: document.querySelectorAll('#navStrip .nav-pill').length
  })`);
  console.log('练习页：' + JSON.stringify(player));
  check(player.sections > 0, '练习页侧栏专题已渲染');
  check(player.options >= 2, '第一题选项已渲染');
  check(player.navCount === 359, '题号导航包含 359 题');
  check(player.counter.includes('/ 359'), '底部题号计数正确');
  const playerUi = await evaluate(`({
    autoLabel: document.getElementById('btnAuto').textContent,
    dockVisible: getComputedStyle(document.getElementById('pagerDock')).display !== 'none',
    dockPos: document.getElementById('dockPos').textContent,
    dockPrevDisabled: document.getElementById('dockPrev').disabled,
    dockNextDisabled: document.getElementById('dockNext').disabled,
    filterDisplay: getComputedStyle(document.getElementById('btnOpenSide')).display,
    chapterDisplay: getComputedStyle(document.getElementById('btnOpenChapters')).display,
    inlineNavCount: document.querySelectorAll('#qbox .nav-actions, #qbox #btnPrev, #qbox #btnNext').length,
    innerWidth: window.innerWidth,
    docScrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    qRight: document.getElementById('qbox').getBoundingClientRect().right,
    navRight: document.getElementById('navStrip').getBoundingClientRect().right
  })`);
  check(playerUi.autoLabel.indexOf('开') >= 0, '自动下一题默认开启');
  check(playerUi.dockVisible && playerUi.dockPos === '1 / 359', '底部切题条已显示且计数正确');
  check(playerUi.dockPrevDisabled && !playerUi.dockNextDisabled, '底部切题条首题禁用上一题');
  check(playerUi.filterDisplay === 'none', '桌面端不显示手机筛选按钮');
  check(playerUi.chapterDisplay === 'none', '桌面端不显示手机章节入口');
  check(playerUi.inlineNavCount === 0, '题目卡片内不再重复放置切题按钮');
  check(playerUi.docScrollWidth <= playerUi.innerWidth + 1 && playerUi.bodyScrollWidth <= playerUi.innerWidth + 1, '桌面端页面无横向溢出');
  check(playerUi.qRight <= playerUi.innerWidth + 1 && playerUi.navRight <= playerUi.innerWidth + 1, '桌面端题卡与题号条不超出视口');
  await screenshot('player-question.png', false);
  await click('#btnAuto');
  await waitExpr(`document.getElementById('btnAuto').textContent.indexOf('关') >= 0`, 3000, '关闭自动下一题');
  check((await evaluate(`document.getElementById('btnAuto').getAttribute('aria-pressed')`)) === 'false', '自动下一题开关状态同步');

  await evaluate(`document.querySelector('#qbox .option').click()`);
  await waitExpr('!!document.querySelector("#qbox .feedback")', 5000, '作答反馈');
  const feedback = await evaluate(`({
    text: document.querySelector('#qbox .feedback').innerText,
    done: document.getElementById('sDone').innerText,
    wrong: document.getElementById('sWrong').innerText,
    hasNext: !document.getElementById('dockNext').disabled
  })`);
  console.log('作答反馈：' + JSON.stringify(feedback));
  check(feedback.done === '1', '作答后统计已做=1');
  check(feedback.hasNext, '下一题按钮可用');
  await screenshot('player-answered.png', false);

  await evaluate(`window.confirm = function () { return true; };`);

  // 专题、题型筛选与背题模式
  const sec0Count = sampleBank.items.filter(it => it.sec === 0).length;
  await click('#secList .sec-item[data-s="0"]');
  const secState = await evaluate(`({
    counter: document.getElementById('dockPos').textContent,
    active: document.querySelector('#secList .sec-item.on').textContent
  })`);
  check(secState.counter.trim() === '1 / ' + sec0Count && secState.active.indexOf('第一专题') >= 0, '专题筛选只显示对应专题题目');
  await click('#secList .sec-item[data-s="-1"]');
  await waitExpr(`document.querySelectorAll('#navStrip .nav-pill').length === ${sampleBank.items.length}`, 5000, '全部专题');

  const multiCount = sampleBank.items.filter(it => it.type === 'multi').length;
  await click('#typeChips .chip[data-t="multi"]');
  await waitExpr(`document.querySelectorAll('#navStrip .nav-pill').length === ${sampleBank.items.length - multiCount}`, 5000, '取消多选题型');
  check((await evaluate(`document.querySelectorAll('#navStrip .nav-pill').length`)) === sampleBank.items.length - multiCount, '题型筛选可取消多选题');
  await click('#typeChips .chip[data-t="multi"]');
  await waitExpr(`document.querySelectorAll('#navStrip .nav-pill').length === ${sampleBank.items.length}`, 5000, '恢复多选题型');

  await click('#btnRecite');
  await waitExpr(`!!document.querySelector('#qbox .recite-banner')`, 5000, '背题模式开启');
  await expectText('#qbox .feedback', '正确答案', '背题模式显示答案');
  await click('#btnRecite');
  await waitExpr(`!document.querySelector('#qbox .recite-banner')`, 5000, '背题模式关闭');

  // 多选题
  const multiItem = sampleBank.items.find(it => it.type === 'multi');
  await searchExact(multiItem, '搜索多选题');
  check((await evaluate(`document.querySelectorAll('#qbox .option').length`)) === multiItem.opts.length, '多选题选项渲染完整');
  await evaluate(`(${JSON.stringify(multiItem.ans.split(''))}).forEach(function (k) {
    var el = document.querySelector('#qbox .option[data-k="' + k + '"]');
    if (el) el.click();
  })`);
  const selectedCount = await evaluate(`document.querySelectorAll('#qbox .option.sel').length`);
  check(selectedCount === multiItem.ans.length, '多选题可同时选择多个答案');
  await waitExpr(`!document.getElementById('btnSubmitOne').disabled`, 5000, '多选题提交按钮可用');
  await click('#btnSubmitOne');
  await expectText('#qbox .feedback', '回答正确', '多选题提交后判分正确');
  let st = await statDone();
  check(st.done === '2' && st.ok === '1', '多选题答对后统计正确');

  // 判断题
  const judgeItem = sampleBank.items.find(it => it.type === 'judge');
  await searchExact(judgeItem, '搜索判断题');
  await click(`#qbox .judge-btn[data-v="${judgeItem.ans}"]`);
  await expectText('#qbox .feedback', '回答正确', '判断题点击即判分');
  st = await statDone();
  check(st.done === '3' && st.ok === '2' && st.wrong === '1', '判断题作答后统计正确');

  // 简答题自评
  const shortItem = sampleBank.items.find(it => it.type === 'short');
  await searchExact(shortItem, '搜索简答题');
  await click('#btnReveal');
  await waitExpr(`!!document.querySelector('#qbox .ref-box')`, 5000, '简答题参考答案显示');
  await click('#qbox [data-self="self-ok"]');
  await expectText('#qbox .self-row', '已记录：已掌握', '简答题自评已掌握');
  st = await statDone();
  check(st.done === '4' && st.ok === '3' && st.wrong === '1', '简答题自评后统计正确');

  // 材料题自评
  const caseItem = sampleBank.items.find(it => it.type === 'case');
  await searchExact(caseItem, '搜索材料题');
  await click('#btnReveal');
  await waitExpr(`!!document.querySelector('#qbox .ref-box')`, 5000, '材料题参考答案显示');
  await click('#qbox [data-self="self-bad"]');
  await expectText('#qbox .self-row', '需巩固', '材料题自评需巩固');
  st = await statDone();
  check(st.done === '5' && st.ok === '3' && st.wrong === '2', '材料题自评后统计正确');

  // 错题重练
  await clearSearch();
  await click('#btnWrong');
  await waitExpr(`document.querySelector('.mode-badge').textContent.indexOf('错题重练') >= 0`, 5000, '进入错题重练');
  const wrongMode = await evaluate(`({
    badge: document.querySelector('.mode-badge').textContent,
    counter: document.getElementById('dockPos').textContent
  })`);
  check(wrongMode.counter.trim().endsWith('/ 2'), '错题重练只包含错题');
  const firstItem = sampleBank.items[0];
  await click(`#qbox .option[data-k="${firstItem.ans}"]`);
  await expectText('#qbox .feedback', '回答正确', '错题重练答对');
  st = await statDone();
  check(st.wrong === '1', '错题答对后自动移出错题本');
  await click('#btnExitMode');
  await waitExpr(`!document.querySelector('.mode-badge.wrong') && document.querySelectorAll('#navStrip .nav-pill').length === ${sampleBank.items.length}`, 5000, '退出错题重练');

  // 随机抽题
  await click('#btnRand');
  await waitExpr(`document.querySelector('.mode-badge').textContent.indexOf('随机抽题') >= 0`, 5000, '随机抽题');
  const randState = await evaluate(`({
    counter: document.getElementById('dockPos').textContent,
    badge: document.querySelector('.mode-badge').textContent
  })`);
  check(randState.counter.trim().endsWith('/ 20'), '随机抽题默认抽 20 题');
  await click('#btnExitMode');
  await waitExpr(`document.querySelectorAll('#navStrip .nav-pill').length === ${sampleBank.items.length}`, 5000, '退出随机抽题');

  // 模拟考试
  await click('#btnExam');
  await waitExpr(`!!document.querySelector('#examMask')`, 5000, '打开模拟考试设置');
  await evaluate(`(() => {
    document.getElementById('eCount').value = '3';
    document.getElementById('eMin').value = '1';
  })()`);
  await click('#eGo');
  await waitExpr(`!!document.querySelector('.mode-badge.exam')`, 5000, '开始模拟考试');
  const examState = await evaluate(`({
    timer: document.getElementById('examTimer').textContent,
    counter: document.getElementById('dockPos').textContent,
    nav: document.querySelectorAll('#navStrip .nav-pill').length,
    feedback: !!document.querySelector('#qbox .feedback')
  })`);
  check(examState.timer.indexOf('剩余') >= 0 && examState.counter.trim().endsWith('/ 3') && examState.nav === 3, '模拟考试生成 3 题并显示计时');
  check(!examState.feedback, '考试中不显示答案反馈');
  await click('#btnSubmitExamTop');
  await waitExpr(`!!document.querySelector('#resultMask')`, 5000, '考试成绩弹窗');
  const resultState = await evaluate(`({
    items: document.querySelectorAll('.result-item').length,
    score: document.querySelector('.score-num') ? document.querySelector('.score-num').textContent : '',
    summary: document.body.innerText.indexOf('总题数') >= 0
  })`);
  console.log('考试成绩：' + resultState.score + '，结果条目 ' + resultState.items);
  check(resultState.items === 3 && resultState.score.indexOf('分') >= 0, '考试交卷后显示成绩和逐题结果');
  await click('#rClose');
  await waitExpr(`!document.querySelector('#resultMask') && !document.querySelector('.mode-badge.exam')`, 5000, '关闭成绩弹窗');

  // 清空进度后验证导航
  await click('#btnReset');
  await waitExpr(`document.getElementById('sDone').textContent === '0' && document.getElementById('sWrong').textContent === '0'`, 5000, '清空进度');
  check((await statDone()).done === '0', '清空进度后统计归零');
  await click('#dockNext');
  await expectText('#dockPos', '2 / 359', '下一题按钮正常');
  await click('#dockPrev');
  await expectText('#dockPos', '1 / 359', '上一题按钮正常');

  // 本地进度持久化
  const wrongKey = firstItem.opts.map(o => o.k).find(k => k !== firstItem.ans);
  await click(`#qbox .option[data-k="${wrongKey}"]`);
  await expectText('#qbox .feedback', '回答错误', '答错反馈');
  await send('Page.reload');
  await waitExpr(`document.readyState === 'complete' && !!document.querySelector('#qbox .q-stem') && document.getElementById('sDone').textContent === '1' && document.getElementById('sWrong').textContent === '1'`, 10000, '刷新后保留作答进度');
  check((await statDone()).done === '1', '刷新页面后进度仍然保留');
  check((await evaluate(`document.getElementById('btnAuto').textContent`)).indexOf('关') >= 0, '自动下一题开关刷新后保留');
  await evaluate(`window.confirm = function () { return true; };`);
  await click('#btnReset');
  await waitExpr(`document.getElementById('sDone').textContent === '0'`, 5000, '最终清空进度');

  // 选择题答对后自动进入下一题
  await click('#btnAuto');
  await waitExpr(`document.getElementById('btnAuto').textContent.indexOf('开') >= 0`, 3000, '开启自动下一题');
  await click(`#qbox .option[data-k="${firstItem.ans}"]`);
  await expectText('#dockPos', '2 / 359', '选择题答对后自动下一题');
  check((await statDone()).done === '1', '自动切题前已记录作答');
  await click('#dockPrev');
  await expectText('#dockPos', '1 / 359', '自动切题后返回第 1 题');
  await click('#btnAuto');
  await waitExpr(`document.getElementById('btnAuto').textContent.indexOf('关') >= 0`, 3000, '关闭自动下一题');
  await click('#btnReset');
  await waitExpr(`document.getElementById('sDone').textContent === '0'`, 5000, '自动切题测试后清空进度');

  // 手机端布局与筛选抽屉
  await sleep(2800);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await waitFor(async () => (await evaluate('window.innerWidth')) === 390, 5000, '切换手机视口');
  await waitExpr(`getComputedStyle(document.getElementById('sidebar')).visibility === 'hidden'`, 3000, '手机端侧栏收起');
  const mobileUi = await evaluate(`(() => {
    var q = document.getElementById('qbox').getBoundingClientRect();
    var dock = document.getElementById('pagerDock').getBoundingClientRect();
    return {
      innerWidth: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      filterVisible: getComputedStyle(document.getElementById('btnOpenSide')).display !== 'none',
      chapterVisible: getComputedStyle(document.getElementById('btnOpenChapters')).display !== 'none',
      sidebarVisibility: getComputedStyle(document.getElementById('sidebar')).visibility,
      dockDisplay: getComputedStyle(document.getElementById('pagerDock')).display,
      dockBottomGap: window.innerHeight - dock.bottom,
      qRight: q.right,
      qLeft: q.left,
      navScrollLeft: document.getElementById('navStrip').scrollLeft,
      navScrollWidth: document.getElementById('navStrip').scrollWidth,
      navClientWidth: document.getElementById('navStrip').clientWidth,
      navRect: document.getElementById('navStrip').getBoundingClientRect().toJSON(),
      navCur: (function () {
        var c = document.querySelector('#navStrip .nav-pill.cur');
        return c ? { text: c.textContent, rect: c.getBoundingClientRect().toJSON() } : null;
      })()
    };
  })()`);
  console.log('手机端布局：' + JSON.stringify(mobileUi));
  check(mobileUi.docScrollWidth <= mobileUi.innerWidth + 1 && mobileUi.bodyScrollWidth <= mobileUi.innerWidth + 1, '手机端无横向溢出');
  check(mobileUi.filterVisible, '手机端显示筛选按钮');
  check(mobileUi.chapterVisible, '手机端顶部显示章节入口');
  check(mobileUi.sidebarVisibility === 'hidden', '手机端侧栏默认收起');
  check(mobileUi.dockDisplay !== 'none', '手机端底部切题条可见');
  check(mobileUi.qRight <= mobileUi.innerWidth + 1 && mobileUi.qLeft >= -1, '手机端题目卡片在视口内');
  check(!!mobileUi.navCur && mobileUi.navCur.rect.left >= mobileUi.navRect.left - 1 && mobileUi.navCur.rect.right <= mobileUi.navRect.right + 1, '手机端当前题号完整可见');
  await screenshot('player-mobile.png', false);

  await click('#btnOpenSide');
  await waitExpr(`document.body.classList.contains('side-open') && getComputedStyle(document.getElementById('sidebar')).visibility === 'visible'`, 5000, '打开手机筛选抽屉');
  await waitFor(async () => {
    const rect = await evaluate(`(() => { var s = document.getElementById('sidebar').getBoundingClientRect(); return { left: s.left, right: s.right, innerWidth: window.innerWidth }; })()`);
    return rect.left >= -0.5 && rect.right <= rect.innerWidth + 0.5;
  }, 3000, '筛选抽屉展开动画');
  const drawer = await evaluate(`(() => {
    var s = document.getElementById('sidebar').getBoundingClientRect();
    return { left: s.left, width: s.width, right: s.right, innerWidth: window.innerWidth };
  })()`);
  console.log('筛选抽屉：' + JSON.stringify(drawer));
  check(drawer.left >= -1 && drawer.right <= drawer.innerWidth + 1 && drawer.width > 260, '手机筛选抽屉在视口内且宽度合适');
  await screenshot('player-mobile-filter.png', false);
  await click('#sideClose');
  await waitExpr(`!document.body.classList.contains('side-open')`, 5000, '关闭手机筛选抽屉');
  await waitExpr(`getComputedStyle(document.getElementById('sidebar')).visibility === 'hidden'`, 3000, '关闭后手机侧栏隐藏');
  check(true, '关闭后手机侧栏隐藏');

  // 手机端顶部“章节”快捷入口
  await evaluate(`document.getElementById('sidebar').scrollTop = 400`);
  await click('#btnOpenChapters');
  await waitExpr(`document.body.classList.contains('side-open') && getComputedStyle(document.getElementById('sidebar')).visibility === 'visible'`, 5000, '点击章节入口打开抽屉');
  await waitFor(async () => {
    const rect = await evaluate(`(() => { var s = document.getElementById('sidebar').getBoundingClientRect(); return { left: s.left, right: s.right, innerWidth: window.innerWidth }; })()`);
    return rect.left >= -0.5 && rect.right <= rect.innerWidth + 0.5;
  }, 3000, '章节抽屉展开动画');
  const chapterEntry = await evaluate(`(() => {
    var side = document.getElementById('sidebar');
    var active = document.querySelector('#secList .sec-item.on');
    var activeRect = active.getBoundingClientRect();
    var sideRect = side.getBoundingClientRect();
    return {
      scrollTop: side.scrollTop,
      activeText: active.textContent,
      activeVisible: activeRect.top >= sideRect.top && activeRect.bottom <= sideRect.bottom
    };
  })()`);
  check(chapterEntry.scrollTop === 0 && chapterEntry.activeVisible && chapterEntry.activeText.indexOf('全部专题') >= 0, '章节入口打开并定位到专题列表');
  await click('#sideClose');
  await waitExpr(`!document.body.classList.contains('side-open')`, 5000, '关闭章节抽屉');
  await waitExpr(`getComputedStyle(document.getElementById('sidebar')).visibility === 'hidden'`, 3000, '章节抽屉关闭后隐藏');
  await click('#dockNext');
  await expectText('#dockPos', '2 / 359', '底部切题条下一题可用');
  await click('#dockPrev');
  await expectText('#dockPos', '1 / 359', '底部切题条上一题可用');
  const footerClear = await evaluate(`(async () => {
    document.documentElement.style.scrollBehavior = 'auto';
    window.scrollTo(0, document.body.scrollHeight);
    await new Promise(r => setTimeout(r, 120));
    var footer = document.querySelector('.app-footer').getBoundingClientRect();
    var dock = document.getElementById('pagerDock').getBoundingClientRect();
    return { footerBottom: footer.bottom, dockTop: dock.top, clear: footer.bottom <= dock.top + 1 };
  })()`);
  check(footerClear.clear, '滚到底部时页脚不被切题条遮挡');
  await screenshot('player-mobile-bottom.png', false);

  // 恢复桌面视口，继续检查生成器多文件队列
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await waitFor(async () => (await evaluate('window.innerWidth')) === 1440, 5000, '恢复桌面视口');
  await send('Page.navigate', { url: pathToFileURL(generatorFile).href });
  await waitExpr('document.readyState === "complete" && !!document.getElementById("dropZone")', 10000, '返回生成器');
  const docNode2 = await send('DOM.getDocument');
  const inputNode2 = await send('DOM.querySelector', { nodeId: docNode2.root.nodeId, selector: '#fileInput' });
  await send('DOM.setFileInputFiles', { nodeId: inputNode2.nodeId, files: [maogaiDocx, oldDoc] });
  await waitExpr(`document.querySelectorAll('.file-card').length === 2 && !document.querySelector('.file-card.parsing')`, 60000, '多文件解析');
  const multiState = await evaluate(`({
    active: document.getElementById('activeFileName').textContent,
    title: document.getElementById('genTitle').value,
    headerCount: document.getElementById('headerCount').textContent,
    queueCount: document.getElementById('queueCount').textContent,
    statText: document.getElementById('statGrid').innerText,
    warnText: document.getElementById('warnBox').innerText,
    cards: Array.from(document.querySelectorAll('.file-card')).map(function (el) {
      return { name: el.querySelector('.file-name').textContent, meta: el.querySelector('.file-meta').textContent, cls: el.className };
    })
  })`);
  console.log('多文件队列：' + JSON.stringify(multiState.cards));
  check(multiState.headerCount === '2' && multiState.queueCount === '2', '多文件队列计数正确');
  check(multiState.active.indexOf('毛泽东') >= 0 && multiState.statText.indexOf('308') >= 0, '毛概 docx 解析为 308 题');
  check(multiState.warnText.indexOf('5 个') >= 0, '生成器显示毛概选项数量提醒');
  check(multiState.cards.every(c => c.cls.indexOf('error') < 0), '多文件中没有解析失败项');
  await click('.file-card:nth-child(2)');
  await waitExpr(`document.getElementById('activeFileName').textContent.indexOf('材料分析') >= 0`, 5000, '切换到旧版 .doc');
  const docState = await evaluate(`({
    title: document.getElementById('genTitle').value,
    statText: document.getElementById('statGrid').innerText,
    warnText: document.getElementById('warnBox').innerText
  })`);
  console.log('旧版 .doc 标题：' + docState.title);
  check(docState.statText.indexOf('24') >= 0 && docState.title.indexOf('材料分析') >= 0, '旧版 .doc 可解析并切换预览');
  check(docState.warnText.indexOf('缺少答案') >= 0, '旧版 .doc 缺少答案时给出提醒');
  await screenshot('generator-multifile-doc.png', true);
  await click('.file-card:first-child .file-remove');
  await waitExpr(`document.querySelectorAll('.file-card').length === 1`, 5000, '移除队列文件');
  check((await evaluate(`document.getElementById('headerCount').textContent`)) === '1', '移除题库后队列计数更新');

  check(runtimeErrors.length === 0, '无运行时异常（' + runtimeErrors.join(' | ') + '）');
  check(consoleErrors.length === 0, '无 console.error（' + consoleErrors.join(' | ') + '）');
  console.log('\n端到端测试全部通过。');
} finally {
  try { if (ws) ws.close(); } catch (_) {}
  try { edge.kill(); } catch (_) {}
  await sleep(600);
  try { rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
}
