import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const projectDir = path.resolve(path.dirname(__filename), '..');
const srcDir = path.join(projectDir, 'src');
const rootDir = path.resolve(projectDir, '..');
const require = createRequire(import.meta.url);
const parser = require(path.join(srcDir, 'parser.js'));

const sampleDocx = 'C:/Users/lenovo/Desktop/考试题目/大一期末/政治/《思想道德与法治》题库2023版更新（2026年）.docx';
const outFile = path.join(rootDir, '示例-思想道德与法治题库练习页.html');

function read(name) { return readFileSync(path.join(srcDir, name), 'utf8'); }
function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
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

const bytes = readFileSync(sampleDocx);
const bank = await parser.parseArrayBuffer(bytes, path.basename(sampleDocx));
bank.sourceName = path.basename(sampleDocx);
const output = {
  title: bank.title,
  sourceName: bank.sourceName,
  sections: bank.sections,
  items: bank.items.map(it => ({
    id: it.id, sec: it.sec, secTitle: it.secTitle, type: it.type, num: it.num,
    stem: it.stem, opts: it.opts, ans: it.ans, ref: it.ref, extra: it.extra,
    explanation: it.explanation
  }))
};
const title = output.title || '题库练习';
const html = [
  '<!DOCTYPE html>',
  '<html lang="zh-CN">',
  '<head>',
  '<meta charset="UTF-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  '<meta name="color-scheme" content="light">',
  '<title>' + esc(title) + ' · 题库练习</title>',
  '<style>',
  inlineScript(read('player.css')),
  '</style>',
  '</head>',
  '<body>',
  '<div id="quiz-root"></div>',
  '<script>window.QUIZ_DATA = ' + safeJson(output) + ';</script>',
  '<script>',
  inlineScript(read('player.js')),
  '</script>',
  '</body>',
  '</html>'
].join('\n');
writeFileSync(outFile, html, 'utf8');
console.log('已解析：' + bank.items.length + ' 题，' + bank.sections.length + ' 节，提醒 ' + bank.warnings.length + ' 条');
console.log('示例练习页：' + outFile + '（' + (Buffer.byteLength(html) / 1024).toFixed(1) + ' KB）');
