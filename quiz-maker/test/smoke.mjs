import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Parser = require('../src/parser.js');

const files = [
  'C:/Users/lenovo/Desktop/考试题目/大一期末/政治/《思想道德与法治》题库2023版更新（2026年）.docx',
  'C:/Users/lenovo/Desktop/考试题目/大一期末/毛概/“毛泽东思想和中国特色社会主义理论体系概论”辅导2023版(1)(1).docx',
  'C:/Users/lenovo/Desktop/考试题目/大一期末/毛概/（材料分析）“概论”课教学习题(1).doc'
];

for (const file of files) {
  if (!fs.existsSync(file)) { console.log('MISSING', file); continue; }
  const buf = fs.readFileSync(file);
  try {
    const bank = await Parser.parseArrayBuffer(buf, file.split('/').pop());
    console.log('\n===', file.split('/').pop(), '===');
    console.log('title:', bank.title, 'format:', bank.format);
    console.log('sections:', bank.sections.length, 'items:', bank.items.length, 'stats:', bank.stats);
    console.log('warnings:', bank.warnings.length);
    bank.warnings.slice(0, 30).forEach(w => console.log(' !', w));
    console.log('first items:', bank.items.slice(0, 3).map(i => ({ type: i.type, num: i.num, stem: i.stem.slice(0, 50), opts: i.opts.length, ans: i.ans, ref: i.ref.slice(0, 50) })));
    console.log('case:', bank.items.filter(i => i.type === 'case').slice(0, 2).map(i => ({ sec: i.secTitle, stem: i.stem.slice(0, 50), extra: i.extra.length, ref: i.ref.slice(0, 60) })));
    console.log('sections list:', bank.sections.map(s => s.title).slice(0, 20));
    console.log('type counts:', bank.stats.typeCounts);
  } catch (e) {
    console.log('\n=== FAILED', file, '===');
    console.log(e.stack || e);
  }
}
