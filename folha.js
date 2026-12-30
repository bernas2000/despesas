/* O ficheiro que leva despesas de uma app para outra: um Excel com duas folhas, «Despesas» e «Transferências».
 * Aqui escreve-se, lê-se (qualquer folha com cabeçalhos parecidos serve) e compara-se com o que já está na app.
 * Precisa de `Extrato` (extrato.js) só para ler. Também corre em Node, para os testes. */
(function (root) {
  'use strict';
  var HEAD = ['Data', 'Categoria', 'Descrição', 'Valor (€)', 'Quem pagou', 'Divisão da casa', 'Partilha', 'Notas'], HEADT = ['Data', 'De', 'Para', 'Valor (€)', 'Nota'], MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  function plain(t) { return String(t === undefined || t === null ? '' : t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
  function text(x) { return String(x === undefined || x === null ? '' : x).replace(/\s+/g, ' ').trim(); }
  /** Nomes até 60 letras, sem cortar palavras a meio. */
  function short(t) { return t.length <= 60 ? t : t.slice(0, 60).replace(/\s+\S*$/, '').replace(/[\s|,;:-]+$/, '') || t.slice(0, 60); }
  function days(a, b) { return Math.abs(Date.parse(a) - Date.parse(b)) / 864e5; }

  /* ====================== escrever ====================== */

  var table = null;
  function crc(u) {
    if (!table) { table = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } }
    for (var i = 0, r = 0xffffffff; i < u.length; i++) r = table[(r ^ u[i]) & 255] ^ (r >>> 8);
    return (r ^ 0xffffffff) >>> 0;
  }
  /** Um .zip sem compressão, que é o que um .xlsx é por dentro. */
  function zip(files) {
    var te = new TextEncoder(), parts = [], dir = [], at = 0;
    function rec(sig, f, extra) {
      var h = new DataView(new ArrayBuffer(sig === 0x02014b50 ? 46 : 30)), o = 0, put = function (n, v) { if (n === 4) h.setUint32(o, v, true); else h.setUint16(o, v, true); o += n; };
      put(4, sig); if (sig === 0x02014b50) put(2, 20); put(2, 20); put(2, 0x0800); put(2, 0); put(2, 0); put(2, 0x21); put(4, f.crc); put(4, f.u.length); put(4, f.u.length); put(2, f.name.length); put(2, 0);
      if (sig === 0x02014b50) { put(2, 0); put(2, 0); put(2, 0); put(4, 0); put(4, extra); }
      return new Uint8Array(h.buffer);
    }
    files.forEach(function (x) { var f = { name: te.encode(x[0]), u: te.encode(x[1]) }; f.crc = crc(f.u); var h = rec(0x04034b50, f); dir.push(rec(0x02014b50, f, at), f.name); parts.push(h, f.name, f.u); at += h.length + f.name.length + f.u.length; });
    var size = dir.reduce(function (a, d) { return a + d.length; }, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, at, true);
    var all = parts.concat(dir, [new Uint8Array(e.buffer)]), out = new Uint8Array(at + size + 22), p = 0;
    all.forEach(function (u) { out.set(u, p); p += u.length; });
    return out;
  }
  function esc(t) { return String(t).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function sheet(head, widths, rows) {
    var cell = function (x, r, c) {
      var ref = String.fromCharCode(65 + c) + r;
      if (x === '' || x === null || x === undefined) return '';
      if (typeof x === 'number') return '<c r="' + ref + '" s="2"><v>' + x + '</v></c>';
      if (r > 1 && c === 0 && /^\d{4}-\d\d-\d\d$/.test(x)) return '<c r="' + ref + '" s="1"><v>' + Math.round(Date.parse(x) / 864e5 + 25569) + '</v></c>';
      return '<c r="' + ref + '" t="inlineStr"' + (r === 1 ? ' s="3"' : '') + '><is><t xml:space="preserve">' + esc(x) + '</t></is></c>';
    };
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' + widths.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols><sheetData>' +
      [head].concat(rows).map(function (r, i) { return '<row r="' + (i + 1) + '">' + r.map(function (x, c) { return cell(x, i + 1, c); }).join('') + '</row>'; }).join('') + '</sheetData></worksheet>';
  }
  /** `list`: { d, c, s, v, p, h, x, n } com nomes de pessoas (p vazio = conta conjunta, x vazio = para os dois). `moves`: { d, from, to, v, n }. */
  function write(list, moves) {
    var byDay = function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : 0; }, NS = 'http://schemas.openxmlformats.org/', X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    var A = list.slice().sort(byDay).map(function (e) { return [e.d, e.c, e.s, e.v, e.p || 'Conta conjunta', e.h || '', e.x ? 'Só ' + e.x : 'Meio-meio', e.n || '']; }), B = moves.slice().sort(byDay).map(function (t) { return [t.d, t.from, t.to, t.v, t.n || '']; });
    return zip([
      ['[Content_Types].xml', X + '<Types xmlns="' + NS + 'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
      ['_rels/.rels', X + '<Relationships xmlns="' + NS + 'package/2006/relationships"><Relationship Id="rId1" Type="' + NS + 'officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ['xl/workbook.xml', X + '<workbook xmlns="' + NS + 'spreadsheetml/2006/main" xmlns:r="' + NS + 'officeDocument/2006/relationships"><sheets><sheet name="Despesas" sheetId="1" r:id="rId1"/><sheet name="Transferências" sheetId="2" r:id="rId2"/></sheets></workbook>'],
      ['xl/_rels/workbook.xml.rels', X + '<Relationships xmlns="' + NS + 'package/2006/relationships"><Relationship Id="rId1" Type="' + NS + 'officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + NS + 'officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="' + NS + 'officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
      ['xl/styles.xml', X + '<styleSheet xmlns="' + NS + 'spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="#,##0.00\\ &quot;€&quot;"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
      ['xl/worksheets/sheet1.xml', sheet(HEAD, [12, 24, 48, 12, 16, 16, 14, 60], A)],
      ['xl/worksheets/sheet2.xml', sheet(HEADT, [12, 16, 16, 12, 40], B)]
    ]);
  }

  /* ====================== ler ====================== */

  var COLS = { d: /^(data|date|dia)\b/, v: /^(valor|montante|quantia|custo|cost|amount)/, s: /^(descri|em que|nome|item)/, c: /^categor/, p: /^(quem pagou|pagou|pago por|paid by)/, x: /^(partilha|para quem|para$)/, h: /^divisao/, n: /^(nota|note|observa)/ };
  var JOINT = /conjunta|^os dois$|^joint/, BOTH = /^(|os dois|meio.*|a meias|partilhad.*|igual.*|50.*)$/;
  /** O cabeçalho de uma folha: em que coluna está cada coisa. */
  function columns(g) {
    for (var i = 0; i < Math.min(g.length, 30); i++) {
      var c = {}, H = g[i].map(plain), pay = H.findIndex(function (t) { return /^(de|from)$/.test(t); }), get = H.findIndex(function (t) { return /^(para|to)$/.test(t); });
      H.forEach(function (t, k) { if (t && t.length < 40) for (var n in COLS) if (c[n] === undefined && COLS[n].test(t)) { c[n] = k; break; } });
      if (c.d === undefined || c.v === undefined) continue;
      if (pay >= 0 && get >= 0) return { at: i, kind: 't', d: c.d, v: c.v, from: pay, to: get, n: c.n };
      if (c.s !== undefined || c.c !== undefined) { c.at = i; c.kind = 'e'; return c; }
    }
    return null;
  }
  /** Isto é um ficheiro de despesas (com quem pagou ou categoria) e não um extrato do banco? */
  function looks(grids) { return grids.some(function (g) { var c = columns(g); return !!c && c.kind === 'e' && c.p !== undefined && c.c !== undefined; }); }
  /** Devolve { rows, moves, people, bad }. Nas linhas, p e x são a chave da pessoa (vazio = conta conjunta / para os dois). `joint`: outros nomes da conta conjunta. */
  function read(grids, joint) {
    var X = root.Extrato, L = grids.map(function (g) { return { g: g, c: columns(g) }; }).filter(function (x) { return x.c; }), jn = (joint || []).map(plain);
    var E = L.filter(function (x) { return x.c.kind === 'e'; }).sort(function (a, b) { return (b.c.p !== undefined) - (a.c.p !== undefined) || b.g.length - a.g.length; })[0], T = L.filter(function (x) { return x.c.kind === 't'; })[0];
    if (!E) throw new Error('Não encontrei a lista de despesas. O ficheiro precisa de ter uma coluna com a data, outra com o valor e outra com a descrição.');
    var rows = [], moves = [], people = [], bad = 0;
    function isJ(k) { return !k || JOINT.test(k) || jn.indexOf(k) >= 0; }
    function who(x) { var t = text(x), k = plain(t); if (isJ(k)) return ''; if (!people.some(function (p) { return p.k === k; })) people.push({ k: k, name: t.slice(0, 18) }); return k; }
    E.g.slice(E.c.at + 1).forEach(function (r) {
      var f = function (k) { var x = E.c[k] === undefined ? '' : r[E.c[k]]; return x === undefined || x === null ? '' : x; };
      if (!text(f('v')) && !text(f('s'))) return;
      var d = X.date(f('d')), v = X.num(f('v'));
      if (!d || !isFinite(v) || v === null || Math.abs(v) < 0.005) { bad++; return; }
      var raw = text(f('x')), only = plain(raw).replace(/^(so|apenas|only) (o |a |do |da )?/, ''), x = BOTH.test(only) || isJ(only) ? '' : only;
      if (x && x !== plain(raw)) x = who(raw.replace(/^\S+\s+/, '').replace(/^(o|a|do|da)\s+/i, ''));   // «Só X» também apresenta a pessoa
      rows.push({ d: d, v: Math.round(v * 100) / 100, c: text(f('c')), s: text(f('s')) || text(f('c')) || 'Despesa', p: who(f('p')), x: x, h: text(f('h')), n: String(f('n')).trim() });
    });
    if (T) T.g.slice(T.c.at + 1).forEach(function (r) { var d = X.date(r[T.c.d]), v = X.num(r[T.c.v]), a = who(r[T.c.from]), b = who(r[T.c.to]); if (d && v > 0 && a && b && a !== b) moves.push({ d: d, v: Math.round(v * 100) / 100, from: a, n: T.c.n === undefined ? '' : text(r[T.c.n]) }); });
    if (!rows.length && !moves.length) throw new Error('O ficheiro abriu, mas não tem nenhuma despesa que eu consiga ler.');
    if (people.length > 2) throw new Error('Este ficheiro tem despesas de mais de duas pessoas: ' + people.map(function (p) { return p.name; }).join(', ') + '. Só dá para duas.');
    rows.forEach(function (r) { if (r.x && !people.some(function (p) { return p.k === r.x; })) r.x = ''; });
    return { rows: rows, moves: moves, people: people, bad: bad };
  }

  /* ====================== comparar ====================== */

  function words(s) { return plain(s).split(/[^a-z0-9]+/).filter(function (w) { return w.length > 2 && !/^(das|dos|com|para|por|uma|que)$/.test(w); }); }
  function near(a, b) { var B = words(b); return words(a).some(function (w) { return B.indexOf(w) >= 0; }); }
  /** Para cada linha do ficheiro: 'same' (já cá está), 'like' (parecida com `e`, decide a pessoa) ou 'new'. Cada despesa da app só serve para uma linha.
   *  p nas duas listas tem de ser a mesma chave de pessoa. */
  function match(rows, known) {
    var free = known.slice(), out = rows.map(function () { return null; }), cents = function (e) { return Math.round(e.v * 100); }, name = function (e) { return plain(short(text(e.s))); };
    function take(i, st, k) { out[i] = { st: st, e: free[k] }; free.splice(k, 1); }
    rows.forEach(function (r, i) { var k = free.findIndex(function (e) { return e.d === r.d && cents(e) === cents(r) && e.p === r.p && name(e) === name(r); }); if (k >= 0) take(i, 'same', k); });
    rows.forEach(function (r, i) {
      if (out[i]) return; var best = -1, bs = 0;
      free.forEach(function (e, k) {
        var far = days(e.d, r.d), sv = cents(e) === cents(r), sn = name(e) === name(r), s = 0;
        if (sv && far <= 3 && (far === 0 || sn || near(e.s, r.s))) s = 10 - far + (sn ? 4 : 0) + (e.p === r.p ? 1 : 0);
        else if (sn && far === 0) s = 6 + (e.p === r.p ? 1 : 0);
        if (s > bs) { bs = s; best = k; }
      });
      if (best >= 0) take(i, 'like', best);
    });
    return out.map(function (x) { return x || { st: 'new', e: null }; });
  }

  root.Folha = { write: write, read: read, looks: looks, match: match, short: short, plain: plain, MIME: MIME };
})(typeof window !== 'undefined' ? window : globalThis);
