/* Extrato do banco: lê o ficheiro neste telemóvel (Excel, CSV ou PDF), reconhece despesas parecidas com as
 * que já foram lançadas e deteta as que já lá estão. Nada do ficheiro sai do telemóvel.
 *
 *   Extrato.read(file)            → Promise<{ bank, sections: [{ name, rows, opening, closing, ok }] }>
 *                                   rows: [{ d, l, t, v, b }]  d = data da compra, l = data do lançamento, t = texto, v = valor com sinal, b = saldo
 *   Extrato.history(exp)          → memória a partir das despesas já lançadas
 *   Extrato.predict(text, mem, o) → { c, s, x, h, own, level: 'sure' | 'maybe' | 'type' | '' }
 *   Extrato.reconcile(rows, exp, o) → o que já está lançado, o que pode estar, e o que está na app e não no banco
 */
(function (root) {
  'use strict';

  var NOTE = 'Banco: ';   // fica nas notas da despesa: é assim que a app reconhece a mesma loja nos meses seguintes, em qualquer telemóvel

  /* ====================== texto ====================== */

  function plain(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function two(n) { return ('0' + n).slice(-2); }
  function cents(v) { return Math.round(v * 100); }
  function iso(y, m, d) {
    var t = new Date(y, m - 1, d);
    return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d ? y + '-' + two(m) + '-' + two(d) : null;
  }
  function days(a, b) { return Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8))) / 864e5); }

  /** Texto do banco sem números de cartão, conta ou referência (é o que se guarda nas notas). */
  function label(t) {
    return plain(t).toUpperCase().replace(/\bTXN\b.*$/, ' ').replace(/\d{1,2}[\/.\-]\d{1,2}([\/.\-]\d{2,4})?/g, ' ').replace(/\b[A-Z]{0,2}\d[\d.\/\-]{2,}[A-Z]?\b/g, ' ')
      .replace(/[*_|#]+/g, ' ').replace(/\s*-\s+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  var STOP = {};
  ('COMPRA COMPRAS PAG PAGAMENTO PAGAMENTOS SERV SERVICO SERVICOS BXVAL BX VAL DD DEB DEBITO DEBITOS DIRECTO DIRETO DIRECTOS DIRETOS COB COBRANCA TRF TRANSF TRANSFERENCIA TRANSFERENCIAS ' +
   'MB MBWAY WAY MBW P PARA DE DA DO DOS DAS E A O AO EM NO NA CONTACTLESS TXN ONLINE LDA LD SA S UNIPESSOAL UNIP PT PRT PORTUGAL CARTAO SEPA IMEDIATA IMED REF REFERENCIA EUR COM WWW ENT ENTIDADE ' +
   'LOJA MULTIBANCO CRED CREDITO NR NUM N CRV CDP CMP TPA LOJAS SOC COMERCIAL').split(' ').forEach(function (w) { STOP[w] = 1; });

  function words(t) {
    var all = label(t).split(/[^A-Z0-9&]+/).filter(function (w) { return w && !/^\d+$/.test(w); });
    var k = all.filter(function (w) { return !STOP[w] && (w.length > 1 || w === '&'); });
    return k.length ? k : all;
  }

  /* ====================== números e datas ====================== */

  /** «1.234,56», «1 234.56», «-12,5 €», «12.50-», «(12,50)» → número; o resto → null. */
  function num(x) {
    if (typeof x === 'number') return isFinite(x) ? x : null;
    var s = String(x == null ? '' : x).replace(/[\u2212\u2013]/g, '-').replace(/€|EUR/gi, '').replace(/[\s\u00a0\u202f']/g, '');
    if (!s) return null;
    var neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    if (/-$/.test(s)) { neg = true; s = s.slice(0, -1); }
    if (/^[+-]/.test(s)) { if (s[0] === '-') neg = !neg; s = s.slice(1); }
    if (!/^\d[\d.,]*$/.test(s)) return null;
    var c = s.lastIndexOf(','), p = s.lastIndexOf('.'), dec = Math.max(c, p);
    if (c >= 0 && p >= 0) s = s.slice(0, dec).replace(/[.,]/g, '') + '.' + s.slice(dec + 1);
    else if (dec >= 0) {
      var many = s.split(s[dec]).length > 2, tail = s.length - dec - 1;
      s = many || (tail === 3 && s[dec] === '.' && dec <= 3 && s[0] !== '0') ? s.replace(/[.,]/g, '') : s.slice(0, dec) + '.' + s.slice(dec + 1);
    }
    var v = Number(s);
    return isFinite(v) ? (neg ? -v : v) : null;
  }
  function date(x) {
    if (typeof x === 'number') {   // data do Excel
      if (x < 36000 || x > 73000) return null;
      var t = new Date(Date.UTC(1899, 11, 30) + Math.floor(x) * 864e5);
      return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
    }
    var s = String(x || '').trim(), m;
    if ((m = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})(?!\d)/.exec(s))) return iso(+m[1], +m[2], +m[3]);
    if ((m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4}|\d{2})(?!\d)/.exec(s))) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
    if (/^\d{5}(\.\d+)?$/.test(s)) return date(Number(s));
    return null;
  }

  /* ====================== folhas (Excel, CSV, tabela HTML) ====================== */

  function unzip(buf) {
    var u = new Uint8Array(buf), dv = new DataView(buf), i, end = -1;
    for (i = u.length - 22; i >= Math.max(0, u.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { end = i; break; }
    if (end < 0) throw new Error('O ficheiro Excel parece estar estragado.');
    var n = dv.getUint16(end + 10, true), p = dv.getUint32(end + 16, true), files = {}, td = new TextDecoder();
    for (i = 0; i < n && dv.getUint32(p, true) === 0x02014b50; i++) {
      var nl = dv.getUint16(p + 28, true);
      files[td.decode(u.subarray(p + 46, p + 46 + nl)).replace(/\\/g, '/')] = { m: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), at: dv.getUint32(p + 42, true) };
      p += 46 + nl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
    }
    return {
      names: Object.keys(files),
      text: function (name) {
        var f = files[name];
        if (!f) return Promise.resolve('');
        var s = f.at + 30 + dv.getUint16(f.at + 26, true) + dv.getUint16(f.at + 28, true), raw = u.subarray(s, s + f.size);
        if (f.m === 0) return Promise.resolve(td.decode(raw));
        return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
      }
    };
  }
  function xml(t) { return new DOMParser().parseFromString(t, 'application/xml'); }
  function tags(el, name) { return Array.prototype.slice.call(el.getElementsByTagNameNS('*', name)); }

  function readXlsx(buf) {
    var z = unzip(buf), sheets = z.names.filter(function (n) { return /^xl\/worksheets\/[^\/]+\.xml$/.test(n); }).sort();
    if (!sheets.length) return Promise.reject(new Error('Este ficheiro não é uma folha de Excel.'));
    return Promise.all([z.text('xl/sharedStrings.xml')].concat(sheets.map(z.text))).then(function (t) {
      var ss = t[0] ? tags(xml(t[0]), 'si').map(function (si) {
        return tags(si, 't').filter(function (x) { return x.parentNode.localName !== 'rPh'; }).map(function (x) { return x.textContent; }).join('');
      }) : [];
      return t.slice(1).map(function (s) {
        return tags(xml(s), 'row').map(function (r) {
          var out = [], at = 0;
          tags(r, 'c').forEach(function (c) {
            var ref = /^[A-Z]+/.exec(c.getAttribute('r') || ''), ty = c.getAttribute('t'), v = tags(c, 'v')[0], val = v ? v.textContent : '';
            if (ref) { at = 0; for (var i = 0; i < ref[0].length; i++) at = at * 26 + ref[0].charCodeAt(i) - 64; at--; }
            if (ty === 's') val = ss[Number(val)] || '';
            else if (ty === 'inlineStr') val = tags(c, 't').map(function (x) { return x.textContent; }).join('');
            else if (val !== '' && ty !== 'str' && ty !== 'd' && isFinite(Number(val))) val = Number(val);
            out[at++] = val;
          });
          for (var k = 0; k < out.length; k++) if (out[k] === undefined) out[k] = '';
          return out;
        });
      });
    });
  }

  function decode(buf) {
    var u = new Uint8Array(buf);
    if (u[0] === 0xff && u[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { return new TextDecoder('windows-1252').decode(buf); }
  }
  function readCsv(t) {
    t = t.replace(/^\ufeff/, '');
    var best = ';', bn = -1, head = t.split(/\r?\n/).slice(0, 40);
    [';', '\t', ','].forEach(function (s) {
      var n = head.filter(function (l) { return l.split(s).length >= 4; }).length;
      if (n > bn) { bn = n; best = s; }
    });
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < t.length; i++) {
      var ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"' && !cell) q = true;
      else if (ch === best) { row.push(cell.trim()); cell = ''; }
      else if (ch === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
      else if (ch !== '\r') cell += ch;
    }
    if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
    return rows;
  }
  function readHtml(t) {
    return Array.prototype.map.call(new DOMParser().parseFromString(t, 'text/html').querySelectorAll('tr'), function (r) {
      return Array.prototype.map.call(r.children, function (c) { return c.textContent.trim(); });
    });
  }

  /** Descobre as colunas pelo cabeçalho; sem cabeçalho reconhecível, pelo conteúdo. */
  function fromGrid(g) {
    var i, j, col = null, start = 0;
    for (i = 0; i < Math.min(g.length, 60) && !col; i++) {
      var hd = g[i].map(function (c) { return plain(c).toLowerCase().replace(/\s+/g, ' ').trim(); }), c = {};
      hd.forEach(function (x, k) {
        if (!x || x.length > 40) return;
        if (/^data\b|^date\b|^dt\b/.test(x)) { if (/valor|value/.test(x)) c.vd = k; else if (c.ld === undefined || /lanc|mov/.test(x)) c.ld = k; }
        else if (/descri|movimento|designa|detalhe|historico/.test(x)) { if (c.t === undefined) c.t = k; }
        else if (/debito|^debit/.test(x)) c.db = k;
        else if (/(^|\b)credito|^credit/.test(x)) c.cr = k;
        else if (/saldo|balance/.test(x)) { if (c.b === undefined) c.b = k; }
        else if (/^(valor|montante|importancia|quantia|amount)/.test(x)) { if (c.v === undefined) c.v = k; }
        else if (/^(tipo|d\/c|sinal)/.test(x)) c.dc = k;
      });
      if (c.ld === undefined) c.ld = c.vd;
      if (c.ld !== undefined && c.t !== undefined && (c.v !== undefined || c.db !== undefined || c.cr !== undefined)) { col = c; start = i + 1; }
    }
    if (!col) {
      var sc = {};
      g.forEach(function (r) {
        if (!r.some(function (x) { return date(x); })) return;
        r.forEach(function (x, k) {
          var s = sc[k] = sc[k] || { d: 0, n: 0, t: 0 };
          if (date(x)) s.d++; else if (num(x) !== null) s.n++; else if (/[a-z]{3}/i.test(String(x))) s.t += String(x).length;
        });
      });
      var ks = Object.keys(sc).map(Number), ds = ks.filter(function (k) { return sc[k].d > sc[k].n && sc[k].d > 1; }), ns = ks.filter(function (k) { return ds.indexOf(k) < 0 && sc[k].n > 1 && !(sc[k].t > sc[k].n * 3); });
      var tx = ks.slice().sort(function (a, b) { return sc[b].t - sc[a].t; })[0];
      if (!ds.length || !ns.length || !(sc[tx] && sc[tx].t)) return null;
      col = { ld: ds[0], vd: ds[1], t: tx, v: ns[0], b: ns[1] };
    }
    var rows = [];
    for (j = start; j < g.length; j++) {
      var r = g[j], l = date(r[col.ld]), vd = col.vd === undefined ? null : date(r[col.vd]), v = null;
      if (!l) continue;
      if (col.v !== undefined) {
        v = num(r[col.v]);
        if (v !== null && col.dc !== undefined && /^d(eb|\b)/i.test(plain(r[col.dc]))) v = -Math.abs(v);
      } else {
        var db = col.db === undefined ? null : num(r[col.db]), cr = col.cr === undefined ? null : num(r[col.cr]);
        if (db || cr) v = (cr ? Math.abs(cr) : 0) - (db ? Math.abs(db) : 0);
      }
      if (v === null || !v) continue;
      rows.push({ l: l, vd: vd, t: String(r[col.t] || '').replace(/\s+/g, ' ').trim(), v: v, b: col.b === undefined ? null : num(r[col.b]) });
    }
    return rows.length ? { name: '', rows: rows, opening: null, closing: null } : null;
  }

  /** Confere os valores pelo saldo (cada saldo = o anterior ± o movimento) e corrige sinais em falta. ok = true / false / null (não há saldo). */
  function verify(sec) {
    var rs = sec.rows;
    if (rs.length > 1 && (rs[0].l > rs[rs.length - 1].l || (rs[0].l === rs[rs.length - 1].l && chain(rs.slice().reverse()) > chain(rs)))) rs.reverse();   // do mais antigo para o mais recente
    var n = 0, good = 0, prev = sec.opening;
    rs.forEach(function (r) {
      if (r.b === null) { if (prev !== null) prev += r.v; return; }
      if (prev !== null) {
        n++;
        var diff = cents(r.b) - cents(prev);
        if (diff === cents(r.v)) good++;
        else if (diff === -cents(r.v)) { r.v = -r.v; good++; }
      }
      prev = r.b;
    });
    if (sec.closing !== null && prev !== null) { n++; if (cents(prev) === cents(sec.closing)) good++; }
    sec.ok = n ? good === n : null;
    rs.forEach(function (r) { r.d = r.vd && r.vd <= r.l && days(r.vd, r.l) <= 15 ? r.vd : r.l; delete r.vd; });
    return sec;
  }
  function chain(rs) { var n = 0; for (var i = 1; i < rs.length; i++) if (rs[i].b !== null && rs[i - 1].b !== null && Math.abs(cents(rs[i].b) - cents(rs[i - 1].b)) === Math.abs(cents(rs[i].v))) n++; return n; }

  /* ====================== PDF ====================== */

  var pdfLib = null;
  function pdfLines(buf) {
    pdfLib = pdfLib || import(new URL('ocr/pdf/pdf.min.mjs', document.baseURI).href);
    return pdfLib.then(function (lib) {
      lib.GlobalWorkerOptions.workerSrc = new URL('ocr/pdf/pdf.worker.min.mjs', document.baseURI).href;
      return lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: true }).promise;
    }, function () { pdfLib = null; throw new Error('Não consegui carregar o leitor de PDF (sem rede?). Só é preciso rede da primeira vez.'); }).then(function (doc) {
      var out = [], p = Promise.resolve();
      for (var i = 1; i <= doc.numPages; i++) (function (n) {
        p = p.then(function () { return doc.getPage(n); }).then(function (pg) { return pg.getTextContent(); }).then(function (tc) { out = out.concat(toLines(tc.items, n)); });
      })(i);
      return p.then(function () { try { doc.destroy(); } catch (e) {} return out; });
    });
  }
  /** As primeiras páginas desenhadas, com `w` pontos de largura (para um PDF que só tem a fotografia de um talão). */
  function pdfPages(buf, w, max) {
    return pdfLib.then(function (lib) { return lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: true }).promise; }).then(function (doc) {
      var out = [], p = Promise.resolve();
      for (var i = 1; i <= Math.min(max, doc.numPages); i++) (function (n) {
        p = p.then(function () { return doc.getPage(n); }).then(function (pg) {
          var a = pg.getViewport({ scale: 1 }), v = pg.getViewport({ scale: Math.min(w / a.width, 12000 / a.height) }), c = document.createElement('canvas'); c.width = Math.round(v.width); c.height = Math.round(v.height); out.push(c);
          return pg.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
        });
      })(i);
      return p.then(function () { try { doc.destroy(); } catch (e) {} return out; });
    });
  }
  /** Junta os bocados de texto em linhas; para cada letra guarda onde acaba (xs), para saber em que coluna está cada valor. */
  function toLines(items, page) {
    var its = items.filter(function (i) { return i.str && i.str.trim(); }).map(function (i) { return { s: i.str, x: i.transform[4], y: i.transform[5], w: i.width, hgt: Math.abs(i.transform[3]) || i.height || 8 }; });
    its.sort(function (a, b) { return b.y - a.y || a.x - b.x; });
    var ls = [];
    its.forEach(function (i) {
      var l = ls[ls.length - 1];
      if (l && Math.abs(l.y - i.y) <= Math.max(2, i.hgt * 0.3)) l.it.push(i); else ls.push({ y: i.y, page: page, it: [i] });
    });
    return ls.map(function (l) {
      l.it.sort(function (a, b) { return a.x - b.x; });
      var s = '', xs = [], end = null;
      l.it.forEach(function (i) {
        if (end !== null) { var gap = i.x - end, sp = gap > i.hgt * 0.9 ? '  ' : gap > i.hgt * 0.12 ? ' ' : ''; for (var k = 0; k < sp.length; k++) { s += ' '; xs.push(i.x); } }
        for (var j = 0; j < i.s.length; j++) { s += i.s[j]; xs.push(i.x + i.w * (j + 1) / i.s.length); }
        end = i.x + i.w;
      });
      return { s: s, xs: xs, y: l.y, page: l.page };
    });
  }
  var AMT = '[-+]?(?:\\d{1,3}(?:[ .\\u00a0]\\d{3})+|\\d+)[.,]\\d{2}-?';
  var TAIL = new RegExp('(^|\\s)(' + AMT + ')\\s*(?:€|EUR)?\\s*$', 'i');
  var ROWD = /^\s*(\d{4}[.\/-]\d{1,2}[.\/-]\d{1,2}|\d{1,2}[.\/-]\d{1,2}(?:[.\/-]\d{2,4})?)\s+(?:(\d{4}[.\/-]\d{1,2}[.\/-]\d{1,2}|\d{1,2}[.\/-]\d{1,2}(?:[.\/-]\d{2,4})?)\s+)?(?=\S)/;

  function amounts(line) {   // valores no fim da linha, da esquerda para a direita, com a posição da margem direita
    var s = line.s, out = [], m;
    while (out.length < 3 && (m = TAIL.exec(s))) {
      var at = m.index + m[1].length;
      out.unshift({ v: num(m[2]), x: line.xs[at + m[2].length - 1] });
      s = s.slice(0, m.index);
    }
    return { rest: s, list: out };
  }
  function parsePdf(lines) {
    var secs = [], cur = null, cols = null, last = null, bank = '', per = null;
    function open(name) { cur = { name: name, rows: [], opening: null, closing: null, per: per, done: false }; secs.push(cur); last = null; }
    lines.forEach(function (l) {
      l.s = l.s.replace(/#[SE]#/g, '   '); var s = l.s, up = plain(s).toUpperCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim(), m;
      if (!bank) bank = /ACTVPTPL|ACTIVOBANK/.test(up) ? 'ActivoBank' : /CGDIPTPL|CAIXADIRECTA|CAIXA GERAL DE DEP/.test(up) ? 'Caixa Geral de Depósitos' : /TOTAPTPL|BANCO SANTANDER|SANTANDER TOTTA/.test(up) ? 'Santander' : '';
      if ((m = /^(.+?) ?\|? ?N\.? ?[ºO]? ?(\d[\d ]{5,}\d) ?\|? ?MOEDA/.exec(up)) && !/EXTRATO/.test(m[1])) { per = null; open(m[1].trim() + ' ···' + m[2].replace(/\s/g, '').slice(-4)); return; }
      if ((m = /(?:EXTRATO|PERIODO|MOVIMENTOS|INTERVALO)(?: DE FECHAS)? ?:? ?(?:DE )?(\d{2,4}[\/.-]\d{2}[\/.-]\d{2,4}) (?:A|ATE) (\d{2,4}[\/.-]\d{2}[\/.-]\d{2,4})/.exec(up))) {
        per = [date(m[1]), date(m[2])]; if (cur) cur.per = per; return;
      }
      if (/DEBITO/.test(up) && /CREDITO/.test(up) && !/\d,\d\d|\d\.\d\d/.test(up)) {
        var P = plain(s).toUpperCase(), at = function (w) { var i = P.indexOf(w); return i < 0 ? null : l.xs[i + w.length - 1]; };
        cols = { db: at('DEBITO'), cr: at('CREDITO') }; last = null; return;
      }
      if (cur && cur.done) return;
      var a = amounts(l), txt = a.rest.replace(/\s+/g, ' ').trim(), ut = plain(txt).toUpperCase();
      if (/^SALDO (CONTABILISTICO )?(INICIAL|ANTERIOR)/.test(ut) && a.list.length) { if (!cur) open(''); if (cur.opening === null) cur.opening = a.list[a.list.length - 1].v; last = null; return; }
      if (/^SALDO (CONTABILISTICO )?(FINAL|ACTUAL|ATUAL)/.test(ut) && a.list.length) { if (!cur) open(''); if (cur.closing === null) cur.closing = a.list[a.list.length - 1].v; cur.done = cur.rows.length > 0; last = null; return; }
      if (/^(A TRANSPORTAR|TRANSPORTE|SALDO |TOTA(L|IS))/.test(ut)) { last = null; return; }
      m = ROWD.exec(a.rest);
      if (m && a.list.length) {
        var t = a.rest.slice(m[0].length).replace(/\s+/g, ' ').trim();
        if (!/[a-z]{2}/i.test(t)) { last = null; return; }
        if (!cur) open('');
        var one = a.list[a.list.length - (a.list.length > 1 ? 2 : 1)], v = one.v;
        if (v > 0 && cols && cols.db !== null && cols.cr !== null && Math.abs(one.x - cols.db) < Math.abs(one.x - cols.cr)) v = -v;
        last = { raw: [m[1], m[2]], t: t, v: v, b: a.list.length > 1 ? a.list[a.list.length - 1].v : null, y: l.y, page: l.page, x: l.xs[m[0].length] };
        if (v) cur.rows.push(last);
        return;
      }
      if (last && !a.list.length && l.page === last.page && last.y - l.y < 16 && txt && txt.length <= 70 && l.xs[l.s.search(/\S/)] >= last.x - 10) { last.t += ' ' + txt; last.y = l.y; return; }
      last = null;
    });
    secs = secs.filter(function (s) { return s.rows.length; });
    secs.forEach(function (s) { setDates(s); delete s.per; delete s.done; });
    return { bank: bank, sections: secs };
  }
  /** Datas sem ano («10.25»): o ano vem do período e a ordem (mês.dia ou dia.mês) é a que cabe no período e anda para a frente. */
  function setDates(s) {
    var now = new Date(), per = s.per && s.per[0] && s.per[1] ? s.per : [iso(now.getFullYear() - 1, now.getMonth() + 1, 1), iso(now.getFullYear(), now.getMonth() + 1, now.getDate())];
    function mk(t, md) {
      if (!t) return null;
      var p = t.split(/[.\/-]/);
      if (p.length === 3) return date(t);
      var mo = +p[md ? 0 : 1], d = +p[md ? 1 : 0], y1 = +per[0].slice(0, 4), best = null, bd = 1e9;
      for (var y = y1 - 1; y <= +per[1].slice(0, 4) + 1; y++) {
        var x = iso(y, mo, d); if (!x) continue;
        var off = x < per[0] ? days(x, per[0]) : x > per[1] ? days(per[1], x) : 0;
        if (off < bd) { bd = off; best = x; }
      }
      return best;
    }
    function score(md) {
      var n = 0, prev = '';
      s.rows.forEach(function (r) { var x = mk(r.raw[0], md); if (!x) { n -= 3; return; } if (x >= per[0] && x <= per[1]) n += 2; if (x >= prev) n++; prev = x; });
      return n;
    }
    var md = score(true) >= score(false);
    s.rows = s.rows.map(function (r) { return { l: mk(r.raw[0], md), vd: mk(r.raw[1], md), t: r.t, v: r.v, b: r.b }; }).filter(function (r) { return r.l; });
  }

  /* ====================== leitura ====================== */

  /** Estrutura do ficheiro sem dados pessoais (letras → x, algarismos → 9), para se perceber porque não foi lido. */
  function mask(lines) {
    var KEEP = /^(data|lanc\w*|valor|descri\w*|debito|credito|saldo|inicial|final|extrato|conta|simples|moeda|eur|combinado|movimentos?|a|de|transport\w*|n)$/i;
    return lines.slice(0, 80).map(function (l) {
      return l.replace(/[A-Za-zÀ-ÿ]+/g, function (w) { return KEEP.test(plain(w)) ? w : w.replace(/./g, 'x'); }).replace(/\d/g, '9');
    }).join('\n');
  }
  /** As folhas do ficheiro tal como estão, sem as interpretar (para importar despesas de um ficheiro exportado). */
  function sheets(file) {
    return file.arrayBuffer().then(function (buf) {
      var u = new Uint8Array(buf);
      if (u[0] === 0x50 && u[1] === 0x4b) return readXlsx(buf);
      if (u[0] === 0xd0 && u[1] === 0xcf) throw new Error('Este é um Excel antigo (.xls). Abre-o e guarda como .xlsx.');
      if (u[0] === 0x25 && u[1] === 0x50) throw new Error('Isto é um PDF. Preciso de um Excel (.xlsx) ou CSV.');
      var t = decode(buf);
      return [/<t(able|r)\b/i.test(t.slice(0, 5000)) ? readHtml(t) : readCsv(t)];
    });
  }
  function read(file) {
    return file.arrayBuffer().then(function (buf) {
      var u = new Uint8Array(buf), sig = String.fromCharCode(u[0], u[1], u[2], u[3]);
      function grids(gs) {
        var best = null;
        gs.forEach(function (g) { var s = fromGrid(g); if (s && (!best || s.rows.length > best.rows.length)) best = s; });
        if (!best) fail(gs[0].map(function (r) { return r.join(' ; '); }));
        return { bank: /activo/i.test(gs[0].slice(0, 8).join(' ') + file.name) ? 'ActivoBank' : '', sections: [best] };
      }
      function fail(lines) { var e = new Error('Abri o ficheiro, mas não encontrei nele a lista de movimentos.'); e.mask = mask(lines); throw e; }
      if (sig.slice(0, 2) === 'PK') return readXlsx(buf).then(grids);
      if (sig === '%PDF') return pdfLines(buf).then(function (ls) {
        if (!ls.length) throw new Error('Este PDF é uma imagem (não tem texto). Usa o extrato original do banco.');
        var raw = ls.map(function (l) { return l.s; }), r = parsePdf(ls);
        if (!r.sections.length) fail(raw);
        return r;
      }, function (e) { throw e && e.name === 'PasswordException' ? new Error('Este PDF tem palavra-passe. Guarda uma cópia sem palavra-passe ou usa o Excel do banco.') : e && e.name === 'InvalidPDFException' ? new Error('O PDF parece estar estragado.') : e; });
      if (u[0] === 0xd0 && u[1] === 0xcf) throw new Error('Este é um Excel antigo (.xls). Abre-o e guarda como .xlsx, ou usa o PDF do banco.');
      var t = decode(buf);
      return grids([/<t(able|r)\b/i.test(t.slice(0, 5000)) ? readHtml(t) : readCsv(t)]);
    }).then(function (r) { r.sections.forEach(verify); r.sections.sort(function (a, b) { return b.rows.length - a.rows.length; }); return r; });
  }

  /* ====================== reconhecer ====================== */

  function noteOf(e) { var m = /(?:^|\n)Banco: ([^\n]+)/.exec(e.n || ''); return m ? m[1].trim() : ''; }

  /** Cada despesa já lançada ensina: o texto do banco (se veio de um extrato) e a descrição que a pessoa escreveu. */
  function history(exp) {
    var ent = [], df = {};
    exp.forEach(function (e) {
      if (!e.c || !e.d) return;
      var b = noteOf(e), sets = [];
      if (b) sets.push({ w: words(b), bank: true });
      var sw = words(e.s);
      if (sw.length && plain(e.s).toUpperCase() !== plain(e.c).toUpperCase()) sets.push({ w: sw, bank: false });
      sets.forEach(function (x) { ent.push({ w: x.w, bank: x.bank, e: e }); x.w.filter(uniq).forEach(function (w) { df[w] = (df[w] || 0) + 1; }); });
    });
    // palavras que aparecem em lojas muito diferentes (cidades, por ex.) valem pouco: conta em quantos nomes diferentes aparecem
    var heads = {};
    ent.forEach(function (x) { x.w.forEach(function (w, i) { if (i) (heads[w] = heads[w] || {})[x.w[0]] = 1; }); });
    return { ent: ent, heads: heads };
  }
  function uniq(x, i, a) { return a.indexOf(x) === i; }
  function weight(w, i, mem) {
    var spread = mem.heads[w] ? Object.keys(mem.heads[w]).length : 0;
    return (i === 0 ? 2.2 : 1) * (w.length < 3 ? 0.5 : 1) / (1 + Math.max(0, spread - 1) * 0.6);
  }
  function near(a, b) { return a === b || a + 'S' === b || b + 'S' === a || (a.length >= 5 && b.length >= 5 && (a.indexOf(b) === 0 || b.indexOf(a) === 0)); }   // o banco corta palavras («CONTINENT»)
  function similar(a, b, mem) {
    var wa = 0, wb = 0, sa = 0, sb = 0;
    a.forEach(function (x, i) { var k = weight(x, i, mem); wa += k; if (b.some(function (y) { return near(x, y); })) sa += k; });
    b.forEach(function (x, i) { var k = weight(x, i, mem); wb += k; if (a.some(function (y) { return near(x, y); })) sb += k; });
    return { a: wa ? sa / wa : 0, b: wb ? sb / wb : 0, head: near(a[0], b[0]) };
  }

  // Quem costuma aparecer num extrato e não é uma loja: palavras (sem acentos) a procurar no NOME das categorias da pessoa.
  var KINDS = [
    [/\b(EDP|ENDESA|IBERDROLA|GOLD ?ENERGY|GALP ?(POWER|ENERGIA|GAS)|LUZBOA|COOPERNICO|REPSOL ELECTR\w*|G9|MUON|PLENITUDE)\b/, ['eletric', 'luz', 'energia', 'gas', 'contas']],
    [/\b(AGUAS?|ADRA|SMAS|EPAL|INDAQUA|SMEAS)\b/, ['agua', 'contas']],
    [/\b(LUSITANIAGAS|GAS NATURAL|PORTGAS|DIGAL|BUTAGAZ|RUBIS)\b/, ['gas', 'energia', 'contas']],
    [/\b(MEO|VODAFONE|NOWO|DIGI|UZO|WOO|NOS (COM|SA|S A)\w*)\b|^(DD |DEB\w* DIR\w* |COB\w* |PAG\w* )*NOS\b/, ['internet', 'telecom', 'comunica', 'telemov', 'net', 'tv', 'contas']],
    [/\b(SEGUROS?|FIDELIDADE|AGEAS|TRANQUILIDADE|ALLIANZ|GENERALI|OCIDENTAL|LOGO SEG\w*|OK TELESEG\w*|ZURICH|REAL VIDA)\b/, ['seguro']],
    [/\bCONDOMINIO\b|\bCOND\b|\bADMINIST\w* COND/, ['condom', 'contas']],
    [/\b(PRESTACAO|EMPRESTIMO|CRED\w* HAB\w*|HIPOTEC\w*)\b/, ['presta', 'habita', 'credito', 'emprest', 'renda', 'casa']],
    [/\bRENDA\b/, ['renda', 'casa']],
    [/\b(IMI|IUC|AUTORIDADE TRIB\w*|IGCP|FINANCAS|PAG\w* AO ESTADO)\b/, ['impost', 'imi', 'taxa']],
    [/\b(COMISSAO|COMISSOES|IMPOSTO D?E? ?SELO|MANUTENCAO CONTA|ANUIDADE)\b/, ['banc', 'comiss', 'taxa']],
    [/\b(UBER ?EATS|GLOVO|BOLT FOOD|MCDONALDS?|MC DONALDS|BK)\b/, ['restaur', 'jantar', 'saida', 'refei', 'lazer']],
    [/\b(NETFLIX|SPOTIFY|DISNEY|HBO|MAX COM|GOOGLE (ONE|STORAGE|PLAY)|YOUTUBE|ICLOUD|APPLE COM|AMAZON PRIME|PRIME VIDEO|CLAUDE|ANTHROPIC|OPENAI|CHATGPT|MICROSOFT|ADOBE|DAZN|SPORT TV)\b/, ['subscri', 'assinat', 'streaming', 'lazer']],
    [/\b(VIA ?VERDE|PORTAGE\w*|BRISA|ASCENDI|UBER|BOLT|CP COMBOIOS|COMBOIOS|METRO|STCP|CARRIS|FLIXBUS|REDE EXPRESSOS|EMEL|TELPARK|PARQUE|ESTACION\w*|RYANAIR|TAP|EASYJET)\b/, ['transport', 'carro', 'viage', 'auto']],
    [/\b(GINASIO|FITNESS|HOLMES|SOLINCA)\b/, ['desporto', 'ginasio', 'saude']],
    [/\b(HOSPITAL|CLINICA|DENT\w*|CUF|TROFA SAUDE|OPTICA|LUSIADAS)\b/, ['saude']]
  ];
  function low(s) { return plain(s).toLowerCase(); }
  function byKind(text, cats) {
    var t = label(text);
    for (var i = 0; i < KINDS.length; i++) if (KINDS[i][0].test(t)) for (var j = 0; j < KINDS[i][1].length; j++) for (var k = 0; k < cats.length; k++) if (new RegExp('(^|[^a-z])' + KINDS[i][1][j]).test(low(cats[k]))) return cats[k];
    return '';
  }

  /** Nome para mostrar: a marca conhecida ou as primeiras palavras úteis do banco, com maiúsculas só no início. */
  function pretty(text) {
    var w = words(text), F = root.Fatura;
    var st = F && F.chain ? F.chain(w) : '';
    return st || w.slice(0, 4).map(function (x) { return x.length <= 3 && !/[AEIOUY]/.test(x.slice(1)) ? x : x.charAt(0) + x.slice(1).toLowerCase(); }).join(' ') || 'Movimento';
  }

  /** o = { cats: categorias possíveis (a primeira que servir), own: nome de quem tem a conta } */
  function predict(text, mem, o) {
    var w = words(text), cats = o.cats, hits = [];
    if (w.length) mem.ent.forEach(function (x) {
      if (cats.indexOf(x.e.c) < 0) return;
      var s = similar(w, x.w, mem), q;
      if (x.bank) q = s.head ? (s.a + s.b) / 2 : Math.min(s.a, s.b) * 0.9;
      else q = s.b * (s.head || s.b > 0.99 ? 0.95 : 0.7);          // o que a pessoa escreveu («Pingo Doce») dentro do texto do banco
      if (!x.bank && x.w.length === 1 && x.w[0].length < 4 && !s.head) q *= 0.5;
      if (q >= 0.45) hits.push({ q: q, x: x, full: s.b > 0.99 });
    });
    if (hits.length) {
      var top = Math.max.apply(null, hits.map(function (h) { return h.q; })), latest = hits.reduce(function (a, h) { return h.x.e.d > a ? h.x.e.d : a; }, '');
      var vote = {}, tot = 0;
      hits.filter(function (h) { return h.q >= top - 0.12; }).forEach(function (h) {
        var k = h.q * Math.pow(0.5, days(h.x.e.d, latest) / 150); tot += k;   // o que é recente pesa mais
        var g = vote[h.x.e.c] = vote[h.x.e.c] || { k: 0, e: null, bank: false, full: false };
        g.k += k;
        if (!g.e || h.x.e.d > g.e.d || (h.x.e.d === g.e.d && h.x.bank && !g.bank)) { g.e = h.x.e; g.bank = h.x.bank; g.full = h.full; }
      });
      var c = Object.keys(vote).sort(function (a, b) { return vote[b].k - vote[a].k; })[0], win = vote[c];
      return { c: c, s: win.bank || win.full ? win.e.s : pretty(text), x: win.e.x, h: win.e.h, p: win.e.p, level: top >= 0.72 && win.k / tot >= 0.6 ? 'sure' : 'maybe' };
    }
    var g2 = byKind(text, cats);
    if (!g2 && root.Fatura) { var nm = pretty(text); g2 = root.Fatura.suggestCategory(nm, words(text).join(' '), cats); }
    return { c: g2, s: pretty(text), x: '', h: '', p: '', level: g2 ? 'type' : '' };
  }

  /** Movimentos que não são despesas: entradas, poupanças e transferências entre os dois. '' = é despesa. */
  function skip(r, names) {
    var t = label(r.t), w = words(r.t);
    if (r.v > 0) return 'entrada';
    if (/POUPE ?UP|POUPANCA|\bDEP\w* (A )?PRAZO|APLICACAO|RESGATE/.test(t)) return 'poupança';
    if (/^(TRF|TRANSF|MB ?WAY|MBW)|\b(TRF|TRANSF\w*)\b/.test(t) && names.some(function (n) { return w.indexOf(words(n)[0]) >= 0; })) return 'transferência entre vocês';
    return '';
  }

  /**
   * Compara o extrato com o que já está na app, nos dois sentidos.
   * o = { payer: '' (conta conjunta) ou o nome do dono, joint: nome da conta conjunta, cat: função(i) → categoria prevista }
   * → { rows: [{ st: 'same' | 'maybe' | '', es: [despesas], why: [razões], again }], left: [{ e, twin }] }
   *   same  = é a mesma, sem dúvida razoável;  maybe = pode ser a mesma: decide a pessoa;  left = está na app e não no extrato.
   * Regra: na dúvida é sempre «maybe», nunca «nova».
   */
  function reconcile(rows, exp, o) {
    var none = { heads: {} }, used = {}, pairs = [], fold = function (x) { return plain(x).trim().toLowerCase(); };
    var out = rows.map(function () { return { st: '', es: [], why: [], again: false }; });
    var P = exp.map(function (e) { var p = fold(e.p); return p && p !== fold(o.joint) ? p : ''; }), own = fold(o.payer);
    var W = exp.map(function (e) { return words(e.s); }), B = exp.map(noteOf);
    var L = rows.map(function (r) { return label(r.t); }), RW = rows.map(function (r) { return words(r.t); });
    function named(i, k) { var s = similar(RW[i], W[k], none); return s.a >= 0.5 || s.b >= 0.5; }

    rows.forEach(function (r, i) {
      var val = -cents(r.v), late = Math.max(2, days(r.d, r.l) + 1);
      exp.forEach(function (e, k) {
        var dd = days(r.d, e.d), ad = Math.abs(dd);
        if (ad > 14) return;
        var dv = Math.abs(cents(e.v) - val), pay = P[k] === own, why = [], b = B[k];
        var eq = b && (b === L[i] || (Math.min(b.length, L[i].length) >= 8 && (b.indexOf(L[i]) === 0 || L[i].indexOf(b) === 0)));
        var name = !!eq || named(i, k), kind = !name && o.cat && o.cat(i) && o.cat(i) === e.c;
        if (dv) {   // valor diferente: só se for claramente a mesma loja
          var close = dv <= Math.max(100, Math.abs(val) * 0.03);
          if ((cents(e.v) > 0) !== (val > 0)) return;
          if (!(eq && ad <= 1) && !(name && close && ad <= 3 && !b)) return;
          why.push('valor diferente');
        }
        if (b && !eq && (ad > 1 || !name)) return;                    // veio de outro movimento do banco
        if (b && eq && ad > 3) return;
        if (!name && (ad > 7 || (!kind && ad > 4) || dd > late + 2)) return;
        if (!pay) { if (!name && !(kind && ad <= 1)) return; why.push('na app está paga por outra conta'); }
        if (!name && !kind) why.push('o nome não é parecido');
        if (ad > 4) why.push(ad + ' dias de diferença');
        pairs.push({ i: i, k: k, why: why, again: !!eq && !dv && pay, cost: (eq ? -20 : 0) + why.length * 30 + (dv ? 40 : 0) + ad * 2 + (name ? 0 : 5) + (b && eq && b !== L[i] ? 1 : 0) });
      });
    });
    pairs.sort(function (a, b) { return a.cost - b.cost; }).forEach(function (p) {
      var x = out[p.i]; if (x.st || used[p.k] || (p.why.length && o.skip && o.skip(p.i))) return;   // entradas e transferências só contam se for mesmo a mesma
      used[p.k] = 1; x.st = p.why.length ? 'maybe' : 'same'; x.es = [exp[p.k]]; x.why = p.why; x.again = p.again;
    });

    // Uma compra no banco que na app foi partida em duas ou três (sofá + copos no mesmo talão)
    rows.forEach(function (r, i) {
      if (out[i].st || r.v > 0 || (o.skip && o.skip(i))) return;
      var val = -cents(r.v), c = [];
      exp.forEach(function (e, k) { if (!used[k] && !B[k] && P[k] === own && e.v > 0 && cents(e.v) < val && Math.abs(days(r.d, e.d)) <= 3) c.push(k); });
      if (c.length < 2 || c.length > 40) return;
      var hit = null, ok = function (ks) { return ks.reduce(function (a, k) { return a + cents(exp[k].v); }, 0) === val && ks.some(function (k) { return named(i, k); }); };
      for (var a = 0; a < c.length && !hit; a++) for (var b = a + 1; b < c.length && !hit; b++) {
        if (ok([c[a], c[b]])) hit = [c[a], c[b]];
        for (var d = b + 1; d < c.length && !hit; d++) if (ok([c[a], c[b], c[d]])) hit = [c[a], c[b], c[d]];
      }
      if (hit) { hit.forEach(function (k) { used[k] = 1; }); out[i] = { st: 'maybe', es: hit.map(function (k) { return exp[k]; }), why: ['na app está dividida em ' + hit.length], again: false }; }
    });

    // O contrário: o que está na app, nesta conta e neste período, e o banco não tem
    var left = [], from = '', to = '';
    rows.forEach(function (r) { if (!from || r.l < from) from = r.l; if (r.l > to) to = r.l; });
    exp.forEach(function (e, k) {
      if (used[k] || e.d < from || e.d > to || !e.v) return;
      var twin = null, best = 99, foreign = P[k] !== own;   // paga por outra conta: só interessa se for igual a uma que o banco tem
      exp.forEach(function (x, q) {
        if (q === k || cents(x.v) !== cents(e.v) || (foreign && !used[q])) return;
        var ad = Math.abs(days(x.d, e.d)), s = similar(W[k], W[q], none), nm = s.a >= 0.5 || s.b >= 0.5;
        if (ad > 4 || !(nm || (x.c === e.c && ad <= 1))) return;
        var cost = ad + (nm ? 0 : 3) + (used[q] ? 0 : 2);
        if (cost < best) { best = cost; twin = x; }
      });
      if (twin || !foreign) left.push({ e: e, twin: twin });
    });
    // duas iguais na app e nenhuma no banco: mostra-se o par uma só vez
    var seen = [];
    left = left.filter(function (x) { if (x.twin && seen.indexOf(x.twin) >= 0 && left.some(function (y) { return y.e === x.twin && y.twin === x.e; })) return false; seen.push(x.e); return true; });
    return { rows: out, left: left };
  }

  root.Extrato = { pdfLines: pdfLines, pdfPages: pdfPages, read: read, grids: sheets, history: history, predict: predict, reconcile: reconcile, noteOf: noteOf, skip: skip, label: label, words: words, pretty: pretty, noteFor: function (t) { return NOTE + label(t); }, num: num, date: date };
})(window);
