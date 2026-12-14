/*!
 * 题库解析器（题库工坊）
 * 纯浏览器端解析 .docx / .doc / 文本型题库，不依赖任何外部库。
 * 同时兼容 Node.js，便于自动化测试。
 */
(function (root) {
  'use strict';

  const TYPE_LABELS = {
    single: '单选题',
    multi: '多选题',
    judge: '判断题',
    short: '简答题',
    case: '材料分析题'
  };
  const TYPE_ORDER = ['single', 'multi', 'judge', 'short', 'case'];
  const CN_DIGITS = { '零': 0, '〇': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };

  // ---------------------------------------------------------------------------
  // 基础工具
  // ---------------------------------------------------------------------------

  function cleanSpace(s) {
    return String(s == null ? '' : s)
      .replace(/\r\n?/g, '\n')
      .replace(/[\u00a0\u2002\u2003\u2009\u3000]/g, ' ')
      .replace(/[ \t\f\v]+/g, ' ')
      .trim();
  }

  function cleanMultiline(s) {
    return String(s == null ? '' : s)
      .replace(/\r\n?/g, '\n')
      .replace(/[\u00a0\u2002\u2003\u2009\u3000]/g, ' ')
      .replace(/[ \t\f\v]+/g, ' ')
      .split('\n').map(x => x.trim()).filter(Boolean).join('\n');
  }

  function normForMatch(s) {
    return String(s == null ? '' : s).replace(/[\s\u3000]+/g, '')
      .replace(/[，。；;：:、！!？?“”"'‘’《》【】（）()\[\]<>·…—\-_/\\]/g, '')
      .toLowerCase();
  }

  function combineText(a, b) {
    a = String(a || '').trim();
    b = String(b || '').trim();
    if (!a) return b;
    if (!b) return a;
    if (/[A-Za-z0-9]$/.test(a) && /^[A-Za-z0-9]/.test(b)) return a + ' ' + b;
    return a + b;
  }

  function uniquePush(arr, value) {
    if (value && !arr.includes(value)) arr.push(value);
  }

  function baseName(fileName) {
    return String(fileName || '题库').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '_').trim() || '题库';
  }

  function decodeXmlEntities(s) {
    return String(s || '').replace(/&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z]+));/g, function (m, hex, dec, name) {
      if (hex) {
        try { return String.fromCodePoint(parseInt(hex, 16)); } catch (_) { return ''; }
      }
      if (dec) {
        try { return String.fromCodePoint(parseInt(dec, 10)); } catch (_) { return ''; }
      }
      const map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
      return Object.prototype.hasOwnProperty.call(map, name) ? map[name] : m;
    });
  }

  function parseChineseNumber(s) {
    s = String(s || '').trim();
    if (!s) return 0;
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    let result = 0, section = 0, number = 0;
    for (const ch of s) {
      if (ch === '百') { result += (number || 1) * 100; number = 0; }
      else if (ch === '十') { result += (number || 1) * 10; number = 0; }
      else if (ch === '零' || ch === '〇') { number = 0; }
      else if (CN_DIGITS[ch] != null) { number = CN_DIGITS[ch]; }
    }
    return result + number;
  }

  function makeIdFactory() {
    let lastSec = '', id = 0;
    return function (item) {
      item.id = ++id;
      return item;
    };
  }

  // ---------------------------------------------------------------------------
  // 极简 XML 解析（WordprocessingML 足够）
  // ---------------------------------------------------------------------------

  function parseXml(xml) {
    const root = { name: '#root', attrs: {}, children: [] };
    const stack = [root];
    const n = xml.length;
    let i = 0;

    function pushText(text) {
      if (text) stack[stack.length - 1].children.push(text);
    }

    function parseAttributes(content) {
      const attrs = {};
      const re = /([^\s=\/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let m;
      while ((m = re.exec(content))) {
        const name = m[1];
        const val = decodeXmlEntities(m[2] != null ? m[2] : m[3]);
        attrs[name] = val;
        const short = name.includes(':') ? name.split(':').pop() : name;
        if (short && !(short in attrs)) attrs[short] = val;
      }
      return attrs;
    }

    while (i < n) {
      if (xml[i] !== '<') {
        const j = xml.indexOf('<', i);
        const end = j === -1 ? n : j;
        pushText(decodeXmlEntities(xml.slice(i, end)));
        i = end;
        continue;
      }
      if (xml.startsWith('<!--', i)) {
        const j = xml.indexOf('-->', i + 4);
        i = j === -1 ? n : j + 3;
        continue;
      }
      if (xml.startsWith('<![CDATA[', i)) {
        const j = xml.indexOf(']]>', i + 9);
        const end = j === -1 ? n : j;
        pushText(xml.slice(i + 9, end));
        i = j === -1 ? n : j + 3;
        continue;
      }
      if (xml.startsWith('<?', i)) {
        const j = xml.indexOf('?>', i + 2);
        i = j === -1 ? n : j + 2;
        continue;
      }
      if (xml.startsWith('<!', i)) {
        const j = xml.indexOf('>', i + 2);
        i = j === -1 ? n : j + 1;
        continue;
      }
      if (xml[i + 1] === '/') {
        const j = xml.indexOf('>', i + 2);
        const name = xml.slice(i + 2, j === -1 ? n : j).trim();
        for (let k = stack.length - 1; k >= 1; k--) {
          if (stack[k].name === name) { stack.length = k; break; }
        }
        i = j === -1 ? n : j + 1;
        continue;
      }

      let j = i + 1, quote = null;
      while (j < n) {
        const c = xml[j];
        if (quote) { if (c === quote) quote = null; }
        else if (c === '"' || c === "'") quote = c;
        else if (c === '>') break;
        j++;
      }
      const raw = xml.slice(i + 1, j);
      const selfClosing = /\/\s*$/.test(raw);
      const head = selfClosing ? raw.replace(/\/\s*$/, '') : raw;
      const tagMatch = head.match(/^([^\s>]+)/);
      if (!tagMatch) { i = j + 1; continue; }
      const name = tagMatch[1];
      const node = { name: name, attrs: parseAttributes(head.slice(name.length)), children: [] };
      stack[stack.length - 1].children.push(node);
      if (!selfClosing) stack.push(node);
      i = j + 1;
    }
    return root;
  }

  function lname(node) {
    if (!node || typeof node === 'string' || !node.name) return '';
    const name = node.name;
    return name.includes(':') ? name.split(':').pop() : name;
  }

  function elementChildren(node, local) {
    if (!node || !node.children) return [];
    return node.children.filter(c => typeof c !== 'string' && (!local || lname(c) === local));
  }

  function findFirst(node, local) {
    if (!node || typeof node === 'string') return null;
    if (lname(node) === local) return node;
    for (const child of node.children || []) {
      const found = findFirst(child, local);
      if (found) return found;
    }
    return null;
  }

  function getAttr(node, ...names) {
    if (!node || !node.attrs) return '';
    for (const name of names) {
      if (node.attrs[name] != null) return node.attrs[name];
      const found = Object.keys(node.attrs).find(k => k.split(':').pop() === name);
      if (found) return node.attrs[found];
    }
    return '';
  }

  function rawTextOf(node) {
    if (typeof node === 'string') return node;
    if (!node || !node.children) return '';
    let out = '';
    for (const child of node.children) out += rawTextOf(child);
    return out;
  }

  function chooseAlternateContent(node, walk) {
    const choices = elementChildren(node, 'Choice');
    const fallback = elementChildren(node, 'Fallback')[0];
    const target = choices[0] || fallback;
    if (target) walk(target);
  }

  function paragraphText(p) {
    const chunks = [];
    function walk(node) {
      if (typeof node === 'string') { chunks.push(node); return; }
      if (!node || !node.children) return;
      const ln = lname(node);
      if (ln === 'AlternateContent') { chooseAlternateContent(node, walk); return; }
      if (ln === 'del' || ln === 'moveFrom' || ln === 'instrText' || ln === 'delText' || ln === 'pPr' || ln === 'rPr') return;
      if (ln === 't') { chunks.push(rawTextOf(node)); return; }
      if (ln === 'tab') { chunks.push('\t'); return; }
      if (ln === 'br' || ln === 'cr') { chunks.push('\n'); return; }
      if (ln === 'noBreakHyphen') { chunks.push('-'); return; }
      if (ln === 'softHyphen') return;
      if (ln === 'sym') {
        const code = getAttr(node, 'char');
        if (code) {
          const num = parseInt(code, 16);
          if (!isNaN(num)) chunks.push(String.fromCharCode(num));
        }
        return;
      }
      for (const child of node.children) walk(child);
    }
    walk(p);
    return chunks.join('');
  }

  function paragraphStyle(p) {
    const pPr = elementChildren(p, 'pPr')[0];
    if (!pPr) return '';
    const pStyle = elementChildren(pPr, 'pStyle')[0];
    return pStyle ? String(getAttr(pStyle, 'val') || '') : '';
  }

  function extractTableRows(tbl) {
    const rows = [];
    function visitRows(node) {
      for (const child of node.children || []) {
        if (typeof child === 'string') continue;
        const ln = lname(child);
        if (ln === 'tbl') continue;
        if (ln === 'tr') { rows.push(extractRow(child)); }
        else if (ln === 'sdt' || ln === 'sdtContent' || ln === 'customXml' || ln === 'ins' || ln === 'moveTo') visitRows(child);
      }
    }
    function extractRow(tr) {
      const cells = [];
      function visitCells(node) {
        for (const child of node.children || []) {
          if (typeof child === 'string') continue;
          const ln = lname(child);
          if (ln === 'tc') {
            const cellBlocks = [];
            flattenBlocks(child, cellBlocks);
            const pieces = [];
            for (const b of cellBlocks) {
              if (b.kind === 'p') pieces.push(b.text);
              else if (b.kind === 'table') for (const r of b.rows) pieces.push(r.join('\t'));
            }
            cells.push(cleanMultiline(pieces.join('\n')));
          } else if (ln === 'sdt' || ln === 'sdtContent' || ln === 'customXml' || ln === 'ins' || ln === 'moveTo') visitCells(child);
        }
      }
      visitCells(tr);
      return cells;
    }
    visitRows(tbl);
    return rows;
  }

  function flattenBlocks(container, out) {
    if (!container || !container.children) return;
    for (const child of container.children) {
      if (typeof child === 'string') continue;
      const ln = lname(child);
      if (ln === 'p') {
        const text = cleanMultiline(paragraphText(child));
        if (text) out.push({ kind: 'p', text: text, style: paragraphStyle(child) });
      } else if (ln === 'tbl') {
        const rows = extractTableRows(child).filter(r => r.some(c => c.trim()));
        if (rows.length) out.push({ kind: 'table', rows: rows });
      } else if (ln === 'AlternateContent') {
        const choices = elementChildren(child, 'Choice');
        const fallback = elementChildren(child, 'Fallback')[0];
        const target = choices[0] || fallback;
        if (target) flattenBlocks(target, out);
      } else if (ln === 'sectPr') {
        continue;
      } else {
        flattenBlocks(child, out);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // ZIP（DOCX）
  // ---------------------------------------------------------------------------

  function u16(view, off) { return view.getUint16(off, true); }
  function u32(view, off) { return view.getUint32(off, true); }

  function findSignatureBack(bytes, sig0, sig1, sig2, sig3, maxBack) {
    const n = bytes.length;
    const start = Math.max(0, n - (maxBack || 70000));
    for (let i = n - 4; i >= start; i--) {
      if (bytes[i] === sig0 && bytes[i + 1] === sig1 && bytes[i + 2] === sig2 && bytes[i + 3] === sig3) return i;
    }
    return -1;
  }

  function readZipDirectory(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const eocd = findSignatureBack(bytes, 0x50, 0x4b, 0x05, 0x06, 70000);
    if (eocd < 0) throw new Error('不是有效的 DOCX 文件（缺少 ZIP 目录）');
    const count = u16(view, eocd + 10);
    const cdOffset = u32(view, eocd + 16);
    const cdSize = u32(view, eocd + 12);
    if (cdOffset === 0xffffffff || count === 0xffff) {
      throw new Error('暂不支持 ZIP64 格式的 DOCX，请用 Word/WPS 重新保存后再试');
    }
    const entries = new Map();
    let p = cdOffset;
    const end = cdOffset + cdSize;
    const decoder = new TextDecoder('utf-8');
    for (let i = 0; i < count && p + 46 <= Math.min(end, bytes.length); i++) {
      if (u32(view, p) !== 0x02014b50) break;
      const flags = u16(view, p + 8);
      const method = u16(view, p + 10);
      const compSize = u32(view, p + 20);
      const uncompSize = u32(view, p + 24);
      const nameLen = u16(view, p + 28);
      const extraLen = u16(view, p + 30);
      const commentLen = u16(view, p + 32);
      const localOffset = u32(view, p + 42);
      const nameBytes = bytes.subarray(p + 46, p + 46 + nameLen);
      let name;
      if (flags & 0x800) name = decoder.decode(nameBytes);
      else name = decoder.decode(nameBytes);
      entries.set(name.replace(/\\/g, '/'), { method, compSize, uncompSize, localOffset, flags });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream !== 'undefined') {
      try {
        const ds = new DecompressionStream('deflate-raw');
        const stream = new Blob([bytes]).stream().pipeThrough(ds);
        return new Uint8Array(await new Response(stream).arrayBuffer());
      } catch (e) {
        // 继续尝试后端 fallback
      }
    }
    if (typeof process !== 'undefined' && process.versions && process.versions.node) {
      try {
        const zlib = await import('node:zlib');
        return new Uint8Array(zlib.inflateRawSync(Buffer.from(bytes)));
      } catch (e) { /* ignore */ }
    }
    throw new Error('当前浏览器不支持 DOCX 解压，请使用新版 Edge/Chrome 打开，或先把文档另存为 .docx');
  }

  async function readZipEntry(bytes, entry) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const local = entry.localOffset;
    if (u32(view, local) !== 0x04034b50) throw new Error('DOCX 内部文件损坏（本地文件头无效）');
    const nameLen = u16(view, local + 26);
    const extraLen = u16(view, local + 28);
    const dataStart = local + 30 + nameLen + extraLen;
    const data = bytes.subarray(dataStart, dataStart + entry.compSize);
    if (entry.method === 0) return data;
    if (entry.method === 8) return await inflateRaw(data);
    throw new Error('DOCX 使用了不支持的压缩方式（' + entry.method + '）');
  }

  // ---------------------------------------------------------------------------
  // 旧版 .doc（OLE / Word 97-2003）
  // ---------------------------------------------------------------------------

  const FREE_SECTOR = 0xffffffff;
  const END_OF_CHAIN = 0xfffffffe;
  const FAT_SECTOR = 0xfffffffd;
  const DIFAT_SECTOR = 0xfffffffc;

  class CompoundFile {
    constructor(bytes) {
      this.bytes = bytes;
      this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let i = 0; i < 8; i++) {
        const expected = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1][i];
        if (bytes[i] !== expected) throw new Error('不是有效的旧版 .doc 文件（OLE 签名无效）');
      }
      this.sectorShift = u16(this.view, 0x1e);
      this.miniSectorShift = u16(this.view, 0x20);
      this.sectorSize = 1 << this.sectorShift;
      this.miniSectorSize = 1 << this.miniSectorShift;
      this.numFatSectors = u32(this.view, 0x2c);
      this.firstDirSector = u32(this.view, 0x30);
      this.miniCutoff = u32(this.view, 0x38);
      this.firstMiniFatSector = u32(this.view, 0x3c);
      this.numMiniFatSectors = u32(this.view, 0x40);
      this.firstDifatSector = u32(this.view, 0x44);
      this.numDifatSectors = u32(this.view, 0x48);
      this.fat = [];
      this.miniFat = [];
      this.entries = [];
      this._buildFat();
      this._readDirectory();
      this._buildMiniFat();
    }

    sectorData(sid) {
      const off = (sid + 1) * this.sectorSize;
      if (sid === END_OF_CHAIN || sid === FREE_SECTOR || off < 0 || off >= this.bytes.length) return new Uint8Array(0);
      const end = Math.min(off + this.sectorSize, this.bytes.length);
      return this.bytes.subarray(off, end);
    }

    _buildFat() {
      const fatSectorIds = [];
      for (let i = 0; i < 109; i++) {
        const sid = u32(this.view, 0x4c + i * 4);
        if (sid !== FREE_SECTOR && sid !== 0) fatSectorIds.push(sid);
      }
      let difat = this.firstDifatSector;
      let guard = 0;
      while (difat !== END_OF_CHAIN && difat !== FREE_SECTOR && guard++ < 100000) {
        const sec = this.sectorData(difat);
        if (!sec.length) break;
        const dv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
        const entries = Math.floor(sec.length / 4);
        for (let i = 0; i < entries - 1; i++) {
          const sid = dv.getUint32(i * 4, true);
          if (sid !== FREE_SECTOR) fatSectorIds.push(sid);
        }
        difat = dv.getUint32((entries - 1) * 4, true);
      }
      const unique = [...new Set(fatSectorIds)];
      for (const sid of unique) {
        if (sid === FREE_SECTOR || sid >= 0xfffffffa) continue;
        const sec = this.sectorData(sid);
        if (!sec.length) continue;
        const dv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
        for (let i = 0; i < Math.floor(sec.length / 4); i++) this.fat.push(dv.getUint32(i * 4, true));
      }
    }

    _readDirectory() {
      let sid = this.firstDirSector;
      let guard = 0;
      const dirBytes = [];
      while (sid !== END_OF_CHAIN && sid !== FREE_SECTOR && guard++ < 100000) {
        const sec = this.sectorData(sid);
        if (!sec.length) break;
        dirBytes.push(sec);
        const next = this.fat[sid];
        if (next == null) break;
        sid = next;
      }
      const total = dirBytes.reduce((n, b) => n + b.length, 0);
      const all = new Uint8Array(total);
      let pos = 0;
      for (const b of dirBytes) { all.set(b, pos); pos += b.length; }
      for (let off = 0; off + 128 <= all.length; off += 128) {
        const dv = new DataView(all.buffer, all.byteOffset, all.byteLength);
        const nameLen = dv.getUint16(off + 0x40, true);
        let name = '';
        if (nameLen >= 2 && nameLen <= 64) {
          for (let i = 0; i < nameLen - 2; i += 2) {
            const code = dv.getUint16(off + i, true);
            if (code) name += String.fromCharCode(code);
          }
        }
        const type = all[off + 0x42];
        const startSector = dv.getUint32(off + 0x74, true);
        const lowSize = dv.getUint32(off + 0x78, true);
        const highSize = dv.getUint32(off + 0x7c, true);
        const size = highSize ? highSize * 0x100000000 + lowSize : lowSize;
        if (type !== 0) this.entries.push({ name, type, startSector, size });
      }
    }

    _buildMiniFat() {
      let sid = this.firstMiniFatSector;
      let guard = 0;
      while (sid !== END_OF_CHAIN && sid !== FREE_SECTOR && guard++ < 100000) {
        const sec = this.sectorData(sid);
        if (!sec.length) break;
        const dv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
        for (let i = 0; i < Math.floor(sec.length / 4); i++) this.miniFat.push(dv.getUint32(i * 4, true));
        const next = this.fat[sid];
        if (next == null) break;
        sid = next;
      }
    }

    getEntry(name) {
      return this.entries.find(e => e.name.toLowerCase() === String(name).toLowerCase()) || null;
    }

    readChain(start, size, mini) {
      const sectorSize = mini ? this.miniSectorSize : this.sectorSize;
      const table = mini ? this.miniFat : this.fat;
      const pieces = [];
      let sid = start, guard = 0, total = 0;
      while (sid !== END_OF_CHAIN && sid !== FREE_SECTOR && guard++ < 500000) {
        let sec;
        if (mini) {
          const root = this.getEntry('Root Entry');
          if (!root) break;
          const rootBytes = this._readNormal(root.startSector, root.size);
          const off = sid * this.miniSectorSize;
          if (off >= rootBytes.length) break;
          sec = rootBytes.subarray(off, Math.min(off + this.miniSectorSize, rootBytes.length));
        } else {
          sec = this.sectorData(sid);
        }
        if (!sec.length) break;
        pieces.push(sec);
        total += sec.length;
        if (size && total >= size) break;
        const next = table[sid];
        if (next == null) break;
        sid = next;
      }
      const out = new Uint8Array(Math.min(size || total, total));
      let pos = 0;
      for (const piece of pieces) {
        const remain = out.length - pos;
        if (remain <= 0) break;
        out.set(piece.subarray(0, Math.min(piece.length, remain)), pos);
        pos += Math.min(piece.length, remain);
      }
      return out;
    }

    _readNormal(start, size) {
      const sectorSize = this.sectorSize;
      const pieces = [];
      let sid = start, guard = 0, total = 0;
      while (sid !== END_OF_CHAIN && sid !== FREE_SECTOR && guard++ < 500000) {
        const sec = this.sectorData(sid);
        if (!sec.length) break;
        pieces.push(sec);
        total += sec.length;
        if (size && total >= size) break;
        const next = this.fat[sid];
        if (next == null) break;
        sid = next;
      }
      const out = new Uint8Array(Math.min(size || total, total));
      let pos = 0;
      for (const piece of pieces) {
        const remain = out.length - pos;
        if (remain <= 0) break;
        out.set(piece.subarray(0, Math.min(piece.length, remain)), pos);
        pos += Math.min(piece.length, remain);
      }
      return out;
    }

    readStream(entry) {
      if (!entry) return new Uint8Array(0);
      if (entry.size === 0) return new Uint8Array(0);
      if (entry.size < this.miniCutoff) return this.readChain(entry.startSector, entry.size, true);
      return this.readChain(entry.startSector, entry.size, false);
    }
  }

  function decodeLegacyBytes(bytes, preferCjk) {
    if (!bytes || !bytes.length) return '';
    if (preferCjk) {
      try { return new TextDecoder('gb18030').decode(bytes); } catch (_) { /* ignore */ }
    }
    try { return new TextDecoder('windows-1252').decode(bytes); } catch (_) { /* ignore */ }
    let out = '';
    for (const b of bytes) out += (b >= 0x80 && b <= 0x9f) ? '?' : String.fromCharCode(b);
    return out;
  }

  function stripWordFields(text) {
    let out = '';
    const stack = [];
    for (const ch of text) {
      if (ch === '\x13') { stack.push(false); continue; }
      if (ch === '\x14') { if (stack.length) stack[stack.length - 1] = true; continue; }
      if (ch === '\x15') { if (stack.length) stack.pop(); continue; }
      if (stack.length && stack[stack.length - 1] === false) continue;
      out += ch;
    }
    return out;
  }

  function cleanWordText(text) {
    text = stripWordFields(text);
    return text
      .replace(/\x07/g, '\t')
      .replace(/\x0b/g, '\n')
      .replace(/\x0c/g, '\n')
      .replace(/\x0e/g, '\n')
      .replace(/\x1e/g, '-')
      .replace(/\x1f/g, '')
      .replace(/[\x00-\x08\x0e-\x1f]/g, '')
      .replace(/\r\n?/g, '\n');
  }

  function word97Text(compound, wordEntry, tableEntry) {
    const word = compound.readStream(wordEntry);
    if (word.length < 0x1aa) throw new Error('Word 文档头不完整');
    const wv = new DataView(word.buffer, word.byteOffset, word.byteLength);
    if (wv.getUint16(0, true) !== 0xa5ec) throw new Error('Word 97 文档头无效');
    const flags = wv.getUint16(0x0a, true);
    const table = tableEntry || compound.getEntry((flags & 0x0200) ? '1Table' : '0Table');
    if (!table) throw new Error('Word 文档缺少 1Table/0Table 数据');
    const tbl = compound.readStream(table);
    const tv = new DataView(tbl.buffer, tbl.byteOffset, tbl.byteLength);
    const fcClx = wv.getUint32(0x01a2, true);
    const lcbClx = wv.getUint32(0x01a6, true);
    const ccpText = wv.getUint32(0x004c, true);
    if (fcClx + lcbClx > tbl.length) throw new Error('Word 文本片段表超出范围');

    let p = fcClx;
    const end = fcClx + lcbClx;
    const pieces = [];
    while (p + 1 < end) {
      const clxt = tbl[p++];
      if (clxt === 1) {
        if (p + 2 > end) break;
        const cb = tv.getUint16(p, true); p += 2 + cb;
      } else if (clxt === 2) {
        if (p + 4 > end) break;
        const lcb = tv.getUint32(p, true); p += 4;
        if (p + lcb > end) break;
        const n = Math.floor((lcb - 4) / 12);
        if (n > 0) {
          const cps = [];
          for (let i = 0; i <= n; i++) cps.push(tv.getUint32(p + i * 4, true));
          const pcdStart = p + (n + 1) * 4;
          for (let i = 0; i < n; i++) {
            const pcd = pcdStart + i * 8;
            if (pcd + 8 > end) break;
            const fcRaw = tv.getUint32(pcd + 2, true);
            const compressed = (fcRaw & 0x40000000) !== 0;
            let fc = fcRaw & 0x3fffffff;
            if (compressed) fc = Math.floor(fc / 2);
            const len = cps[i + 1] - cps[i];
            if (len <= 0) continue;
            pieces.push({ fc, len, compressed });
          }
        }
        p += lcb;
      } else {
        break;
      }
    }

    let text = '';
    for (const piece of pieces) {
      if (piece.fc < 0 || piece.fc > word.length) continue;
      if (piece.compressed) {
        const bytes = word.subarray(piece.fc, Math.min(piece.fc + piece.len, word.length));
        const hasHigh = bytes.some(b => b >= 0x80);
        let decoded;
        if (hasHigh) {
          const gb = decodeLegacyBytes(bytes, true);
          const cp = decodeLegacyBytes(bytes, false);
          const cjkCount = (gb.match(/[\u4e00-\u9fff]/g) || []).length;
          decoded = cjkCount >= 2 ? gb : cp;
        } else {
          decoded = decodeLegacyBytes(bytes, false);
        }
        text += decoded;
      } else {
        const bytes = word.subarray(piece.fc, Math.min(piece.fc + piece.len * 2, word.length));
        if (bytes.length >= 2) {
          try { text += new TextDecoder('utf-16le').decode(bytes); } catch (_) { /* ignore */ }
        }
      }
    }
    if (ccpText > 0 && text.length > ccpText) text = text.slice(0, ccpText);
    return cleanWordText(text);
  }

  // ---------------------------------------------------------------------------
  // RTF / HTML / 纯文本
  // ---------------------------------------------------------------------------

  function decodeCodePageBytes(bytes, cpg) {
    const normalized = String(cpg || 1252).toLowerCase();
    try {
      if (normalized === '936' || normalized === 'gbk' || normalized === 'gb2312' || normalized === 'gb18030') return new TextDecoder('gb18030').decode(bytes);
      if (normalized === '65001' || normalized === 'utf8' || normalized === 'utf-8') return new TextDecoder('utf-8').decode(bytes);
      if (normalized === '950' || normalized === 'big5') return new TextDecoder('big5').decode(bytes);
      return new TextDecoder('windows-1252').decode(bytes);
    } catch (_) {
      return decodeLegacyBytes(bytes, false);
    }
  }

  function rtfToText(rtf) {
    const stack = [];
    let skip = false;
    let skipState = false;
    let uc = 1;
    let cpg = 1252;
    let out = '';
    let pending = null;
    let i = 0;
    const n = rtf.length;
    let ucSkip = 0;
    let byteRun = [];
    let byteCp = 1252;

    function flushBytes() {
      if (byteRun.length) {
        out += decodeCodePageBytes(Uint8Array.from(byteRun), byteCp);
        byteRun = [];
      }
    }
    const skipDestinations = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr', 'footnote', 'field', 'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'xmlnstbl', 'themedata', 'colorschememapping', 'datastore', 'latentstyles', 'filetbl', 'revtbl', 'mhtwhite']);

    while (i < n) {
      const ch = rtf[i];
      if (ch === '{') {
        stack.push({ skip: skip, uc: uc, cpg: cpg, skipState: skipState });
        i++;
        continue;
      }
      if (ch === '}') {
        flushBytes();
        const prev = stack.pop();
        if (prev) { skip = prev.skip; uc = prev.uc; cpg = prev.cpg; skipState = prev.skipState; }
        i++;
        continue;
      }
      if (ch === '\\') {
        i++;
        if (i >= n) break;
        const c = rtf[i];
        if (c === '\\' || c === '{' || c === '}') {
          if (!skip) { flushBytes(); out += c; }
          i++;
          continue;
        }
        if (c === "'") {
          i++;
          const hex = rtf.slice(i, i + 2);
          if (/^[0-9a-fA-F]{2}$/.test(hex)) {
            if (!skip) { byteCp = cpg; byteRun.push(parseInt(hex, 16)); }
            i += 2;
          } else {
            if (!skip) flushBytes();
          }
          continue;
        }
        if (c === '~') { if (!skip) { flushBytes(); out += '\u00a0'; } i++; continue; }
        if (c === '-') { i++; continue; }
        if (c === '_') { if (!skip) { flushBytes(); out += '-'; } i++; continue; }
        if (c === '\n' || c === '\r') { if (!skip) { flushBytes(); out += '\n'; } i++; continue; }
        if (!/[a-zA-Z]/.test(c)) {
          if (!skip) { flushBytes(); if (c !== '*') out += c; }
          i++;
          continue;
        }
        let word = '';
        while (i < n && /[a-zA-Z]/.test(rtf[i])) word += rtf[i++];
        let sign = 1;
        if (rtf[i] === '-') { sign = -1; i++; }
        let digits = '';
        while (i < n && /[0-9]/.test(rtf[i])) digits += rtf[i++];
        const val = digits ? sign * parseInt(digits, 10) : null;
        if (rtf[i] === ' ') i++;

        if (word === 'uc' && val != null) { uc = val; continue; }
        if (word === 'ansicpg' && val != null) { cpg = val; continue; }
        if (skipDestinations.has(word)) { skip = true; skipState = true; continue; }
        if (word === 'par' || word === 'line') { if (!skip) { flushBytes(); out += '\n'; } continue; }
        if (word === 'tab') { if (!skip) { flushBytes(); out += '\t'; } continue; }
        if (word === 'u' && val != null) {
          if (!skip) { flushBytes(); const code = val < 0 ? val + 65536 : val; out += String.fromCharCode(code); }
          ucSkip = Math.max(0, uc);
          continue;
        }
        if (word === 'emdash') { if (!skip) { flushBytes(); out += '—'; } continue; }
        if (word === 'endash') { if (!skip) { flushBytes(); out += '–'; } continue; }
        if (word === 'bullet') { if (!skip) { flushBytes(); out += '·'; } continue; }
        // 其它控制词忽略
        continue;
      }
      if (ch === '\r' || ch === '\n') { i++; continue; }
      if (!skip) {
        if (ucSkip > 0 && ch !== '\\') { ucSkip--; i++; continue; }
        flushBytes();
        out += ch;
      }
      i++;
    }
    flushBytes();
    return out.replace(/\r\n?/g, '\n');
  }

  function decodeEntitiesLoose(s) {
    return decodeXmlEntities(String(s || ''))
      .replace(/&nbsp;/gi, ' ')
      .replace(/&#(\d+);/g, function (m, d) { try { return String.fromCodePoint(+d); } catch (_) { return m; } })
      .replace(/&#x([0-9a-f]+);/gi, function (m, h) { try { return String.fromCodePoint(parseInt(h, 16)); } catch (_) { return m; } });
  }

  function htmlToText(html) {
    let s = String(html || '');
    s = s.replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<head[\s\S]*?<\/head>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|h[1-6]|tr|table|section|article)>/gi, '\n')
      .replace(/<\/t[dh]>/gi, '\t')
      .replace(/<[^>]+>/g, '');
    return decodeEntitiesLoose(s).replace(/\r\n?/g, '\n');
  }

  function detectTextEncoding(bytes) {
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { encoding: 'utf-8', offset: 3 };
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return { encoding: 'utf-16le', offset: 2 };
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return { encoding: 'utf-16be', offset: 2 };
    return { encoding: 'utf-8', offset: 0 };
  }

  function decodePlainBytes(bytes) {
    const info = detectTextEncoding(bytes);
    let text = '';
    try { text = new TextDecoder(info.encoding).decode(bytes.subarray(info.offset)); } catch (_) { text = new TextDecoder('utf-8').decode(bytes); }
    if (info.encoding === 'utf-8' && /\ufffd/.test(text)) {
      try { const gb = new TextDecoder('gb18030').decode(bytes); if ((gb.match(/[\u4e00-\u9fff]/g) || []).length > (text.match(/[\u4e00-\u9fff]/g) || []).length) text = gb; } catch (_) { /* ignore */ }
    }
    return text;
  }

  // ---------------------------------------------------------------------------
  // 行级解析辅助
  // ---------------------------------------------------------------------------

  const OPTION_KEYS = 'ABCDEFGH';

  function normalizeKey(ch) {
    return String(ch || '').toUpperCase()
      .replace(/[\uFF01-\uFF5E]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  }

  function isTypeHeading(text) {
    return !!detectTypeHeading(text);
  }

  function detectTypeHeading(raw) {
    let t = cleanSpace(raw).replace(/\s+/g, '');
    if (!t) return null;
    t = t.replace(/^[（(]?[一二三四五六七八九十百零〇\d]+[）)]?[、.．]?/, '');
    const patterns = [
      { type: 'single', re: /^(?:单项选择题?|单选题?)(?:[（(][^（）()]*[）)])?[:：]?$/ },
      { type: 'multi', re: /^(?:多项选择题?|多选题?)(?:[（(][^（）()]*[）)])?[:：]?$/ },
      { type: 'judge', re: /^(?:判断题?)(?:[（(][^（）()]*[）)])?[:：]?$/ },
      { type: 'short', re: /^(?:简答题?|简答|名词解释|填空题?|辨析题?|论述题?)(?:[（(][^（）()]*[）)])?[:：]?$/ },
      { type: 'case', re: /^(?:材料分析题?|材料题?|案例分析题?|案例题?|阅读分析题?|分析题?)(?:[（(][^（）()]*[）)])?[:：]?$/ }
    ];
    for (const p of patterns) if (p.re.test(t)) return { type: p.type };
    return null;
  }

  function typeFromCell(raw) {
    const th = detectTypeHeading(raw);
    if (th) return th.type;
    const t = cleanSpace(raw);
    if (/单项选择|单选/.test(t)) return 'single';
    if (/多项选择|多选/.test(t)) return 'multi';
    if (/判断/.test(t)) return 'judge';
    if (/材料分析|案例分析/.test(t)) return 'case';
    if (/简答|名词解释|填空|辨析|论述/.test(t)) return 'short';
    return null;
  }

  function detectInlineTypeTag(text) {
    let t = cleanSpace(text);
    let m = t.match(/^(\d{1,4})\s*[.．、)）]\s*[（(【\[]\s*(单项选择题?|单选题?|多项选择题?|多选题?|判断题?|简答题?|材料分析题?|案例分析题?|名词解释|填空题?|论述题?|辨析题?)\s*[）)】\]]\s*/);
    if (!m) return null;
    let mapped = null;
    if (/单项选择|单选/.test(m[2])) mapped = 'single';
    else if (/多项选择|多选/.test(m[2])) mapped = 'multi';
    else if (/判断/.test(m[2])) mapped = 'judge';
    else if (/简答|名词解释|填空|论述|辨析/.test(m[2])) mapped = 'short';
    else if (/材料分析|案例分析/.test(m[2])) mapped = 'case';
    if (!mapped) return null;
    return { num: parseInt(m[1], 10), type: mapped, rest: t.slice(m[0].length) };
  }

  function sectionOrdinal(title) {
    let t = cleanSpace(title).replace(/\s+/g, '');
    let m = t.match(/^第([一二三四五六七八九十百零〇\d]+)(?:专题|章|单元|部分|篇|节|编|模块)/);
    if (m) return parseChineseNumber(m[1]);
    m = t.match(/^(?:专题|单元|模块|章|部分)([一二三四五六七八九十百零〇\d]+)/);
    if (m) return parseChineseNumber(m[1]);
    if (/^(?:绪论|导论|引言|前言)/.test(t)) return 1;
    return 0;
  }

  function isSectionHeading(text, style) {
    const t = cleanSpace(text);
    if (!t || isTypeHeading(t)) return false;
    if (/^(?:第\s*[一二三四五六七八九十百零〇\d]+\s*(?:专题|章|单元|部分|篇|节|编|模块))/.test(t)) return true;
    if (/^(?:专题|单元|模块|部分|章)\s*[一二三四五六七八九十百零〇\d]+/.test(t)) return true;
    if (/^(?:绪论|导论|引言|前言)\s*$/.test(t)) return true;
    if (style && /heading\s*[1-3]?|标题\s*[1-3]?/i.test(style) && t.length <= 90 && !/^\d{1,4}\s*[.．、)）]/.test(t)) return true;
    return false;
  }

  function isBareSectionHeading(text) {
    const t = cleanSpace(text).replace(/\s+/g, '');
    return /^第[一二三四五六七八九十百零〇\d]+(?:专题|章|单元|部分|篇|节|编|模块)$/.test(t) ||
      /^(?:专题|单元|模块|部分|章)[一二三四五六七八九十百零〇\d]+$/.test(t) ||
      /^(?:绪论|导论|引言|前言)$/.test(t);
  }

  function questionStart(text) {
    const t = cleanSpace(text);
    let m = t.match(/^(\d{1,4})\s*[.．、)）]\s*(.*)$/);
    if (!m) m = t.match(/^(\d{1,4})\s+(?=[“”"『「《（(])(.*)$/);
    if (!m) return null;
    return { num: parseInt(m[1], 10), rest: m[2].trim() };
  }

  function isOptionStartChar(ch) {
    return /[A-HＡ-Ｈ]/.test(ch || '');
  }

  function labelMatches(text, includeLoose) {
    const marks = [];
    const strict = /([A-HＡ-Ｈ])\s*[.．、:：)）]+\s*/g;
    let m;
    while ((m = strict.exec(text))) {
      const prev = m.index > 0 ? text[m.index - 1] : '';
      if (prev && /[A-Za-z0-9]/.test(prev)) continue;
      marks.push({ key: normalizeKey(m[1]), start: m.index, contentStart: strict.lastIndex });
    }
    if (includeLoose) {
      const loose = /(^|[\s])([A-HＡ-Ｈ])(?=[\u4e00-\u9fff])/g;
      const seen = new Set(marks.map(x => x.start));
      while ((m = loose.exec(text))) {
        const start = m.index + m[1].length;
        if (seen.has(start)) continue;
        seen.add(start);
        marks.push({ key: normalizeKey(m[2]), start, contentStart: start + 1 });
      }
    }
    marks.sort((a, b) => a.start - b.start);
    return marks;
  }

  function validLabelRun(marks, requireTwo, requireA) {
    if (!marks.length) return [];
    if (requireA && marks[0].key !== 'A') return [];
    const out = [];
    for (let i = 0; i < marks.length; i++) {
      const key = marks[i].key;
      const prev = out.length ? out[out.length - 1].key : '';
      if (key === prev) continue;
      if (prev && OPTION_KEYS.indexOf(key) < OPTION_KEYS.indexOf(prev)) break;
      out.push(marks[i]);
    }
    if (requireTwo && out.length < 2) return [];
    return out;
  }

  function optionSegmentsFromHeading(text) {
    const strictMarks = validLabelRun(labelMatches(text, false), false, false);
    const looseMarks = validLabelRun(labelMatches(text, true), false, false);
    const marks = looseMarks.length > strictMarks.length ? looseMarks : strictMarks;
    if (!marks.length) return null;
    return marks.map((m, i) => ({
      k: m.key,
      t: cleanSpace(text.slice(m.contentStart, i + 1 < marks.length ? marks[i + 1].start : text.length))
    }));
  }

  function parseOptionLine(text) {
    const t = cleanSpace(text);
    if (!t) return null;
    if (!isOptionStartChar(t[0])) return null;
    const segs = optionSegmentsFromHeading(t);
    if (!segs || !segs.length) return null;
    if (!OPTION_KEYS.includes(segs[0].k)) return null;
    return segs;
  }

  function splitStemAndInlineOptions(text) {
    const t = cleanSpace(text);
    let marks = validLabelRun(labelMatches(t, false), true, true);
    if (marks.length < 2) {
      const loose = validLabelRun(labelMatches(t, true), true, true);
      if (loose.length >= 2) marks = loose;
    }
    if (marks.length < 2) return null;
    const prefix = t.slice(0, marks[0].start).trim();
    const segs = marks.map((m, i) => ({
      k: m.key,
      t: cleanSpace(t.slice(m.contentStart, i + 1 < marks.length ? marks[i + 1].start : t.length))
    }));
    return { prefix: prefix, segments: segs };
  }

  function addOptions(q, segs) {
    for (const seg of segs) {
      if (!seg || !seg.k) continue;
      const existing = q.opts.find(o => o.k === seg.k);
      if (existing) existing.t = combineText(existing.t, seg.t);
      else q.opts.push({ k: seg.k, t: seg.t });
    }
  }

  function answerHeadingInfo(text) {
    const t = cleanSpace(text);
    let m = t.match(/^(?:参考答案|标准答案|习题答案|试题答案|题库答案|答案)(?:与解析|及解析|和解析)?\s*[:：]?\s*(.*)$/);
    if (!m) return null;
    const rest = cleanSpace(m[1]);
    if (!rest) return { rest: '' };
    if (/^(?:[（(]?\s*[一二三四五六七八九十\d]+\s*[）)]?\s*[、.．]?\s*)?(?:单项选择题?|单选题?|多项选择题?|多选题?|判断题?|简答题?|材料分析题?|案例分析题?)/.test(rest)) return { rest: rest };
    if (/^\d{1,4}\s*(?:[-—–~至]\s*\d{1,4})?\s*[.．、:：]?\s*(?:[A-Ha-h√×对错]|正确|错误)/.test(rest)) return { rest: rest };
    return null;
  }

  function inlineAnswerLine(text) {
    const t = cleanSpace(text);
    const m = t.match(/^(?:【\s*(?:参考|正确)?答案\s*】|(?:参考|正确)?答案\s*[:：]|Answer\s*[:：])\s*(.*)$/i);
    if (!m) return null;
    return { rest: m[1].trim() };
  }

  function isExplanationLine(text) {
    return /^(?:【?\s*[解析分析详解]\s*】?\s*[:：]?|答\s*[:：])/.test(cleanSpace(text));
  }

  function normalizeJudgeRaw(raw) {
    let t = String(raw || '').trim();
    t = t.replace(/正确答案|参考答案|答案/g, '');
    t = t.replace(/正确|对/g, '√').replace(/错误|错/g, '×');
    let out = '';
    for (const ch of t) {
      if (ch === '√' || ch === '×') out += ch === '√' ? 'T' : 'F';
      else if (ch === 'T' || ch === 't' || ch === 'Y' || ch === 'y' || ch === '1') out += 'T';
      else if (ch === 'F' || ch === 'f' || ch === 'N' || ch === 'n' || ch === '0') out += 'F';
    }
    return out;
  }

  function normalizeObjectiveAnswer(raw, type) {
    if (type === 'judge') {
      const seq = normalizeJudgeRaw(raw);
      return seq.slice(0, 1);
    }
    let letters = String(raw || '').toUpperCase().replace(/[^A-HＡ-Ｈ]/g, '');
    letters = letters.split('').map(normalizeKey).join('');
    if (type === 'single') return letters.slice(0, 1);
    return [...new Set(letters.split(''))].sort().join('');
  }

  function extractJudgeSequence(token) {
    const words = String(token || '').match(/正确|错误|对|错|[√×]|T|F/gi);
    if (words && words.length > 1) return words.map(normalizeJudgeRaw).join('');
    return normalizeJudgeRaw(token);
  }

  function extractAnswerPairsFromLine(line, type) {
    const pairs = [];
    const text = cleanSpace(line);
    if (!text) return pairs;
    const rangeRe = type === 'judge'
      ? /(\d{1,4})\s*[-—–−~～至]\s*(\d{1,4})\s*(?:[.．、:：]\s*)?((?:正确|错误|对|错|[√×]|T|F|\s)+)/g
      : /(\d{1,4})\s*[-—–−~～至]\s*(\d{1,4})\s*(?:[.．、:：]\s*)?((?:[A-Ha-h]|正确|错误|对|错|[√×]|T|F)+)/g;
    let m;
    const mask = text.split('');
    while ((m = rangeRe.exec(text))) {
      for (let k = m.index; k < rangeRe.lastIndex; k++) mask[k] = ' ';
      const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
      if (!(a > 0) || !(b >= a) || b - a > 500) continue;
      let token = m[3];
      let seq;
      if (type === 'judge') seq = extractJudgeSequence(token);
      else seq = token.toUpperCase().split('').filter(ch => /[A-H]/.test(ch)).join('');
      const expected = b - a + 1;
      if (type === 'judge') {
        const seqLen = seq.length;
        // 判断题压缩键允许每个字符对应一题
        if (seqLen === expected) {
          for (let i = 0; i < expected; i++) pairs.push({ num: a + i, ans: seq[i] });
        } else if (seqLen === expected * 2 && /^[TF]+$/.test(seq)) {
          for (let i = 0; i < expected; i++) pairs.push({ num: a + i, ans: seq[i] });
        }
      } else if (type === 'single') {
        // 源文档常见范围标错（如“6—8”后却跟 5 个字母），以实际给出的字母数为准。
        for (let i = 0; i < seq.length; i++) pairs.push({ num: a + i, ans: seq[i] });
      } else {
        if (seq.length === expected) {
          for (let i = 0; i < expected; i++) pairs.push({ num: a + i, ans: seq[i] });
        } else if (seq.length === 1 && expected === 1) {
          pairs.push({ num: a, ans: seq });
        }
      }
    }
    const remaining = mask.join('');
    const singleRe = /(\d{1,4})\s*(?:[.．、:：)）]\s*|\s+)((?:[A-Ha-h]+|[√×]|正确|错误|对|错|T|F))(?![A-Za-z])/g;
    while ((m = singleRe.exec(remaining))) {
      const num = parseInt(m[1], 10);
      const raw = m[2];
      let ans;
      if (type === 'judge') ans = normalizeJudgeRaw(raw).slice(0, 1);
      else {
        let letters = raw.toUpperCase().replace(/[^A-H]/g, '');
        if (!letters) continue;
        ans = type === 'multi' ? [...new Set(letters.split(''))].sort().join('') : letters.slice(0, 1);
      }
      pairs.push({ num: num, ans: ans });
    }
    return pairs;
  }

  function splitMainNumber(text) {
    const m = cleanSpace(text).match(/^(\d{1,4})\s*[.．、)）]\s*(.*)$/);
    if (!m) return null;
    return { num: parseInt(m[1], 10), rest: m[2].trim() };
  }

  function stripQuestionDecor(s) {
    return String(s || '')
      .replace(/^[（(【\[]\s*(?:单项选择|单选|多项选择|多选|判断|简答|材料分析|案例分析)题?\s*[）)】\]]\s*/, '')
      .replace(/^\d{1,4}\s*[.．、)）]\s*/, '')
      .replace(/[（(]\s*[）)]/g, '')
      .replace(/[（(]\s*[A-D]\s*[）)]/g, '');
  }

  function stemKey(s) {
    return normForMatch(stripQuestionDecor(s))
      .replace(/[，。；;：:、！!？?“”"'‘’《》【】（）()\[\]<>·…—\-_/\\]/g, '');
  }

  function stemSimilar(candidate, stem) {
    const a = stemKey(candidate), b = stemKey(stem);
    if (!a || !b) return 0;
    if (a === b) return 100;
    if (a.startsWith(b) || b.startsWith(a)) {
      const minLen = Math.min(a.length, b.length);
      return minLen >= 4 ? 80 : 0;
    }
    const limit = Math.min(a.length, b.length, 32);
    let prefix = 0;
    while (prefix < limit && a[prefix] === b[prefix]) prefix++;
    if (prefix >= Math.min(12, limit)) return 40 + prefix;
    return 0;
  }

  // ---------------------------------------------------------------------------
  // 表格题库（有表头时直接抽取）
  // ---------------------------------------------------------------------------

  function normalizeHeaderCell(s) {
    return cleanSpace(s).replace(/\s+/g, '').replace(/[：:]$/, '');
  }

  function detectTableHeader(row) {
    const headers = row.map(normalizeHeaderCell);
    const layout = { answer: -1, question: -1, type: -1, num: -1, section: -1, analysis: -1, optionBlob: -1, options: {} };
    headers.forEach((h, i) => {
      if (!h) return;
      if (/^(?:参考|正确|标准)?答案(?:及解析|与解析)?$/.test(h) || /^(?:参考|正确|标准)答案/.test(h)) { if (layout.answer < 0) layout.answer = i; return; }
      if (/^(?:解析|详解|试题分析|答案解析)$/.test(h)) { layout.analysis = i; return; }
      if (/^(?:题型|题目类型|类型)$/.test(h)) { layout.type = i; return; }
      if (/^(?:题号|序号|编号|No\.?|NO\.?|#)$/i.test(h)) { layout.num = i; return; }
      if (/^(?:章节|专题|模块|所属章节|所属专题)$/.test(h)) { layout.section = i; return; }
      if (/^(?:题目|题干|问题|试题|题目内容|题干内容)$/.test(h)) { layout.question = i; return; }
      if (/^(?:选项|备选项|选项内容)$/.test(h)) { layout.optionBlob = i; return; }
      const m = h.match(/^(?:选项)?([A-H])$/) || h.match(/^([A-H])选项$/) || h.match(/^选项([A-H])$/) || h.match(/^([A-H])栏$/);
      if (m) { layout.options[m[1]] = i; return; }
      if (h === '内容') { layout.question = i; return; }
    });
    if (layout.answer < 0) return null;
    const optionCount = Object.keys(layout.options).length;
    if (layout.optionBlob < 0 && optionCount < 2 && layout.question < 0) return null;
    if (layout.question < 0) {
      for (let i = 0; i < headers.length; i++) {
        if (i === layout.answer || i === layout.num || i === layout.type || i === layout.section || i === layout.analysis || i === layout.optionBlob) continue;
        if (Object.values(layout.options).includes(i)) continue;
        layout.question = i; break;
      }
    }
    if (layout.question < 0) return null;
    return layout;
  }

  function parseOptionsFromCells(row, layout, stemText) {
    let opts = [];
    const sorted = Object.entries(layout.options).sort((a, b) => a[0].localeCompare(b[0]));
    for (const [key, col] of sorted) {
      const raw = cleanMultiline(row[col] || '');
      if (!raw) continue;
      const segs = parseOptionLine(raw);
      if (segs && segs.length > 1) opts = opts.concat(segs);
      else if (segs && segs.length === 1) opts.push({ k: key, t: segs[0].t || raw.replace(/^[A-H]\s*[.．、:：)）]?\s*/, '') });
      else opts.push({ k: key, t: raw.replace(/^[A-H]\s*[.．、:：)）]?\s*/, '') });
    }
    if (layout.optionBlob >= 0) {
      const raw = cleanMultiline(row[layout.optionBlob] || '');
      if (raw) {
        const lines = raw.split('\n');
        for (const line of lines) {
          const segs = parseOptionLine(line);
          if (segs) opts = opts.concat(segs);
        }
      }
    }
    if (!opts.length && stemText) {
      const split = splitStemAndInlineOptions(stemText);
      if (split) {
        opts = split.segments;
        return { opts: opts, stem: split.prefix };
      }
    }
    // 合并同 key
    const merged = [];
    for (const o of opts) {
      const existing = merged.find(x => x.k === o.k);
      if (existing) existing.t = combineText(existing.t, o.t);
      else merged.push({ k: o.k, t: o.t });
    }
    merged.sort((a, b) => a.k.localeCompare(b.k));
    return { opts: merged, stem: stemText };
  }

  function parseStructuredTable(rows) {
    if (!rows || rows.length < 2) return null;
    let headerIndex = -1, layout = null;
    for (let i = 0; i < Math.min(rows.length, 4); i++) {
      const l = detectTableHeader(rows[i]);
      if (l) { layout = l; headerIndex = i; break; }
    }
    if (!layout) return null;
    const items = [];
    let currentSection = '';
    let seq = 0;
    const warnings = [];
    for (let r = headerIndex + 1; r < rows.length; r++) {
      const row = rows[r];
      if (!row || !row.some(c => cleanSpace(c))) continue;
      const nonEmpty = row.map(cleanSpace).filter(Boolean);
      if (nonEmpty.length === 0) continue;
      // 重复表头
      if (detectTableHeader(row)) continue;
      if (nonEmpty.length === 1 && layout.section >= 0 && row[layout.section] && cleanSpace(row[layout.section]) === onlyCell(row)) {
        currentSection = cleanSpace(row[layout.section]); continue;
      }
      if (nonEmpty.length === 1 && layout.question >= 0 && row[layout.question] === onlyCell(row)) {
        const maybe = cleanSpace(row[layout.question]);
        if (maybe.length <= 60 && /^第|^专题|^模块|^单元/.test(maybe)) { currentSection = maybe; continue; }
      }
      const sectionCell = layout.section >= 0 ? cleanSpace(row[layout.section] || '') : '';
      if (sectionCell) currentSection = sectionCell;

      let stem = cleanMultiline(layout.question >= 0 ? row[layout.question] || '' : '').replace(/\n/g, ' ');
      if (!stem) continue;
      const parsed = parseOptionsFromCells(row, layout, stem);
      let opts = parsed.opts;
      stem = parsed.stem;

      const typeCell = layout.type >= 0 ? cleanSpace(row[layout.type] || '') : '';
      const rawAns = layout.answer >= 0 ? cleanMultiline(row[layout.answer] || '') : '';
      const analysis = layout.analysis >= 0 ? cleanMultiline(row[layout.analysis] || '') : '';
      let type = typeFromCell(typeCell);
      if (!type) {
        if (opts.length >= 2) type = normalizeObjectiveAnswer(rawAns, 'single').length > 1 ? 'multi' : 'single';
        else if (typeCell && /单选/.test(typeCell)) type = 'single';
        else if (typeCell && /多选/.test(typeCell)) type = 'multi';
        else if (typeCell && /判断/.test(typeCell)) type = 'judge';
        else if (typeCell && /材料|案例/.test(typeCell)) type = 'case';
        else if (typeCell && /简答|名词解释|填空|论述/.test(typeCell)) type = 'short';
        else if (!opts.length && /^(√|×|对|错|正确|错误|T|F)$/i.test(rawAns.trim())) type = 'judge';
        else type = opts.length >= 2 ? 'single' : 'short';
      }
      let ans = '', ref = '', extra = [];
      if (type === 'single' || type === 'multi' || type === 'judge') {
        ans = normalizeObjectiveAnswer(rawAns, type);
        if (opts.length < 2 && type !== 'judge') warnings.push('表格第 ' + (r + 1) + ' 行缺少选项');
        if (!ans) warnings.push('表格第 ' + (r + 1) + ' 行缺少答案');
      } else {
        ref = rawAns;
        if (analysis) ref = combineText(ref, analysis ? '解析：' + analysis : '');
        if (!ref) warnings.push('表格第 ' + (r + 1) + ' 行缺少参考答案');
        if (type === 'case' && rawAns) {
          const parts = rawAns.split('\n');
          extra = parts.slice(1);
          ref = parts.join('\n');
        }
      }
      let num = 0;
      if (layout.num >= 0) {
        const nm = cleanSpace(row[layout.num] || '').match(/\d+/);
        if (nm) num = parseInt(nm[0], 10);
      }
      if (!num) num = ++seq;
      const item = {
        type: type,
        num: num,
        stem: stem,
        opts: (type === 'single' || type === 'multi') ? opts : [],
        ans: ans,
        ref: ref,
        extra: extra,
        explanation: type === 'single' || type === 'multi' || type === 'judge' ? analysis : '',
        sectionTitle: currentSection || '表格题库',
        rawAnswer: rawAns,
        source: 'table'
      };
      items.push(item);
    }
    return { items: items, warnings: warnings };
  }

  function onlyCell(row) {
    for (const c of row) { const t = cleanSpace(c); if (t) return t; }
    return '';
  }

  // ---------------------------------------------------------------------------
  // 题干行解析
  // ---------------------------------------------------------------------------

  function processBlocks(blocks, info, options) {
    options = options || {};
    const warnings = [];
    const rawLines = [];
    const tableItems = [];
    const tableWarnings = [];

    for (const block of blocks) {
      if (block.kind === 'p') {
        for (const line of block.text.split('\n')) {
          const text = cleanSpace(line);
          if (!text) continue;
          rawLines.push({ text: text, style: block.style || '' });
        }
      } else if (block.kind === 'table') {
        const parsed = parseStructuredTable(block.rows);
        if (parsed && parsed.items.length) {
          tableItems.push(...parsed.items.map(it => Object.assign({}, it, { rawOrder: rawLines.length + tableItems.length })));
          tableWarnings.push(...parsed.warnings);
        } else if (parsed) {
          // 识别了表头但没有数据行
          if (parsed.warnings && parsed.warnings.length) tableWarnings.push(...parsed.warnings);
        } else {
          // 未识别表头，按每一行文本展开，交给通用解析器
          for (const row of block.rows) {
            for (const cell of row) {
              for (const line of String(cell || '').split('\n')) {
                const text = cleanSpace(line);
                if (text) rawLines.push({ text: text, style: '' });
              }
            }
          }
        }
      }
    }

    const bank = parseLines(rawLines, info, options);
    // 合并表格题目
    if (tableItems.length) {
      const secMap = new Map();
      bank.sections.forEach((s, i) => secMap.set(normForMatch(s.title), i));
      for (const item of tableItems) {
        const title = item.sectionTitle || '表格题库';
        const key = normForMatch(title);
        let idx = secMap.get(key);
        if (idx == null) {
          idx = bank.sections.length;
          bank.sections.push({ title: title });
          secMap.set(key, idx);
        }
        item.sec = idx;
        item.secTitle = bank.sections[idx].title;
        bank.items.push(item);
      }
      // 表格题目重新排序（先按正文题，再按表格题，表格内部按原顺序）
      // 由于正文题和表格题可能交错，若没有原文定位，正文在前更稳定。
      bank.items.forEach((it, i) => { it.id = i + 1; it.order = i; });
    }
    const allWarnings = warnings.concat(bank.warnings || [], tableWarnings);
    bank.warnings = dedupeWarnings(allWarnings);
    bank.title = info.title || bank.title || baseName(info.fileName);
    bank.sourceName = info.fileName || '';
    bank.format = info.format || '';
    bank.meta = Object.assign({}, bank.meta, { tables: tableItems.length });
    finalizeBank(bank);
    return bank;
  }

  function parseLines(rawLines, info, options) {
    options = options || {};
    const warnings = [];
    const lines = rawLines.filter(l => l && l.text && !isNoiseLine(l.text)) || [];
    // 标题提示
    let titleHint = '';
    for (let i = 0; i < Math.min(lines.length, 8); i++) {
      const t = lines[i].text;
      if (!t) continue;
      if (isTypeHeading(t) || isSectionHeading(t, lines[i].style) || answerHeadingInfo(t) || inlineAnswerLine(t)) continue;
      if (questionStart(t) || parseOptionLine(t)) continue;
      if (i === 0 || /^《.+》/.test(t) || /题库|试题|练习|复习|辅导|考试|习题/.test(t) && t.length <= 70) {
        titleHint = t; break;
      }
    }

    // 切分题目区和答案区
    let answerStart = -1;
    let answerRest = '';
    let questionCandidateCount = 0;
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].text;
      if (isTypeHeading(t) || questionStart(t)) questionCandidateCount++;
      const ah = answerHeadingInfo(t);
      if (!ah) continue;
      if (i === 0) continue;
      if (questionCandidateCount < 2) continue;
      // 答案标题后面最好有答案结构
      let hasStructure = false;
      for (let j = i + 1; j < Math.min(lines.length, i + 18); j++) {
        const nt = lines[j].text;
        if (isTypeHeading(nt) || isSectionHeading(nt, lines[j].style) || /^\s*\d{1,4}\s*[-—–~至]/.test(nt) || inlineAnswerLine(nt)) { hasStructure = true; break; }
      }
      if (!hasStructure) continue;
      answerStart = i; answerRest = ah.rest; break;
    }

    const questionLines = answerStart >= 0 ? lines.slice(0, answerStart) : lines.slice();
    const answerLines = answerStart >= 0 ? lines.slice(answerStart + 1) : [];
    if (answerRest) answerLines.unshift({ text: answerRest, style: '' });

    // 题目区
    const qResult = parseQuestionLines(questionLines, warnings);
    const sections = qResult.sections;
    sections.forEach((s, i) => { s.index = i; });
    qResult.items.forEach(it => {
      if (!it.section) {
        let fallback = sections.find(s => s.title === '全部题目');
        if (!fallback) { fallback = { title: '全部题目' }; sections.push(fallback); }
        it.section = fallback;
      }
      it.sec = it.section.index;
      it.secTitle = it.section.title;
    });

    // 答案区
    if (answerStart >= 0) {
      parseAnswerLines(answerLines, sections, qResult.items, warnings);
    }

    let title = titleHint || baseName(info.fileName);
    return {
      title: title,
      sections: sections.map(s => ({ title: s.title })),
      items: qResult.items.map(stripInternal),
      warnings: warnings,
      meta: { hasAnswerRegion: answerStart >= 0, questionLineCount: questionLines.length, answerLineCount: answerLines.length }
    };
  }

  function isNoiseLine(text) {
    const t = cleanSpace(text);
    if (!t) return true;
    if (/^(?:第?\s*\d+\s*页(?:\s*[共/]?\s*\d+\s*页)?|Page\s*\d+(?:\s*of\s*\d+)?|[-—–]\s*\d+\s*[-—–])$/i.test(t)) return true;
    return false;
  }

  function inferTypeAt(lines, i) {
    // 从当前行往后看，若出现 A./B. 选项则视为单选，否则暂按简答
    for (let j = i; j < Math.min(lines.length, i + 14); j++) {
      const t = lines[j].text;
      if (j > i && (isTypeHeading(t) || isSectionHeading(t, lines[j].style))) break;
      if (j > i && questionStart(t)) break;
      const segs = optionSegmentsFromHeading(t);
      if (segs && segs.length >= 2 && segs[0].k === 'A') return 'single';
      if (/(?:^|\s)A[.．、)）]/.test(t) && /(?:^|\s)B[.．、)）]/.test(t)) return 'single';
    }
    return 'short';
  }

  function parseQuestionLines(lines, warnings) {
    const sections = [];
    const items = [];
    let currentSection = null;
    let currentType = null;
    let current = null;
    let inlineMode = null;
    let lastNum = 0;
    const secByNorm = new Map();

    function ensureSection(title) {
      const t = cleanSpace(title) || '全部题目';
      const key = normForMatch(t);
      if (secByNorm.has(key)) return secByNorm.get(key);
      const s = { title: t };
      sections.push(s); secByNorm.set(key, s);
      return s;
    }

    function flush() {
      if (current) finalizeQuestion(current);
      current = null; inlineMode = null;
    }

    function newQuestion(num, text) {
      current = {
        type: currentType, num: num, stem: '', opts: [], extra: [], ans: '', ref: '',
        inlineRefParts: [], inlineExplParts: [], inlineAns: null, inlineMode: null,
        section: currentSection || ensureSection('全部题目'), order: items.length
      };
      inlineMode = null;
      items.push(current);
      const rest = String(text || '').trim();
      if (rest) {
        const split = (currentType === 'single' || currentType === 'multi') ? splitStemAndInlineOptions(rest) : null;
        if (split && split.prefix) {
          current.stem = split.prefix;
          addOptions(current, split.segments);
        } else if (split) {
          addOptions(current, split.segments);
        } else {
          current.stem = rest;
        }
      }
    }

    function finalizeQuestion(q) {
      q.stem = cleanMultiline(q.stem).replace(/\n+/g, ' ').trim();
      q.opts.sort((a, b) => a.k.localeCompare(b.k));
      q.opts.forEach(o => { o.t = cleanMultiline(o.t).replace(/\n+/g, ' ').replace(/^[A-H]\s*[.．、:：)）]\s*/, '').trim(); });
      if (q.type === 'judge') q.opts = [];
      if (q.type === 'short' || q.type === 'case') {
        if (q.inlineRefParts.length) q.ref = combineText(q.ref, q.inlineRefParts.join('\n'));
        q.ref = cleanMultiline(q.ref);
      }
      if (q.type === 'single' || q.type === 'multi' || q.type === 'judge') {
        if (q.inlineAns) {
          const a = normalizeObjectiveAnswer(q.inlineAns, q.type);
          if (a) q.ans = a;
        }
        if (q.inlineExplParts.length) q.explanation = cleanMultiline(q.explanation ? q.explanation + '\n' + q.inlineExplParts.join('\n') : q.inlineExplParts.join('\n'));
      }
      if (q.type === 'case') {
        q.extra = (q.extra || []).map(x => cleanMultiline(x)).filter(Boolean);
      }
      delete q.inlineRefParts; delete q.inlineExplParts; delete q.inlineAns; delete q.inlineMode;
    }

    function hasBlankMarker(text) {
      return /[（(]\s*[）)]/.test(String(text || ''));
    }

    function looksLikeShortQuestion(text) {
      const t = cleanSpace(text);
      return /^(?:简述|简析|试述|试论|论述|说明|分析|比较|谈谈|如何|为什么|什么是|怎样|结合|请|举例|阐述|如何理解|试|简答)/.test(t) &&
        /[。？?!！]$/.test(t);
    }

    function looksLikeNewStem(text) {
      const t = cleanSpace(text);
      if (!t || !current) return false;
      if (currentType === 'single' || currentType === 'multi') {
        return current.opts.length >= 2 && !parseOptionLine(t) && (hasBlankMarker(t) || /[?？]$/.test(t));
      }
      if (currentType === 'judge') {
        const a = hasBlankMarker(current.stem) || /[?？]$/.test(current.stem);
        const b = hasBlankMarker(t) || /[?？]$/.test(t);
        return a && b;
      }
      if (currentType === 'short') {
        return !inlineMode && current.inlineRefParts.length === 0 &&
          /[。？?!！]$/.test(current.stem) && looksLikeShortQuestion(t);
      }
      return false;
    }

    // 源文档转出时常丢失选项的 A/B/C/D 标号：连续多条短行紧跟带括号的题干时自动补齐。
    function inferUnlabeledOptionRun(start) {
      if (!current || !current.stem || current.opts.length) return null;
      if (!hasBlankMarker(current.stem)) return null;
      const run = [];
      for (let j = start; j < lines.length && run.length < 4; j++) {
        const t = cleanSpace(lines[j].text);
        const st = lines[j].style || '';
        if (!t || isTypeHeading(t) || isSectionHeading(t, st) || questionStart(t) ||
            parseOptionLine(t) || answerHeadingInfo(t) || isExplanationLine(t)) break;
        if (t.length > 70) break;
        if (t.length > 12 && (hasBlankMarker(t) || /[?？]$/.test(t))) break;
        run.push(j);
      }
      return run.length >= 2 ? run : null;
    }

    function addMissingOptionLabel(q, text) {
      if (!q || !q.stem || !hasBlankMarker(q.stem)) return false;
      if (q.opts.length < 1 || q.opts.length >= OPTION_KEYS.length) return false;
      const expected = OPTION_KEYS[q.opts.length];
      if (q.opts.every((o, idx) => o.k === OPTION_KEYS[idx]) && cleanSpace(text).length <= 70) {
        addOptions(q, [{ k: expected, t: cleanSpace(text) }]);
        return true;
      }
      return false;
    }

    for (let i = 0; i < lines.length; i++) {
      let text = lines[i].text;
      const style = lines[i].style || '';
      if (!text) continue;

      // 题型标题
      const th = detectTypeHeading(text);
      if (th) {
        flush();
        currentType = th.type;
        lastNum = 0;
        continue;
      }

      // 章节标题
      if (isSectionHeading(text, style)) {
        flush();
        let title = text;
        if (isBareSectionHeading(text) && i + 1 < lines.length) {
          const next = lines[i + 1].text;
          if (next && next.length <= 80 && !isTypeHeading(next) && !isSectionHeading(next, lines[i + 1].style || '') && !questionStart(next) && !parseOptionLine(next) && !answerHeadingInfo(next)) {
            title = title + ' ' + next;
            i++;
          }
        }
        currentSection = ensureSection(title);
        current = null; inlineMode = null; lastNum = 0;
        continue;
      }

      // 第一题之前的编号，可能缺失题型标题，先看行内题型标签
      if (!currentType) {
        const tag = detectInlineTypeTag(text);
        if (tag) {
          currentType = tag.type;
          flush();
          newQuestion(tag.num, tag.rest);
          continue;
        }
      }

      // 新题目
      if (currentType && currentType !== 'case') {
        // 已经进入内联答案/解析时，先识别新的一题
        const qm = questionStart(text);
        if (qm) {
          // 简答题/材料题的题干内部有时也会以（1）编号，但不会命中这里
          flush();
          lastNum = qm.num;
          newQuestion(qm.num, qm.rest);
          continue;
        }
        // 源文档丢失题号的下一题：选项已齐全且本行是独立题干，或判断题/简答题出现新问句
        if (current && looksLikeNewStem(text)) {
          flush();
          lastNum += 1;
          newQuestion(lastNum, text);
          continue;
        }
      }

      if (!currentType) {
        if (questionStart(text)) {
          currentType = inferTypeAt(lines, i);
          const qm = questionStart(text);
          flush();
          newQuestion(qm.num, qm.rest);
          continue;
        }
        // 题型标题前的说明文字、标题，忽略
        continue;
      }

      if (currentType === 'case') {
        if (!current) {
          current = {
            type: 'case', num: 1, stem: text, opts: [], extra: [], ans: '', ref: '',
            inlineRefParts: [], inlineExplParts: [], inlineAns: null, inlineMode: null,
            section: currentSection || ensureSection('全部题目'), order: items.length
          };
          items.push(current);
        } else {
          current.extra.push(text);
        }
        continue;
      }

      if (!current) {
        if (currentType === 'short' && text) {
          // 没有编号的简答题：遇到问句时自动起题
          if (/[?？]$/.test(text) || /简述|论述|说明|分析|比较|谈谈|如何|为什么|什么是|试述/.test(text)) {
            newQuestion(lastNum + 1, text);
            lastNum++;
          }
        }
        continue;
      }

      // 内联答案行
      const inline = inlineAnswerLine(text);
      if (inline) {
        const rest = inline.rest;
        if (currentType === 'single' || currentType === 'multi' || currentType === 'judge') {
          // 可能一行里同时有答案和解析
          let ansText = rest, explText = '';
          const em = rest.match(/(?:【?\s*(?:解析|详解|分析)\s*】?\s*[:：]?)([\s\S]*)$/);
          if (em) {
            const idx = rest.indexOf(em[0]);
            ansText = rest.slice(0, idx).trim();
            explText = em[1].trim();
          }
          current.inlineAns = ansText;
          if (explText) current.inlineExplParts.push(explText);
          inlineMode = 'explain';
        } else {
          current.inlineRefParts.push(rest);
          inlineMode = 'ref';
        }
        continue;
      }

      if (inlineMode) {
        if (inlineMode === 'explain') {
          const em = cleanSpace(text).match(/^(?:【?\s*(?:解析|详解|分析)\s*】?\s*[:：]?)\s*(.*)$/);
          if (em) current.inlineExplParts.push(em[1]);
          else current.inlineExplParts.push(text);
        } else if (inlineMode === 'ref') {
          current.inlineRefParts.push(text);
        }
        continue;
      }

      // 选项行
      if (currentType === 'single' || currentType === 'multi') {
        const segs = parseOptionLine(text);
        if (segs) {
          addOptions(current, segs);
          continue;
        }
        if (!current.opts.length) {
          const run = inferUnlabeledOptionRun(i);
          if (run) {
            run.forEach((j, n) => addOptions(current, [{ k: OPTION_KEYS[n], t: cleanSpace(lines[j].text) }]));
            i = run[run.length - 1];
            continue;
          }
        }
        if (addMissingOptionLabel(current, text)) continue;
      }

      // 续行：选项已开始则附加到最后一个选项，否则附加到题干
      if ((currentType === 'single' || currentType === 'multi') && current.opts.length > 0) {
        const last = current.opts[current.opts.length - 1];
        last.t = combineText(last.t, text);
      } else {
        current.stem = combineText(current.stem, text);
      }
    }
    flush();
    return { sections: sections, items: items.filter(q => q.stem || q.extra.length) };
  }

  // ---------------------------------------------------------------------------
  // 答案区解析
  // ---------------------------------------------------------------------------

  function resolveAnswerSection(title, sections) {
    const norm = normForMatch(title);
    if (!norm) return null;
    let found = sections.find(s => normForMatch(s.title) === norm);
    if (found) return found;
    found = sections.find(s => {
      const n = normForMatch(s.title);
      return n.startsWith(norm) || norm.startsWith(n);
    });
    if (found) return found;
    const ord = sectionOrdinal(title);
    if (ord) {
      const byOrd = sections.find(s => sectionOrdinal(s.title) === ord);
      if (byOrd) return byOrd;
    }
    return null;
  }

  function parseAnswerLines(lines, sections, questionItems, warnings) {
    const groups = new Map();
    for (const q of questionItems) {
      if (q.section && q.sec != null) {
        const key = q.sec + '|' + q.type;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(q);
      }
    }

    let currentSection = sections[0] || null;
    let currentType = null;
    let buffer = [];
    let bufferKey = '';
    let usedFallback = new Set();

    function groupItems(sec, type) {
      return (sec && type && groups.get(sec.index + '|' + type)) || [];
    }

    function flush() {
      if (!currentType) { buffer = []; return; }
      const items = groupItems(currentSection, currentType);
      if (!items.length) { buffer = []; return; }
      if (currentType === 'single' || currentType === 'multi' || currentType === 'judge') {
        const map = new Map();
        for (const line of buffer) {
          if (isTypeHeading(line) || isSectionHeading(line, '') || answerHeadingInfo(line)) continue;
          const pairs = extractAnswerPairsFromLine(line, currentType);
          for (const pair of pairs) {
            if (pair.num > 0 && !map.has(pair.num)) map.set(pair.num, pair.ans);
          }
        }
        assignObjectiveAnswers(items, map, currentType, warnings);
      } else if (currentType === 'short') {
        assignShortAnswers(buffer, items, warnings);
      } else if (currentType === 'case') {
        assignCaseAnswers(buffer, items, warnings);
      }
      buffer = [];
    }

    for (const lineObj of lines) {
      const text = cleanSpace(lineObj.text);
      if (!text) continue;
      const th = detectTypeHeading(text);
      if (th) {
        flush();
        currentType = th.type;
        buffer = [];
        continue;
      }
      if (isSectionHeading(text, lineObj.style || '')) {
        flush();
        currentType = null;
        let resolved = resolveAnswerSection(text, sections);
        if (!resolved && sections.length) {
          // 兜底：按出现顺序取一个还没用过的章节
          const next = sections.find(s => !usedFallback.has(s.index));
          if (next) { resolved = next; usedFallback.add(next.index); warnings.push('答案区的小节「' + text + '」未能与题库小节对应，已尝试按顺序匹配'); }
        }
        if (resolved) currentSection = resolved;
        continue;
      }
      // 跳过书眉、文档标题等
      if (/^《.+》$/.test(text) || /^(?:参考答案|答案)\s*$/.test(text)) continue;
      if (isSectionHeading(text, lineObj.style || '')) continue;
      if (!currentType) continue;
      buffer.push(text);
    }
    flush();
  }

  function assignObjectiveAnswers(items, map, type, warnings) {
    const sortedKeys = [...map.keys()].sort((a, b) => a - b);
    let sequential = false;
    if (sortedKeys.length && items.length && map.size !== items.length) {
      // 只有在题号完全对不上时，才用顺序兜底
      const nums = new Set(items.map(it => it.num));
      const hit = sortedKeys.filter(k => nums.has(k)).length;
      if (hit === 0 && sortedKeys.length === items.length) sequential = true;
    }
    items.forEach((q, idx) => {
      let raw = map.has(q.num) ? map.get(q.num) : '';
      if (!raw && sequential) raw = map.get(sortedKeys[idx]) || '';
      if (!raw && map.size === items.length && sortedKeys.length > idx) {
        // 题号可能有偏差，但数量一致
        const candidate = map.get(sortedKeys[idx]);
        if (candidate && !items.some(x => x.ans === normalizeObjectiveAnswer(candidate, type))) raw = candidate;
      }
      if (!raw) {
        if (!q.ans) warnings.push(sectionPrefix(q) + '（' + TYPE_LABELS[type] + '）第 ' + q.num + ' 题未找到答案');
        return;
      }
      const ans = normalizeObjectiveAnswer(raw, type);
      if (!ans) {
        warnings.push(sectionPrefix(q) + '（' + TYPE_LABELS[type] + '）第 ' + q.num + ' 题答案格式无法识别：' + raw);
        return;
      }
      if (type === 'single' && ans.length !== 1) {
        warnings.push(sectionPrefix(q) + ' 单选题第 ' + q.num + ' 题答案包含多个选项：' + ans);
      }
      if (type === 'multi' && ans.length < 2) {
        warnings.push(sectionPrefix(q) + ' 多选题第 ' + q.num + ' 题答案只有一项：' + ans);
      }
      if (!q.ans) q.ans = ans;
    });
  }

  function sectionPrefix(q) {
    return q.section ? '《' + q.section.title + '》' : '';
  }

  function assignCaseAnswers(lines, items, warnings) {
    const text = cleanMultiline(lines.join('\n'));
    if (!items.length) return;
    if (!text) {
      warnings.push(sectionPrefix(items[0]) + ' 材料分析题未找到参考答案');
      return;
    }
    if (items.length === 1) {
      if (!items[0].ref) items[0].ref = text;
      return;
    }
    // 多个材料题时，优先按“案例一/案例二”或小问边界拆分；无法拆分则全部挂到第一题
    const textLines = lines.map(cleanSpace).filter(Boolean);
    const boundaries = [];
    textLines.forEach((l, i) => { if (/^(?:案例|材料)\s*[一二三四五六七八九十\d]+\s*[:：、.]/.test(l)) boundaries.push(i); });
    if (boundaries.length >= 2 && boundaries.length <= items.length + 2) {
      for (let b = 0; b < boundaries.length; b++) {
        const start = boundaries[b];
        const end = b + 1 < boundaries.length ? boundaries[b + 1] : textLines.length;
        const idx = Math.min(b, items.length - 1);
        items[idx].ref = combineText(items[idx].ref, textLines.slice(start, end).join('\n'));
      }
      return;
    }
    items[0].ref = text;
    warnings.push(sectionPrefix(items[0]) + ' 同节有多个材料分析题但答案区未分块，参考答案已合并到第 1 题');
  }

  function assignShortAnswers(lines, items, warnings) {
    if (!items.length) return;
    const lineTexts = lines.map(cleanSpace).filter(Boolean);
    const candidates = [];
    for (let i = 0; i < lineTexts.length; i++) {
      const m = lineTexts[i].match(/^(\d{1,4})\s*[.．、)）]\s*(.*)$/);
      if (m) candidates.push({ i: i, num: parseInt(m[1], 10), rest: m[2] });
    }

    function findMatch(c, remaining) {
      let best = null, bestScore = 0;
      for (const q of remaining) {
        let score = 0;
        if (q.num === c.num) score += 5;
        const sim = stemSimilar(c.rest, q.stem);
        score += sim;
        if (score > bestScore && (q.num === c.num || sim >= 40)) { best = q; bestScore = score; }
      }
      return best;
    }

    const assigned = new Set();
    const blocks = [];
    let currentBlock = null;
    const anchors = [];
    for (const c of candidates) {
      const remaining = items.filter(q => !assigned.has(q));
      const match = findMatch(c, remaining);
      if (match) {
        if (currentBlock) blocks.push(currentBlock);
        currentBlock = { start: c.i, item: match, num: c.num };
        assigned.add(match);
        anchors.push(c);
      }
    }
    if (currentBlock) blocks.push(currentBlock);
    if (blocks.length) {
      for (let b = 0; b < blocks.length; b++) {
        const start = blocks[b].start;
        const nextStart = b + 1 < blocks.length ? blocks[b + 1].start : lineTexts.length;
        const text = lineTexts.slice(start, nextStart).join('\n');
        if (!blocks[b].item.ref) blocks[b].item.ref = text;
      }
      return;
    }

    // 兜底：答案区没有重复题干，只能按题号和顺序分块
    const fallback = [];
    for (const c of candidates) {
      const q = items.find(it => it.num === c.num && !it.ref);
      if (q) {
        if (fallback.length) fallback[fallback.length - 1].end = c.i;
        fallback.push({ start: c.i, end: lineTexts.length, item: q });
      }
    }
    if (fallback.length) {
      for (let b = 0; b < fallback.length; b++) {
        const start = fallback[b].start;
        const end = b + 1 < fallback.length ? fallback[b + 1].start : lineTexts.length;
        fallback[b].item.ref = lineTexts.slice(start, end).join('\n');
      }
      return;
    }

    if (items.length === 1) {
      if (!items[0].ref) items[0].ref = cleanMultiline(lineTexts.join('\n'));
      return;
    }
    warnings.push(sectionPrefix(items[0]) + ' 简答题未能将参考答案与题目对应，请检查答案区格式');
  }

  function stripInternal(q) {
    const item = {
      id: 0,
      sec: q.sec != null ? q.sec : (q.section ? q.section.index : 0),
      secTitle: q.secTitle || (q.section ? q.section.title : ''),
      type: q.type,
      num: q.num,
      stem: q.stem || '',
      opts: (q.opts || []).map(o => ({ k: o.k, t: o.t })),
      ans: q.ans || '',
      ref: q.ref || '',
      extra: q.extra || [],
      explanation: q.explanation || '',
      rawAnswer: q.rawAnswer || ''
    };
    if (item.type === 'judge') item.opts = [];
    if (item.type === 'short' || item.type === 'case') { item.ans = ''; item.opts = []; }
    return item;
  }

  // ---------------------------------------------------------------------------
  // 校验与统计
  // ---------------------------------------------------------------------------

  function dedupeWarnings(list) {
    const seen = new Set();
    const out = [];
    for (const w of list || []) {
      const s = cleanSpace(w);
      if (!s || seen.has(s)) continue;
      seen.add(s); out.push(s);
    }
    return out;
  }

  function itemHasAnswer(item) {
    if (item.type === 'single' || item.type === 'multi' || item.type === 'judge') return !!item.ans;
    return !!(item.ref || item.ans);
  }

  function validateBank(bank) {
    const warnings = (bank.warnings || []).slice();
    (bank.items || []).forEach(item => {
      const prefix = '《' + (item.secTitle || '未分节') + '》' + (TYPE_LABELS[item.type] || item.type) + '第 ' + item.num + ' 题';
      if (item.type === 'single' || item.type === 'multi') {
        if (!item.opts || item.opts.length < 2) warnings.push(prefix + '：选项少于 2 个');
        else if (item.opts.length !== 4) warnings.push(prefix + '：选项数量为 ' + item.opts.length + ' 个（通常为 4 个）');
        if (item.type === 'single' && item.ans && item.ans.length !== 1) warnings.push(prefix + '：单选题答案应为 1 个选项');
        if (item.type === 'multi' && item.ans && item.ans.length < 2) warnings.push(prefix + '：多选题答案少于 2 个选项');
        if (item.ans && item.opts && item.opts.length && !item.opts.some(o => o.k === item.ans.split('')[0])) warnings.push(prefix + '：答案不在选项中');
      } else if (item.type === 'judge') {
        if (item.ans && item.ans !== 'T' && item.ans !== 'F') warnings.push(prefix + '：判断题答案无法识别');
      }
      if ((item.type === 'short' || item.type === 'case') && !item.ref) warnings.push(prefix + '：缺少参考答案');
    });
    return dedupeWarnings(warnings);
  }

  function bankStats(bank) {
    const typeCounts = {};
    TYPE_ORDER.forEach(t => typeCounts[t] = 0);
    let complete = 0, missingAnswer = 0;
    (bank.items || []).forEach(item => {
      typeCounts[item.type] = (typeCounts[item.type] || 0) + 1;
      if (!itemHasAnswer(item)) missingAnswer++;
      else complete++;
    });
    return {
      total: (bank.items || []).length,
      sections: (bank.sections || []).length,
      typeCounts: typeCounts,
      complete: complete,
      missingAnswer: missingAnswer
    };
  }

  function finalizeBank(bank) {
    if (!bank.sections || !bank.sections.length) bank.sections = [];
    bank.items = (bank.items || []).map(stripInternal);
    bank.items.forEach((it, i) => { it.id = i + 1; it.order = i; });
    bank.warnings = dedupeWarnings(validateBank(bank));
    bank.stats = bankStats(bank);
    bank.meta = bank.meta || {};
    return bank;
  }

  // ---------------------------------------------------------------------------
  // 文件输入
  // ---------------------------------------------------------------------------

  async function parseDocxBuffer(bytes) {
    const entries = readZipDirectory(bytes);
    async function readText(name) {
      const entry = [...entries.entries()].find(([n]) => n.toLowerCase() === name.toLowerCase());
      if (!entry) return '';
      const data = await readZipEntry(bytes, entry[1]);
      return new TextDecoder('utf-8').decode(data);
    }
    const documentXml = await readText('word/document.xml');
    if (!documentXml) throw new Error('DOCX 中没有 word/document.xml，可能文件已损坏');
    const docRoot = parseXml(documentXml);
    const documentNode = findFirst(docRoot, 'document');
    const body = documentNode ? elementChildren(documentNode, 'body')[0] : findFirst(docRoot, 'body');
    if (!body) throw new Error('DOCX 正文结构无法识别');
    const blocks = [];
    flattenBlocks(body, blocks);
    let title = '';
    try {
      const core = await readText('docProps/core.xml');
      if (core) {
        const coreRoot = parseXml(core);
        const titleNode = findFirst(coreRoot, 'title');
        if (titleNode) title = cleanSpace(rawTextOf(titleNode));
      }
    } catch (_) { /* ignore */ }
    return { blocks: blocks, title: title, format: 'docx' };
  }

  function parseDocBuffer(bytes, fileName) {
    const cfb = new CompoundFile(bytes);
    const word = cfb.getEntry('WordDocument');
    if (!word) throw new Error('旧版 .doc 中未找到 WordDocument 数据流');
    const text = word97Text(cfb, word);
    return { text: text, format: 'doc' };
  }

  async function parseArrayBuffer(buffer, fileName, options) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const name = fileName || '题库';
    if (!bytes || !bytes.length) throw new Error('文件内容为空');

    // ZIP / DOCX
    if (bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
      try {
        const parsed = await parseDocxBuffer(bytes);
        return processBlocks(parsed.blocks, { fileName: name, title: parsed.title, format: 'docx' }, options);
      } catch (e) {
        throw new Error('DOCX 解析失败：' + (e && e.message ? e.message : e));
      }
    }

    // OLE / 旧版 DOC
    if (bytes.length > 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
      try {
        const parsed = parseDocBuffer(bytes, name);
        return processBlocks([{ kind: 'p', text: parsed.text, style: '' }], { fileName: name, format: 'doc' }, options);
      } catch (e) {
        throw new Error('旧版 .doc 解析失败：' + (e && e.message ? e.message : e) + '。建议用 Word/WPS 打开后另存为 .docx 再试。');
      }
    }

    // RTF（含伪装成 .doc 的 RTF）
    if (bytes.length > 4 && bytes.subarray(0, 5).toString && new TextDecoder('latin1').decode(bytes.subarray(0, 5)) === '{\\rtf') {
      const text = rtfToText(new TextDecoder('latin1').decode(bytes));
      return processBlocks([{ kind: 'p', text: text, style: '' }], { fileName: name, format: 'rtf' }, options);
    }

    // HTML / 文本
    let text = decodePlainBytes(bytes);
    const lower = text.slice(0, 2000).toLowerCase();
    let format = 'txt';
    if (/<html|<body|<p\b|<table|<div/.test(lower)) {
      text = htmlToText(text);
      format = 'html';
    }
    return processBlocks([{ kind: 'p', text: text, style: '' }], { fileName: name, format: format }, options);
  }

  // ---------------------------------------------------------------------------
  // 导出 API
  // ---------------------------------------------------------------------------

  const api = {
    TYPE_LABELS: TYPE_LABELS,
    TYPE_ORDER: TYPE_ORDER,
    parseArrayBuffer: parseArrayBuffer,
    parseXml: parseXml,
    validateBank: validateBank,
    bankStats: bankStats,
    itemHasAnswer: itemHasAnswer,
    normalizeJudge: normalizeJudgeRaw,
    normalizeObjectiveAnswer: normalizeObjectiveAnswer,
    cleanSpace: cleanSpace,
    baseName: baseName,
    _internal: {
      parseLines: parseLines,
      processBlocks: processBlocks,
      parseStructuredTable: parseStructuredTable,
      parseDocxBuffer: parseDocxBuffer,
      parseDocBuffer: parseDocBuffer,
      word97Text: word97Text,
      CompoundFile: CompoundFile,
      rtfToText: rtfToText,
      extractAnswerPairsFromLine: extractAnswerPairsFromLine,
      parseOptionLine: parseOptionLine,
      detectTypeHeading: detectTypeHeading
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.QuizParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
