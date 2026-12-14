import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const srcDir = path.join(path.dirname(__filename), 'src');
const outFile = path.resolve(path.dirname(__filename), '..', '题库练习页生成器.html');

function read(name) {
  return readFileSync(path.join(srcDir, name), 'utf8');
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

const parserJs = read('parser.js');
const playerCss = read('player.css');
const playerJs = read('player.js');
const generatorCss = read('generator.css');
const generatorJs = read('generator.js');
const template = read('generator.template.html');

const bundleJs = 'window.__PLAYER_BUNDLE__ = ' + safeJson({ css: playerCss, js: playerJs }) + ';';

const replacements = {
  '/*__GEN_CSS__*/': generatorCss,
  '/*__PARSER_JS__*/': inlineScript(parserJs),
  '/*__PLAYER_BUNDLE__*/': bundleJs,
  '/*__GEN_JS__*/': inlineScript(generatorJs)
};

let output = template;
for (const [marker, value] of Object.entries(replacements)) {
  if (!output.includes(marker)) throw new Error('模板缺少占位符：' + marker);
  output = output.split(marker).join(value);
}
if (/\/\*__[A-Z_]+__\*\//.test(output)) throw new Error('仍存在未替换的占位符');

writeFileSync(outFile, output, 'utf8');
const bytes = Buffer.byteLength(output, 'utf8');
console.log('生成器已输出：' + outFile);
console.log('文件大小：' + (bytes / 1024).toFixed(1) + ' KB');
console.log('播放器资源：CSS ' + (Buffer.byteLength(playerCss) / 1024).toFixed(1) + ' KB，JS ' + (Buffer.byteLength(playerJs) / 1024).toFixed(1) + ' KB');
