/* Interpreta o texto lido de um talão/fatura: loja, NIF, data, total e artigos.
 * Funciona com texto «sujo» do OCR (letras trocadas, linhas partidas), por isso tudo é tolerante
 * e o resultado é sempre uma sugestão para a pessoa confirmar.
 *
 *   Fatura.parse(texto, { today: Date, known: { [nif]: { s, c } } }) →
 *     { store, nif, date: 'AAAA-MM-DD', total: número, items: [{ name, price, qty }], notes }
 */
(function (root) {
  'use strict';

  // Lojas/marcas habituais: ajudam a acertar o nome quando o OCR falha uma letra («VACTION» → Action).
  var CHAINS = ['Action', 'Pingo Doce', 'Continente', 'Lidl', 'Aldi', 'Auchan', 'Mercadona', 'Intermarché', 'Minipreço', 'Jumbo', 'Recheio', 'Leroy Merlin',
    'IKEA', 'Worten', 'Fnac', 'MediaMarkt', 'Radio Popular', 'Decathlon', 'Primark', 'Zara', 'Springfield', 'Parfois', 'Pull&Bear', 'Bershka', 'Stradivarius',
    'Massimo Dutti', 'Mango', 'H&M', 'C&A', 'Sport Zone', 'Sports Direct', 'Intersport', 'Conforama', 'Maxmat', 'AKI', 'Staples', 'Tiger', 'Flying Tiger',
    'Maisons du Monde', 'Zara Home', 'Kiabi', 'Salsa', 'Tezenis', 'Calzedonia', 'Intimissimi', 'Sephora', 'Perfumes & Companhia', 'Douglas', 'Wells', 'Farmácia',
    'Galp', 'Repsol', 'BP', 'Prio', 'Cepsa', 'Brico Depot', 'Bricomarché', 'Aqui Há Obra', 'Nespresso', 'Apple', 'Samsung', 'Xiaomi', 'Dreame', 'Tapo',
    'Kuantokusta', 'Fnac', 'Bertrand', 'Lojas do Cartão', 'Hipertulipa', 'Dunnes', 'Rituals', 'Pandora', 'Swarovski', 'Gato Preto', 'Cortefiel',
    'El Corte Inglés', 'Mc Donalds', 'Burger King', 'Telepizza', 'Padaria Portuguesa', 'Starbucks', 'Pans & Company', 'Go Natural', 'Celeiro', 'Apolónia'];


  // Tipo de cada loja → serve para sugerir a categoria (ligada às categorias que a pessoa tem na app).
  var TYPE_OF = {
    super: ['Pingo Doce', 'Continente', 'Lidl', 'Aldi', 'Auchan', 'Mercadona', 'Intermarché', 'Minipreço', 'Jumbo', 'Recheio', 'Celeiro', 'Go Natural', 'Apolónia'],
    out: ['Mc Donalds', 'Burger King', 'Telepizza', 'Padaria Portuguesa', 'Starbucks', 'Pans & Company'],
    diy: ['Leroy Merlin', 'Brico Depot', 'Bricomarché', 'Aqui Há Obra', 'Maxmat', 'AKI'],
    furn: ['IKEA', 'Conforama', 'Maisons du Monde', 'Zara Home', 'Action', 'Tiger', 'Flying Tiger', 'Hipertulipa'],
    tech: ['Worten', 'Fnac', 'MediaMarkt', 'Radio Popular', 'Apple', 'Samsung', 'Xiaomi', 'Dreame', 'Tapo', 'Kuantokusta'],
    cloth: ['Zara', 'Springfield', 'Parfois', 'Pull&Bear', 'Bershka', 'Stradivarius', 'Massimo Dutti', 'Mango', 'H&M', 'C&A', 'Primark', 'Kiabi', 'Salsa', 'Tezenis',
      'Calzedonia', 'Intimissimi', 'Cortefiel', 'El Corte Inglés', 'Swarovski', 'Pandora', 'Gato Preto'],
    sport: ['Decathlon', 'Sport Zone', 'Sports Direct', 'Intersport'],
    health: ['Farmácia', 'Wells', 'Sephora', 'Douglas', 'Perfumes & Companhia', 'Rituals'],
    fuel: ['Galp', 'Repsol', 'BP', 'Prio', 'Cepsa'],
    misc: ['Staples', 'Bertrand', 'Lojas do Cartão', 'Nespresso', 'Dunnes']
  };
  // Palavras (sem acentos) que podem aparecer no NOME de uma categoria, por ordem de preferência.
  var CAT_WORDS = {
    super: ['supermerc', 'mercearia', 'alimenta', 'compras', 'dia a dia', 'mercado'],
    out: ['restaur', 'jantar', 'saida', 'fora', 'cafe', 'refei', 'lazer'],
    diy: ['bricol', 'obras', 'ferrament', 'manuten', 'casa', 'mobil', 'decora'],
    furn: ['mobil', 'decora', 'casa', 'bricol'],
    tech: ['eletrodom', 'electrodom', 'tecnolog', 'eletronic', 'casa', 'mobil'],
    cloth: ['roupa', 'vestu', 'calcad', 'moda'],
    sport: ['desporto', 'sport', 'roupa', 'lazer'],
    health: ['saude', 'farmac', 'beleza', 'higiene'],
    fuel: ['combust', 'gasol', 'transporte', 'carro', 'auto', 'viagem'],
    misc: ['outro', 'diverso']
  };
  // Palavras no nome da loja que denunciam o tipo (quando não está na lista acima).
  var NAME_HINTS = [[/farm[aá]cia|parafarm/i, 'health'], [/restaur|pizz|caf[eé]\b|pastelaria|padaria|snack|churrasq|sushi|tasca|cervejaria|bar\b|take.?away/i, 'out'],
    [/supermerc|minimerc|mercearia|hipermerc|talho|peixaria|frutaria/i, 'super'], [/combust|posto|gasolin/i, 'fuel'], [/m[oó]veis|mobili[aá]rio|decora/i, 'furn'],
    [/bricol|ferragens|constru/i, 'diy'], [/inform[aá]tica|eletr[oó]nic|telem[oó]ve/i, 'tech'], [/moda|cal[cç]ado|sapat|boutique/i, 'cloth']];

  function typeOf(store, text) {
    var n = norm(store || ''), k, i;
    for (k in TYPE_OF) for (i = 0; i < TYPE_OF[k].length; i++) if (norm(TYPE_OF[k][i]) === n) return k;
    for (i = 0; i < NAME_HINTS.length; i++) if (NAME_HINTS[i][0].test(store || '') || NAME_HINTS[i][0].test(String(text || '').split('\n').slice(0, 4).join(' '))) return NAME_HINTS[i][1];
    return '';
  }
  /** Escolhe, entre as categorias da pessoa, a que melhor corresponde ao tipo da loja (ou '' se nenhuma). */
  function suggestCategory(store, text, cats) {
    var t = typeOf(store, text), words = CAT_WORDS[t] || [], i, j;
    for (i = 0; i < words.length; i++) for (j = 0; j < cats.length; j++) if (norm(cats[j]).indexOf(norm(words[i]).replace(/ /g, '')) >= 0) return cats[j];
    return '';
  }

  function lev(a, b) {
    var m = a.length, n = b.length, i, j, p = [], c;
    for (j = 0; j <= n; j++) p[j] = j;
    for (i = 1; i <= m; i++) {
      var prev = p[0]; p[0] = i;
      for (j = 1; j <= n; j++) {
        c = p[j];
        p[j] = Math.min(p[j] + 1, p[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = c;
      }
    }
    return p[n];
  }
  function norm(s) { return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9&]/g, ''); }

  function nifOk(s) {
    if (!/^\d{9}$/.test(s) || '123568 9'.replace(' ', '').indexOf(s[0]) < 0) return false;
    var sum = 0;
    for (var i = 0; i < 8; i++) sum += Number(s[i]) * (9 - i);
    return (11 - (sum % 11)) % 10 === Number(s[8]);
  }

  function findNif(lines) {
    var labelled = /\b(nif|nipc|contribuinte|if|n\.?\s?contr)\b/i, pass, i, m, w;
    for (pass = 0; pass < 2; pass++) {
      for (i = 0; i < lines.length; i++) {
        if (/^\W*cliente\s*[:\-]|\bn\.?i\.?f\.?\s*(do\s*)?cliente|consumidor final|adquirente/i.test(lines[i])) return null;    // o NIF que vem depois disto é o de quem compra
        if (pass === 0 && !labelled.test(lines[i])) continue;
        var runs = lines[i].replace(/(\d)\s(?=\d{3}\b)/g, '$1').match(/\d{9,}/g) || [];
        for (m = 0; m < runs.length; m++) for (w = 0; w + 9 <= runs[m].length; w++) if (nifOk(runs[m].substr(w, 9))) return runs[m].substr(w, 9);
      }
    }
    return null;
  }

  function findDate(text, today) {
    var re = /(?:(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})|(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2}))/g, m, lo = new Date(2020, 0, 1), hi = new Date(today.getTime() + 864e5);
    while ((m = re.exec(text))) {
      var y = +(m[3] || m[4]), mo = +(m[2] || m[5]), d = +(m[1] || m[6]), dt = new Date(y, mo - 1, d);
      if (dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d && dt >= lo && dt <= hi) return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2);
    }
    // «30.12.26 18:42»: ano só com dois algarismos, ao lado da hora ou da palavra «data»
    var ls = text.split('\n');
    for (var i = 0; i < ls.length; i++) {
      m = /(?:^|[^\d.\/-])(\d{1,2})([-\/.])(\d{1,2})\2(\d{2})(?![\d.\/-])/.exec(ls[i]);
      if (!m || !(/\b\d{1,2}[:h]\d{2}\b/.test(ls[i]) || /\bdata\b/i.test(ls[i]))) continue;
      dt = new Date(2000 + +m[4], +m[3] - 1, +m[1]);
      if (dt.getMonth() === +m[3] - 1 && dt.getDate() === +m[1] && dt >= lo && dt <= hi) return dt.getFullYear() + '-' + ('0' + m[3]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    }
    return null;
  }

  /** «27,53», «27.53» ou «1.234,56» → número; qualquer outra coisa → null. Valores negativos são ignorados. */
  function amount(tok) {
    tok = tok.replace(/[€*=]|eur$/ig, '');
    if (/^\d{1,3}(\.\d{3})+,\d{2}$/.test(tok)) return Number(tok.replace(/\./g, '').replace(',', '.'));
    if (/^\d{1,5}[.,]\d{2}$/.test(tok)) return Number(tok.replace(',', '.'));
    return null;
  }
  function amountsIn(line) {
    return line.replace(/[，、]/g, ',').split(/\s+/).map(amount).filter(function (v) { return v != null; });
  }

  function findTotal(lines, items) {
    var c = {}, best = null, top = 0, sum = 0;
    lines.forEach(function (l) {
      if (!/total/i.test(l) || /sub\s*-?\s*total|compras|bonif|n[uú]mero|artigos|desconto|poupan/i.test(l)) return;
      amountsIn(l).forEach(function (v) { c[v] = (c[v] || 0) + 1; });
    });
    Object.keys(c).forEach(function (k) { var v = Number(k); if (c[k] > top || (c[k] === top && v > best)) { top = c[k]; best = v; } });
    if (best != null) return best;
    // Sem «Total» (ex.: «Consulta de conta»): subtotal, pagamentos, «a pagar»…
    (items || []).forEach(function (it) { sum += it.price; });
    sum = Math.round(sum * 100) / 100;
    var inPay = 0, pay = {};
    lines.forEach(function (l) {
      if (/^\W*pagamentos?\b/i.test(l)) inPay = 3;
      var isPay = inPay > 0 || /sub\s*-?\s*total|a pagar|conta extra|numer[aá]rio|multibanco|mbway|cart[aã]o|visa|mastercard|dinheiro/i.test(l);
      if (inPay > 0) inPay--;
      if (!isPay || /troco|iva|incid/i.test(l)) return;
      amountsIn(l).forEach(function (v) { pay[v] = (pay[v] || 0) + 1; });
    });
    var keys = Object.keys(pay).map(Number);
    var match = keys.filter(function (v) { return items && items.length && Math.abs(v - sum) < 0.015; });
    if (match.length) return match[0];
    keys.forEach(function (v) { if (pay[v] > top || (pay[v] === top && v > best)) { top = pay[v]; best = v; } });
    if (best != null) return best;
    return items && items.length ? sum : null;
  }

  var VENUE = /^\W*(bar|restaurante|caf[eé]|pastelaria|snack[- ]?bar|pizzaria|cervejaria|tasca|padaria|esplanada|gelataria|hamburgueria|churrasqueira|marisqueira|taberna)\b/i;

  function findStore(lines) {
    var head = lines.slice(0, 8), toks = [], all = [];
    function addTokens(arr, list) {
      arr.forEach(function (l) {
        var w = l.split(/[\s,;:/()]+/).map(norm).filter(function (x) { return x.length >= 2; });
        w.forEach(function (x, k) { list.push(x); if (k + 1 < w.length) list.push(x + w[k + 1]); });
      });
    }
    addTokens(head, toks); addTokens(lines, all);
    var best = null, bestD = 99;
    CHAINS.forEach(function (ch) {
      var n = norm(ch), limit = n.length >= 8 ? 2 : n.length >= 6 ? 1 : 0;
      toks.forEach(function (w) {          // cabeçalho: tolera 1–2 letras trocadas nas marcas compridas
        if (Math.abs(w.length - n.length) > 2) return;
        var d = (n.length >= 5 && w.indexOf(n) >= 0) ? 0 : lev(w, n);
        if (d <= limit && d < bestD) { best = ch; bestD = d; }
      });
      if (n.length >= 6 && bestD > 0) all.forEach(function (w) { if (w.indexOf(n) >= 0) { best = ch; bestD = 0; } });   // resto do talão: só correspondência exata
    });
    if (best) return best;
    var skip = /fatura|original|duplicado|consulta de conta|nif|contribuinte|cliente|www\.|\.com|\.pt|lda|s\.a\.|sociedade|unipessoal|rua|avenida|av\.|telefone|tel\b|loja|estabelecimento|^\W*\d/i, i, t;
    for (i = 0; i < head.length; i++) {      // «Bar do Lago», «Restaurante X»…: o estabelecimento onde se pagou
      t = cleanTitle(head[i]);
      if (VENUE.test(t) && letters(t) >= 4) return titleCase(t);
    }
    for (i = 0; i < Math.min(lines.length, 6); i++) {
      t = cleanTitle(lines[i]);
      if (letters(t) >= 4 && !skip.test(t)) return titleCase(t);
    }
    return '';
  }
  function cleanTitle(l) {
    var t = l.replace(/[^A-Za-zÀ-ÿ0-9 &'.-]/g, ' ').replace(/\s+/g, ' ').trim();
    return t.replace(/(\s+\d{1,3})+$/, '').trim();   // «BAR DO LAGO 20» → «BAR DO LAGO» (número solto do OCR)
  }

  function titleCase(s) {
    var w = s.split(/(\s+)/), up = 0, all = 0;
    w.forEach(function (t) { if (letters(t) >= 2) { all++; if (t === t.toUpperCase()) up++; } });
    if (!all || up * 2 < all) return s;     // só mexe se a maioria estiver em MAIÚSCULAS
    return w.map(function (t, k) {
      if (letters(t) < 2 || t !== t.toUpperCase()) return t;
      var low = t.toLowerCase();
      return k > 0 && /^(de|do|da|dos|das|e)$/.test(low) ? low : t.charAt(0) + t.slice(1).toLowerCase();
    }).join('');
  }

  /* ---------- artigos ---------- */

  var NOT_ITEM = /bonif|desconto|fidelidade|poupan|cart[aã]o|\biva\b|n[uú]mero|troco|dinheiro|multibanco|mbway|visa|mastercard|pagamento|\bsaldo\b|obrigad|certificado|processado|original|cliente|contribuinte|morada|atcud|^total|sub\s*-?\s*total|a pagar|taxa|incid[eê]ncia|tribut|imposto|\bbase\b|volta|troca|devolu|dev[eé]m|registadora|vendedor|transa[cç][aã]o|www\.|\.com|\.pt\b/i;
  var QTY = /^\s*=?\s*(\d+)\s*[x×*]\s*(?:\d+[.,]\d{2})?\s*(.*)$/i;

  var WEIGHT = /^\W*\d+[.,]\d{1,3}\s*(kg|gr?|lt?)\s*[x×*]/i;

  function cleanName(line) {
    var s = line.replace(/[，、]/g, ',');
    s = s.replace(/[\/_]\s*\w*\d{4,}\w*/g, ' ');
    var toks = s.split(/\s+/).filter(function (t) {
      if (!t) return false;
      if (amount(t) != null) return false;
      if (/^[€*=]+$|^eur$/i.test(t)) return false;
      if (/^\d+([.,]\d+)?%$/.test(t)) return false;
      if (/\d{4,}/.test(t)) return false;
      if (/^\d+[x×*]$|^[x×*]\d+$/i.test(t)) return false;
      return true;
    });
    while (toks.length && (/^\d{1,3}$/.test(toks[0]) || /^[A-Za-z]$/.test(toks[0]))) toks.shift();   // «17» ou «S» à cabeça (quantidade/lixo do OCR)
    while (toks.length && /^[A-Z]$/.test(toks[toks.length - 1])) toks.pop(); // letra do IVA no fim
    s = toks.join(' ').replace(/^[^A-Za-zÀ-ÿ0-9]+|[^A-Za-zÀ-ÿ0-9)]+$/g, '').replace(/\s+/g, ' ').trim();
    return s;
  }
  function letters(s) { return (s.match(/[A-Za-zÀ-ÿ]/g) || []).length; }

  function findItems(lines) {
    // zona dos artigos: depois do cabeçalho «Artigo(s)/Descrição» (ou da linha da data), até ao «Total»
    var start = -1, end = lines.length, i;
    for (i = 0; i < lines.length; i++) if (/^\W*(artigos?|descri[cç][aã]o|designa[cç][aã]o)\b/i.test(lines[i]) || (/descri[cç][aã]o|designa[cç][aã]o/i.test(lines[i]) && /\b(qtd|qt|quant\w*|valor|pre[cç]o|iva)\b/i.test(lines[i]))) { start = i; break; }
    if (start < 0) for (i = 0; i < lines.length; i++) if (/\d{1,2}[-\/.]\d{1,2}[-\/.]\d{4}|\d{4}-\d{2}-\d{2}/.test(lines[i])) { start = i; break; } else if (/^\W*(sub\s*-?\s*)?total\b|a pagar/i.test(lines[i])) break;   // a data pode vir no fim: aí não marca o início
    for (i = start + 1; i < lines.length; i++) if (/^\W*(sub\s*-?\s*)?total\b|a pagar/i.test(lines[i])) { end = i; break; }
    var zone = lines.slice(start + 1, end), items = [], pending = null;

    function hasPrice(l) { return amountsIn(l).length > 0; }
    function priceOf(l) { var a = amountsIn(l); return a.length ? a[a.length - 1] : null; }

    for (i = 0; i < zone.length; i++) {
      var l = zone[i];
      if (!l || NOT_ITEM.test(l)) { continue; }
      var am = amountsIn(l);
      if (WEIGHT.test(l)) {                          // «0,925 kg x 1,24 EUR/kg»: pormenor do artigo de cima (ou o preço dele, se ele não o trazia)
        if (pending && am.length > 1) { items.push({ name: pending, price: am[am.length - 1], qty: 1 }); pending = null; }
        continue;
      }
      var q = QTY.exec(l);
      if (q && pending && am.length > 1) { items.push({ name: pending, price: am[am.length - 1], qty: Number(q[1]) }); pending = null; continue; }
      if (q && items.length) {                       // «4× 3,99 resto do nome» → quantidade do artigo anterior
        var prev = items[items.length - 1]; prev.qty = Number(q[1]);
        var extra = cleanName(q[2] || '');
        if (letters(extra) >= 3) prev.name += ' ' + extra;
        continue;
      }
      var name = cleanName(l), p = priceOf(l), qm = /^\W*(\d{1,3})[,.]00\s+(?=[A-Za-zÀ-ÿ])/.exec(l);   // «3,00 CAFE…» = 3 unidades
      if (p != null) {
        if (letters(name) < 3 && pending) { name = pending; }
        if (letters(name) >= 3) items.push({ name: name, price: p, qty: qm ? Number(qm[1]) : 1 });
        pending = null;
      } else if (letters(name) >= 3) {
        // sem preço: ou é o nome do artigo da linha seguinte (só código + preço), ou continua o anterior
        var nx = zone[i + 1] || '';
        var nxPriceOnly = hasPrice(nx) && !QTY.test(nx) && !NOT_ITEM.test(nx) && letters(cleanName(nx)) < 3;
        if (nxPriceOnly || ((QTY.test(nx) || WEIGHT.test(nx)) && amountsIn(nx).length > 1)) pending = name;
        else if (items.length && !pending) items[items.length - 1].name += ' ' + name;
        else pending = name;
      }
    }
    items.forEach(function (it) { it.name = titleCase(it.name); });
    return items;
  }

  function fmt(v) { return v.toFixed(2).replace('.', ','); }

  function parse(text, opt) {
    opt = opt || {};
    var today = opt.today || new Date();
    // «1, 79» e «77 , 44»: o leitor às vezes separa os cêntimos
    var lines = String(text || '').split('\n').map(function (l) { return l.trim().replace(/(\d)\s?[,，]\s?(\d{2})(?![\d,.])/g, '$1,$2'); }).filter(Boolean);
    var nif = findNif(lines), memo = nif && opt.known ? opt.known[nif] : null;
    var items = findItems(lines);
    var store = (memo && memo.s) || findStore(lines);
    var notes = items.map(function (it) { return (it.qty > 1 ? it.qty + '× ' : '') + it.name + ' — ' + fmt(it.price) + ' €'; }).join('\n');
    return {
      store: store, nif: nif, date: findDate(text, today), total: findTotal(lines, items),
      items: items, notes: notes, category: memo ? memo.c : '', remembered: !!memo
    };
  }

  /** Marca conhecida dentro de uma lista de palavras em maiúsculas («PINGO», «DOCE», «ESTARREJA») ou ''. */
  function chain(ws) {
    var j = '|' + ws.map(norm).join('|') + '|', best = '';
    CHAINS.forEach(function (c) {
      var n = '|' + c.split(/\s+/).map(norm).join('|') + '|', g = '|' + norm(c) + '|';
      if ((j.indexOf(n) >= 0 || (norm(c).length >= 4 && j.indexOf(g) >= 0)) && c.length > best.length) best = c;
    });
    return best;
  }

  root.Fatura = { parse: parse, nifOk: nifOk, suggestCategory: suggestCategory, chain: chain };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Fatura;
})(typeof window !== 'undefined' ? window : globalThis);
