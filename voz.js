/* Percebe uma frase dita ou escrita em português («12 euros e 50 no Continente, ontem, pagou a Susana») e preenche a despesa.
 *   Voz.parse(texto, o) → { value, date, desc, category, payer, owner, level }
 *   o = { today: 'AAAA-MM-DD', cats, pcats, p1, p2, joint, me: nome ou '', mem: Extrato.history(...) }
 *   payer: '' = não foi dito; owner: de quem é o gasto pessoal ('' = da casa). */
(function (root) {
  'use strict';
  function plain(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function low(s) { return plain(s).toLowerCase(); }
  function two(n) { return ('0' + n).slice(-2); }

  /* ---------- números por extenso → algarismos ---------- */
  var U = { zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, catorze: 14, quatorze: 14, quinze: 15,
    dezasseis: 16, dezesseis: 16, dezassete: 17, dezessete: 17, dezoito: 18, dezanove: 19, dezenove: 19 };
  var T = { vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90 };
  var H = { cem: 100, cento: 100, duzentos: 200, duzentas: 200, trezentos: 300, quatrocentos: 400, quinhentos: 500, seiscentos: 600, setecentos: 700, oitocentos: 800, novecentos: 900 };
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function digits(text) {
    var tk = text.split(/(\s+|[,;.!?]+(?=\s|$))/), out = [], i = 0;
    function word(k) { return k < tk.length ? low(tk[k]) : ''; }
    function next(k) { return /^\s+$/.test(tk[k + 1] || '') ? k + 2 : -1; }
    while (i < tk.length) {
      var k = i, tot = 0, cur = 0, room = 1000, seen = 0, end = i, w = word(k);
      while (k >= 0 && k < tk.length) {
        w = word(k);
        if (w === 'e' && seen) { k = next(k); if (k < 0) break; w = word(k); if (!has(U, w) && !has(T, w) && !has(H, w)) break; }
        if (has(H, w) && room > 100) { cur += H[w]; room = 100; }
        else if (has(T, w) && room > 10) { cur += T[w]; room = 10; }
        else if (has(U, w) && U[w] < room && (room > 10 || U[w] < 10) && (room !== 10 || U[w] > 0)) { cur += U[w]; room = 1; }
        else if (w === 'mil' && !tot) { tot = (cur || 1) * 1000; cur = 0; room = 1000; }
        else break;
        seen++; end = k; k = next(k);
      }
      if (seen && !(seen === 1 && /^(um|uma)$/.test(word(i)) && !/^(euros?|centimos?|€)/.test(word(next(i)) || ''))) { out.push(String(tot + cur)); i = end + 1; }
      else { out.push(tk[i]); i++; }
    }
    return out.join('');
  }

  /* ---------- valor ---------- */
  var N = '(\\d{1,3}(?:[. ]\\d{3})+(?:,\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)', EU = '\\s*(?:€|euros?\\b|eur\\b|paus\\b)';
  function num(s) {
    s = s.replace(/ /g, '');
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '');
    return Number(s.replace(',', '.'));
  }
  function money(t) {
    var P = [
      [new RegExp(N + EU + '\\s*(?:e|com)?\\s*(\\d{1,2})(?:\\s*(?:c[eê]ntimos?|cents?)\\b|(?=\\s*(?:$|[,;.]|n[oa]s?\\b|em\\b|de\\b|d[oa]s?\\b|por\\b|pag|ontem|hoje|para\\b|com\\b|a\\b)))', 'i'), function (m) { return num(m[1]) + Number(m[2]) / 100; }],
      [new RegExp(N + EU + '\\s*e\\s*mei[oa]\\b', 'i'), function (m) { return num(m[1]) + 0.5; }],
      [new RegExp(N + EU, 'i'), function (m) { return num(m[1]); }],
      [new RegExp('€\\s*' + N, 'i'), function (m) { return num(m[1]); }],
      [/(\d{1,2})\s*(?:c[eê]ntimos?|cents?)\b/i, function (m) { return Number(m[1]) / 100; }],
      [/\b(\d{1,4})(?:\s+e\s+|\s*vírgula\s*|\s*:\s*|\s*h\s*)(\d{2})\b/i, function (m) { return Number(m[1]) + Number(m[2]) / 100; }],   // «12 e 50», e as horas que o reconhecimento inventa («12:50»)
      [/\b(\d{1,3})\s+e\s+meio\b/i, function (m) { return Number(m[1]) + 0.5; }],
      [/(?:^|[^\d\/.-])(\d+[.,]\d{2})(?![\d\/])/, function (m) { return num(m[1]); }],
      [new RegExp('\\b(?:gast\\S+|pagu\\S+|pag\\S+|por|cust\\S+|fo[ir]\\S*|valor(?:\\s+de)?)\\s+' + N + '(?![\\d\\/])', 'i'), function (m) { return num(m[1]); }],
      [new RegExp('(?:^|\\s)' + N + '(?=\\s|$|[,;])', 'i'), function (m) { return num(m[1]); }]
    ];
    for (var i = 0; i < P.length; i++) {
      var m = P[i][0].exec(t);
      if (m) { var v = Math.round(P[i][1](m) * 100) / 100; if (v > 0 && v < 1e6) return { v: v, rest: t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length) }; }
    }
    return { v: null, rest: t };
  }

  /* ---------- data ---------- */
  var MES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  var DIA = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
  function when(t, today) {
    var b = new Date(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8)), p = low(t), m, d = null;
    function back(n) { return new Date(b.getFullYear(), b.getMonth(), b.getDate() - n); }
    function past(y, mo, dd, fixed) { var x = new Date(y, mo, dd); if (x.getMonth() !== ((mo % 12) + 12) % 12 || x.getDate() !== dd) return null; return !fixed && x > b ? new Date(y - 1, mo, dd) : x; }
    if ((m = /\b(anteontem|antes de ontem)\b/.exec(p))) d = back(2);
    else if ((m = /\bontem( (a|de) (noite|manha|tarde))?\b/.exec(p))) d = back(1);
    else if ((m = /\b(hoje|agora mesmo|esta (manha|tarde|noite))\b/.exec(p))) d = b;
    else if ((m = /\bha (\d{1,2}) dias?( atras)?\b/.exec(p))) d = back(+m[1]);
    else if ((m = new RegExp('\\b(?:n?o? ?dia )?(\\d{1,2}) de (' + MES.join('|') + ')(?: de (\\d{4}))?\\b').exec(p))) d = past(m[3] ? +m[3] : b.getFullYear(), MES.indexOf(m[2]), +m[1], !!m[3]);
    else if ((m = /\b(?:no )?dia (\d{1,2})[\/-](\d{1,2})\b|\b(\d{1,2})\/(\d{1,2})\b/.exec(p))) d = past(b.getFullYear(), +(m[2] || m[4]) - 1, +(m[1] || m[3]));
    else if ((m = /\b(?:no )?dia (\d{1,2})\b/.exec(p))) { d = new Date(b.getFullYear(), b.getMonth(), +m[1]); if (d > b) d = new Date(b.getFullYear(), b.getMonth() - 1, +m[1]); if (d.getDate() !== +m[1]) d = null; }
    else if ((m = /\b(?:n[oa]s? |esta |este )?(?:(domingo|sabado)|(segunda|terca|quarta|quinta|sexta)(?:[- ]feira)?)(?: passad[oa])?\b/.exec(p)) && (m[1] || /feira|^n[ao] |^esta |passada/.test(m[0]))) {
      var n = (b.getDay() - DIA.indexOf(m[1] || m[2]) + 7) % 7; d = back(n || 7);
    }
    if (!m || !d) return { d: today, said: false, rest: t };
    return { d: d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()), said: true, rest: t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length) };   // sem acentos o comprimento é o mesmo (texto em NFC)
  }

  /* ---------- quem pagou / de quem é ---------- */
  function people(t, o) {
    var payer = '', owner = '', first = function (n) { return low(n).split(' ')[0]; };
    function cut(re) { var p = low(t), m = re.exec(p); if (!m) return false; t = t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length); return true; }
    if (cut(/\b(?:(?:pag[oau]\w*|foi|saiu|sai) )?(?:(?:com|pela|da|na|de|a) )*(?:conta|cartao)(?: (?:da|de))? (?:conjunt[ao]|comum|d[oe]s dois|da casa)\b/)) payer = o.joint;
    [o.p1, o.p2].forEach(function (n) {
      var f = first(n), A = '(?:a |o )?' + f;
      if (cut(new RegExp('\\b(?:e )?(?:(?:gasto|despesa) (?:pessoal )?d[ao] ' + f + '|(?:so|apenas) (?:d[ao]|para [ao]) ' + f + '|pessoal d[ao] ' + f + ')\\b'))) owner = n;
      if (cut(new RegExp('\\b(?:e )?(?:(?:foi )?' + A + ' (?:que |quem )?(?:pagou|comprou|gastou)|pagou ' + A + '|quem pagou foi ' + A + '|pag[oa]s? (?:pel[ao]|por) ' + f + '|(?:d[oa]|com o) (?:bolso|cartao|conta) d[ao] ' + f + ')\\b'))) payer = n;
    });
    if (o.me) {
      if (cut(/\b(?:e )?(?:(?:fui )?eu (?:que |quem )?paguei|paguei eu|quem pagou fui eu|pag[oa]s? por mim|do meu bolso|(?:com |d)?[oa]? ?(?:meu cartao|minha conta))\b/)) payer = o.me;
      if (cut(/\b(?:e )?(?:(?:gasto|despesa) (?:pessoal|minha|meu)|(?:e )?(?:so|apenas) (?:meu|minha|para mim)|e pessoal|pessoal)\b/) && !owner) owner = o.me;
    }
    cut(/\b(?:e )?(?:(?:para )?dividir|a meias|para os dois|(?:gasto|despesa) da casa)\b/);
    return { payer: payer, owner: owner, rest: t };
  }

  /* ---------- categoria ---------- */
  var THINGS = [
    [/\b(luz|eletricidade|electricidade)\b/, ['eletric', 'luz', 'energia', 'contas']], [/\b(conta|fatura|factura) d[ae] agua\b|^agua$/, ['agua', 'contas']], [/\bgas\b/, ['gas', 'energia', 'contas']],
    [/\b(internet|telemovel|telemoveis|televisao por cabo|net)\b/, ['internet', 'telecom', 'comunica', 'telemov', 'contas']], [/\bcondominio\b/, ['condom', 'contas']], [/\bseguros?\b/, ['seguro']],
    [/\b(prestacao|credito habitacao|renda)\b/, ['presta', 'renda', 'habita', 'credito', 'casa']],
    [/\b(gasolina|gasoleo|combustivel|diesel|portage\w*|estacionamento|parque|taxi|uber|comboio|autocarro|bilhete de|oficina|revisao do carro|pneus?)\b/, ['combust', 'transport', 'carro', 'auto', 'viage']],
    [/\b(almoc\w*|jant\w*|lanch\w*|cafes?|pequeno.almoco|restaurante|pizz\w*|sushi|hamburguer\w*|cervejas?|copos|gelados?|francesinhas?|tasca|bar|pastelaria|takeaway|take away)\b/, ['restaur', 'jantar', 'saida', 'fora', 'refei', 'cafe', 'lazer']],
    [/\b(cinema|concerto|teatro|museu|bilhetes?|discoteca|festa|jogo)\b/, ['lazer', 'saida', 'entret', 'cultura']],
    [/\b(pao|leite|fruta|legumes|carne|peixe|frango|ovos|arroz|massa|mercearias?|supermercado|compras|detergente|papel higienico|iogurtes?|queijo|agua|vinho)\b/, ['supermerc', 'mercearia', 'alimenta', 'compras']],
    [/\b(frigorifico|maquina de \w+|micro-?ondas|forno|aspirador|televisao|tv|placa|exaustor|torradeira|ferro de engomar)\b/, ['eletrodom', 'electrodom', 'tecnolog', 'casa']],
    [/\b(sofa|cama|colchao|mesa|cadeiras?|estante|armario|candeeiro|tapete|cortinas?|movel|moveis|comoda|espelho)\b/, ['mobil', 'decora', 'casa']],
    [/\b(tinta|berbequim|parafusos|ferramentas?|tomadas?|lampadas?|chaves)\b/, ['bricol', 'obras', 'ferrament', 'manuten', 'casa']],
    [/\b(roupa|camis\w+|calcas|sapatos|sapatilhas|tenis|casaco|vestido|meias)\b/, ['roupa', 'vestu', 'calcad']],
    [/\b(farmacia|medicamentos?|remedios?|consulta|medico|dentista|cabeleireir\w|barbeiro|oculos)\b/, ['saude', 'farmac', 'beleza', 'cuidado']],
    [/\b(prendas?|presentes?|flores)\b/, ['presente', 'prenda']], [/\b(netflix|spotify|subscricao|assinatura|hbo|disney)\b/, ['subscri', 'assinat', 'streaming', 'lazer']]
  ];
  function category(desc, all, cats) {
    var p = low(desc), i, j, k;
    for (k = 0; k < cats.length; k++) if (new RegExp('(^|[^a-z])' + low(cats[k]).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z])').test(low(all)) && !/^outros?$/.test(low(cats[k]))) return { c: cats[k], level: 'sure' };
    var mem = root.Extrato && desc ? root.Extrato.predict(desc, all.mem || { ent: [], heads: {} }, { cats: cats }) : null;
    return { mem: mem, thing: (function () {
      for (i = 0; i < THINGS.length; i++) if (THINGS[i][0].test(p)) for (j = 0; j < THINGS[i][1].length; j++) for (k = 0; k < cats.length; k++) if (new RegExp('(^|[^a-z])' + THINGS[i][1][j]).test(low(cats[k]))) return cats[k];
      return '';
    })() };
  }

  /* ---------- descrição ---------- */
  var LEAD = /^(?:(?:ok|olha|entao|e|eh|foi|foram|fui|fomos|ai|aqui|veio|hoje|gast\w+|compr(?:ei|ou|amos|aram|ar)|pagu?\w*|cust\w+|adiciona\w*|acrescenta\w*|regist\w+|lanca\w*|mete\w*|poe|insere|nova|uma|um|despesa|gasto|valor|total|eu|nos|a gente|em|de|do|da|dos|das|no|na|nos|nas|num|numa|ao|a|o|os|as|com|para|pra|por|mais|tipo|que|ali|la|ca)\b[\s,.:;-]*)+/;
  var TRAIL = /(?:[\s,.:;-]+(?:e|em|de|do|da|no|na|por|com|foi|foram|custou|custaram|gastei|gastamos|paguei|pagamos|pago|a|o|euros?|para|que|valor|total))+[\s,.:;-]*$/;
  function describe(t) {
    t = t.replace(/\s+/g, ' ').replace(/\s+([,;.])/g, '$1').replace(/([,;.])[,;.\s]*(?=[,;.]|$)/g, '$1').trim();
    var p = low(t), m;
    if ((m = LEAD.exec(p))) { t = t.slice(m[0].length); p = p.slice(m[0].length); }
    if ((m = TRAIL.exec(p))) { t = t.slice(0, m.index); }
    return t.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '').replace(/\s*[,;]\s*/g, ', ');
  }

  function parse(text, o) {
    var t = digits(String(text || '').normalize('NFC').replace(/[«»"“”]/g, ' ').replace(/\s+/g, ' ').trim());
    var w = when(t, o.today), who = people(w.rest, o), m = money(who.rest), refund = /\b(reembols\w*|devoluc\w*|devolver\w*)\b/.test(low(t));
    var d = describe(m.rest.replace(/(^|\s)(fui|fomos)(?=\s+(ao?s?|no|na|comprar|jantar)\b)/gi, ' ')), ws = root.Extrato ? root.Extrato.words(d) : [], ch = root.Fatura ? root.Fatura.chain(ws) : '';
    var said = String(text), s2 = new String(said); s2.mem = o.mem;
    var cats = who.owner && o.pcats.length ? o.pcats : o.cats.concat(o.pcats);
    var g = category(d, s2, cats), c = g.c || '', level = g.level || '';
    if (!c && g.mem && g.mem.c && g.mem.level === 'sure') { c = g.mem.c; level = 'sure'; }
    if (!c && ch && g.mem && g.mem.c) { c = g.mem.c; level = g.mem.level; }
    if (!c && g.thing) { c = g.thing; level = 'type'; }
    if (!c && g.mem && g.mem.c) { c = g.mem.c; level = g.mem.level; }
    if (ch) {   // «pão no Pingo Doce» → «Pingo Doce · pão»
      var re = new RegExp('(?:^|[\\s,]+)(?:(?:n[oa]s?|d[oa]s?|em|de|ao?) )?' + ch.split(/\s+/).map(function (x) { return low(x).replace(/[^a-z0-9]/g, '.?'); }).join('[ -]?') + '(?=$|[\\s,.])'), mm = re.exec(low(d));
      if (mm) d = describe(d.slice(0, mm.index) + ' ' + d.slice(mm.index + mm[0].length));
      d = d && low(d) !== low(ch) ? ch + ' · ' + d : ch;
    }
    if (d) d = d.charAt(0).toUpperCase() + d.slice(1);
    var pers = who.owner || (c && o.pcats.indexOf(c) >= 0 && o.cats.indexOf(c) < 0 ? (who.payer && who.payer !== o.joint ? who.payer : o.me || o.p1) : '');
    return { value: m.v === null ? null : (refund ? -m.v : m.v), date: w.d, dateSaid: w.said, desc: d.slice(0, 200), category: c, payer: who.payer, owner: pers, level: level };
  }
  root.Voz = { parse: parse, digits: digits };
})(window);
