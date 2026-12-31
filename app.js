/* Despesas da casa – app (interface). Os cálculos estão em calc.js. */
(function () {
  'use strict';

  var STORE = 'despesas.cfg.v1';       // ligação (não mudar: os telemóveis já ligados continuam ligados)
  var CACHE = 'despesas.cache.v1';     // últimos dados, para abrir já com números
  var UIKEY = 'despesas.ui.v1';        // aspeto (tema, cor)
  var BGKEY = 'despesas.bg.v1';        // foto de fundo escolhida neste telemóvel
  var URL_OK = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
  var MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  var MS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  var ACCENTS = [
    { id: 'navy', n: 'Azul-marinho', l: '#1f3864', d: '#7fa6e8' },
    { id: 'blue', n: 'Azul', l: '#1d5fbf', d: '#8ab4f8' },
    { id: 'teal', n: 'Turquesa', l: '#0b7a75', d: '#5fd0c8' },
    { id: 'green', n: 'Verde', l: '#2e7d32', d: '#7ed08a' },
    { id: 'violet', n: 'Violeta', l: '#6d3fd0', d: '#b79cff' },
    { id: 'rose', n: 'Rosa', l: '#be185d', d: '#f58ab6' },
    { id: 'orange', n: 'Laranja', l: '#b45309', d: '#f2a65a' }
  ];

  var SERVER = '';    // endereço do servidor para quem entra com palavra-passe; vazio = a app pergunta-o (ou vem no link de entrada)
  var SRVKEY = 'despesas.srv.v1';      // último endereço usado neste telemóvel (não é o código)
  var CFG = null;     // ligação: { u: endereço do servidor, t: código }
  var conf = null;    // configuração da folha (categorias, pessoas, quotas…)
  var bud = {};       // orçamento e poupança (folha «Orçamento»)
  var st = {
    all: [], exp: [], pexp: [], tr: [], loaded: false, legacy: false, serverV: 0, fetchedAt: 0, loadErr: '', tab: 'add',
    dash: { year: null, month: 0, scope: 'house', by: 'group', evo: null, slots: {}, tableA: false, tableE: false, allCats: false, pmTable: false },
    list: { q: '', year: 'all', month: 0, cat: '', payer: '', kind: '', limit: 40 },
    debt: { year: null }
  };
  var ui = { theme: 'auto', accent: 'navy', me: '', mode: 'pro' };   // mode: 'lite' (simples) | 'pro' (completo), só neste telemóvel   // me: 'p1' | 'p2' (só neste telemóvel)
  var busy = false;

  /* ====================== utilitários ====================== */

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }

  function h(tag, a) {
    var el = document.createElement(tag);
    if (a) Object.keys(a).forEach(function (k) {
      var v = a[k];
      if (v == null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.indexOf('on') === 0) el.addEventListener(k.slice(2), v);
      else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { append(el, x); }); return; }
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }

  var nf2 = new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });
  var nf0 = new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 0, useGrouping: 'always' });
  var nf1 = new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  function z(v) { return Math.abs(v) < 0.005 ? 0 : v; }
  // Arredonda «meio cêntimo para cima» sem erros de vírgula flutuante (368,075 → 368,08, nos dois sinais).
  function rnd(v, k) { return (v < 0 ? -1 : 1) * Math.round((Math.abs(v) + 1e-9) * k) / k; }
  function money(v) { return nf2.format(z(rnd(v, 100))) + '\u00a0€'; }
  function money0(v) { var r = rnd(v, 1); return nf0.format(r === 0 ? 0 : r) + '\u00a0€'; }
  function pct(v) { return Math.round(v * 100) + '%'; }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function parseNum(s) {
    s = String(s).replace(/[\s€]/g, '');
    if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
    return parseFloat(s);
  }
  function numStr(v) { return String(v).replace('.', ','); }
  function todayStr() {
    var n = new Date();
    return n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0');
  }
  function fmtDate(d) {
    if (!d) return 'sem data';
    var y = +d.slice(0, 4), m = +d.slice(5, 7), day = +d.slice(8, 10);
    return day + ' ' + MS[m - 1] + (y !== new Date().getFullYear() ? ' ' + y : '');
  }
  function errMsg(e) { return (e && e.message ? String(e.message) : 'Algo correu mal. Tenta outra vez.').replace(/^Error:\s*/, ''); }
  function lsGet(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function orig(e) { return { d: e.d, c: e.c, s: e.s, v: e.v, p: e.p, h: e.h, x: e.x, n: e.n }; }
  function origT(t) { return { d: t.d, f: t.f, t: t.t, v: t.v, n: t.n }; }
  function same(a, b) { return Calc.same(a, b); }
  function otherOf(n) { return same(n, conf.p1) ? conf.p2 : conf.p1; }
  function payerName(e) { return e.p || conf.joint; }
  /** Gastos pessoais disponíveis: servidor na versão 5 e categorias pessoais definidas. */
  function personalOn() { return !!(conf && conf.pcats && conf.pcats.length && st.serverV >= 5); }
  function isPers(cat) { return !!(conf && conf.pcats && conf.pcats.indexOf(cat) >= 0); }
  function myName() { return ui.me === 'p2' ? conf.p2 : conf.p1; }
  function personName(k) { return k === 2 ? conf.p2 : conf.p1; }
  /* Pré-visualização: ?ver=facil|simples|completo mostra essa versão sem a gravar neste telemóvel. */
  var PV = { facil: 'easy', simples: 'lite', completo: 'pro' }, preview = '';
  try { preview = PV[(new URLSearchParams(location.search).get('ver') || '').toLowerCase()] || ''; } catch (e) { preview = ''; }
  function curMode() { return preview || ui.mode; }
  function easy() { return curMode() === 'easy'; }
  function lite() { return curMode() === 'lite' || curMode() === 'easy'; }   // o modo fácil é um simples ainda mais reduzido

  /** Só há teclado «de verdade» (rato/teclado físico) no computador; no telemóvel o foco automático abria o teclado do ecrã. */
  function hasKeyboard() { try { return window.matchMedia('(hover: hover) and (pointer: fine)').matches; } catch (e) { return false; } }

  var toastTimer;
  function toast(msg, o) {
    o = o || {};
    var t = $('#toast');
    t.textContent = '';
    t.append(h('span', { text: msg }));
    if (o.action) t.append(h('button', { type: 'button', text: o.action.label, onclick: function () { clearTimeout(toastTimer); t.className = ''; o.action.fn(); } }));
    t.className = (o.err ? 'err ' : '') + 'show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = o.err ? 'err' : ''; }, o.action ? 7000 : (o.err ? 5200 : 3500));
  }


  // O som dos avisos é o das notificações do telemóvel (escolhido no Android). Limpa o que a versão antiga guardava.
  try { localStorage.removeItem('despesas.snd.v1'); } catch (e) {}

  /* ====================== avisos no telemóvel (push) ====================== */
  /* A folha «toca» no telemóvel da outra pessoa quando adicionas uma despesa; o service worker
   * (sw.js) vai buscar o texto e mostra a notificação, mesmo com a app fechada. */
  var PUSHKEY = 'despesas.push.v1';      // { on: true, at: hora da última sincronização }
  function pushSupported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
  function isIOS() { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function isStandalone() { return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
  function b64uBytes(str) {
    var p = (str + '===='.slice(str.length % 4 || 4)).replace(/-/g, '+').replace(/_/g, '/'), raw = atob(p), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function sameBytes(buf, bytes) {
    if (!buf) return false;
    var a = new Uint8Array(buf); if (a.length !== bytes.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== bytes[i]) return false;
    return true;
  }
  /** O service worker não vê o localStorage: guardamos lá (IndexedDB) o que ele precisa para ir buscar o texto do aviso. */
  function pushStore(obj) {
    return new Promise(function (res, rej) {
      var q = indexedDB.open('despesas-push', 1);
      q.onupgradeneeded = function () { q.result.createObjectStore('kv'); };
      q.onerror = function () { rej(q.error); };
      q.onsuccess = function () {
        var t = q.result.transaction('kv', 'readwrite'); t.objectStore('kv').put(obj, 'cfg');
        t.oncomplete = function () { res(); }; t.onerror = function () { rej(t.error); };
      };
    });
  }
  /** Garante a subscrição neste telemóvel e regista-a na folha. Devolve uma promessa. */
  function pushRegister(key) {
    return navigator.serviceWorker.ready.then(function (reg) {
      var bytes = b64uBytes(key);
      return reg.pushManager.getSubscription().then(function (sub) {
        if (sub && sub.options && !sameBytes(sub.options.applicationServerKey, bytes)) return sub.unsubscribe().then(function () { return null; });
        return sub;
      }).then(function (sub) {
        return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
      });
    }).then(function (sub) {
      return api('pushSubscribe', [ui.me, sub.endpoint]).then(function (r) {
        return pushStore({ u: CFG.u, t: CFG.t, me: ui.me, after: (r && r.lastId) || 0 }).then(function () { lsSet(PUSHKEY, { on: true, at: Date.now() }); return sub; });
      });
    });
  }
  function pushEnable() {
    if (!ui.me) return Promise.reject(new Error('Primeiro diz de quem é este telemóvel (em «Este telemóvel é de»).'));
    return Notification.requestPermission().then(function (perm) {
      if (perm !== 'granted') throw new Error('Sem permissão. Nas definições do browser, permite as notificações deste site e tenta outra vez.');
      return api('pushInfo');
    }).then(function (info) {
      if (!info || !info.key) throw new Error('Falta ligar os avisos na folha: no Apps Script, escolhe a função setupPush e carrega em Executar.');
      return pushRegister(info.key);
    });
  }
  function pushDisable() {
    return navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      lsSet(PUSHKEY, { on: false });
      if (!sub) return null;
      var ep = sub.endpoint;
      return sub.unsubscribe().then(function () { return api('pushUnsubscribe', [ep]).catch(function () {}); });
    });
  }
  /** Ao abrir a app: se os avisos estão ligados, confirma que a folha tem o endereço certo deste telemóvel (no máximo de 12 em 12 horas). */
  function pushSync() {
    var p = lsGet(PUSHKEY);
    if (!pushSupported() || !p || !p.on || !ui.me || st.serverV < 6 || Notification.permission !== 'granted') return;
    if (Date.now() - (p.at || 0) < 12 * 3600 * 1000) return;
    api('pushInfo').then(function (info) { if (info && info.key) return pushRegister(info.key); }).catch(function () {});
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', function (ev) {
    if (ev.data && ev.data.type === 'push' && CFG && st.loaded) refresh();   // chegou um aviso: vai ver o que mudou
  });

  function pushResync() { var pp = lsGet(PUSHKEY); if (pp && pp.on) { pp.at = 0; lsSet(PUSHKEY, pp); pushSync(); } }

  function pushCard() {
    var msg = h('div', { class: 'hint', role: 'status' }), err = h('div', { class: 'err-inline' });
    var box = h('div', { class: 'card stack' });
    var sayErr = function (e) { err.textContent = (e && e.message) || 'Não consegui.'; };
    var draw = function () {
      box.textContent = ''; err.textContent = ''; msg.textContent = '';
      box.append(cardHead('Avisos no telemóvel', 'Quando o outro adiciona uma despesa, aparece uma notificação aqui, mesmo com a app fechada.'));
      if (!pushSupported()) {
        box.append(h('div', { class: 'muted', text: isIOS() ? 'No iPhone, os avisos só funcionam com a app instalada: no Safari toca em Partilhar › «Adicionar ao ecrã principal» e abre a app pelo ícone novo.' : 'Este browser não suporta avisos. Abre a app no Chrome.' }));
        return;
      }
      if (st.serverV < 6) { box.append(h('div', { class: 'muted', text: 'Falta atualizar o código da folha de cálculo (versão 6). Depois disso, volta aqui.' })); return; }
      var on = !!(lsGet(PUSHKEY) || {}).on && Notification.permission === 'granted';
      if (isIOS() && !isStandalone()) box.append(h('div', { class: 'hint', text: 'No iPhone, abre a app pelo ícone no ecrã principal (Safari › Partilhar › Adicionar ao ecrã principal). No Safari normal os avisos não funcionam.' }));
      if (Notification.permission === 'denied') box.append(h('div', { class: 'hint', text: 'As notificações estão bloqueadas para este site. Permite-as nas definições do browser e volta aqui.' }));
      if (on) {
        box.append(h('div', null, h('strong', { text: 'Avisos ligados ✓' }), h('div', { class: 'muted', text: 'Este telemóvel recebe um aviso quando o outro adiciona uma despesa.' })));
        var test = h('button', { type: 'button', class: 'primary', style: 'margin-top:0', text: 'Enviar um aviso de teste' });
        test.addEventListener('click', function () {
          err.textContent = ''; msg.textContent = 'A enviar…'; test.disabled = true;
          api('pushTest', [ui.me]).then(function (r) {
            test.disabled = false;
            if (r && r.sent > 0) msg.textContent = 'Enviado ✓ Deve aparecer uma notificação dentro de segundos.';
            else { msg.textContent = ''; err.textContent = 'O serviço de notificações recusou o aviso (código ' + ((r && r.codes && r.codes.join(', ')) || '—') + '). Tenta «Desligar» e «Ativar» outra vez.'; }
          }, function (e) { test.disabled = false; msg.textContent = ''; sayErr(e); });
        });
        var off = h('button', { type: 'button', class: 'ghost danger block', text: 'Desligar os avisos neste telemóvel' });
        off.addEventListener('click', function () { pushDisable().then(function () { toast('Avisos desligados'); draw(); }, sayErr); });
        box.append(test,
          h('div', { class: 'hint' }, h('b', { text: 'Mudar o toque: ' }), 'o toque das notificações escolhe-se no Android, não na app. Quando chegar um aviso, mantém-no premido, toca em «Definições» (ou na roda dentada) e escolhe «Som». Fica guardado para os próximos.'),
          off);
      } else {
        var go = h('button', { type: 'button', class: 'primary', style: 'margin-top:0', text: 'Ativar avisos neste telemóvel' });
        go.addEventListener('click', function () {
          err.textContent = ''; go.disabled = true;
          pushEnable().then(function () { toast('Avisos ativados ✓'); draw(); }, function (e) { go.disabled = false; sayErr(e); });
        });
        box.append(go);
      }
      box.append(msg, err);
    };
    draw();
    return box;
  }

  /** Despesas que apareceram desde os últimos dados e que não vieram deste telemóvel. */
  var seen = null, ownUntil = 0, notifiedAt = 0, pushChecked = false;
  function rowKey(e) { return JSON.stringify(orig(e)); }
  function trackNew(all, fromCache) {
    var cnt = {}, total = all.length;
    all.forEach(function (e) { var k = rowKey(e); cnt[k] = (cnt[k] || 0) + 1; });
    var fresh = [];
    if (seen && !fromCache && Date.now() > ownUntil && total > seen.total) {
      var c2 = Object.assign({}, seen.cnt);
      all.forEach(function (e) { var k = rowKey(e); if (c2[k] > 0) c2[k]--; else fresh.push(e); });
    }
    seen = { cnt: cnt, total: total };
    if (!fresh.length) return;
    fresh.sort(function (a, b) { return b.r - a.r; });
    var msg = fresh.length === 1 ? 'Despesa nova · ' + fresh[0].c + ' · ' + money(fresh[0].v) : fresh.length + ' despesas novas';
    notifiedAt = Date.now(); toast(msg);
  }

  /* ====================== servidor ====================== */

  function api(fn, args) {
    return fetch(CFG.u, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // sem «preflight» CORS
      body: JSON.stringify({ token: CFG.t, fn: fn, args: args || [] })
    }).then(function (r) { return r.json(); }, function () {
      var ne = new Error('Sem ligação ao servidor. Tens internet?'); ne.net = true; throw ne;
    }).then(function (r) {
      if (r && r.ok) return r.v;
      var e = new Error((r && r.error) || 'Erro do servidor.'); e.code = r && r.code; throw e;
    });
  }
  function call(fn, args, ok, fail) {
    ownUntil = Date.now() + 20000;   // o que este telemóvel grava não conta como «novo» para o aviso
    api(fn, args).then(ok, function (e) {
      if (e && e.code === 'AUTH') { showSetup('Este aparelho foi desligado. Entra outra vez com o teu nome e palavra-passe, ou pede um link novo.'); return; }
      (fail || handleErr)(e);
    });
  }
  function handleErr(e) {
    toast(errMsg(e), { err: true });
    if (e && e.code === 'CONFLICT') {
      var top = sheetStack[sheetStack.length - 1];
      if (top && (top.kind === 'edit' || top.kind === 'transfer')) closeSheet();
      refresh();
    }
  }

  /* ====================== dados ====================== */

  function applyData(d, fromCache) {
    conf = d.cfg; bud = d.bud || {};
    st.all = Calc.prep(d.exp);
    trackNew(st.all, fromCache);
    st.exp = Calc.houseOf(st.all, conf);        // despesas da casa (Painel, Dívidas, orçamento)
    st.pexp = Calc.personalOf(st.all, conf);    // gastos pessoais (cada um os seus)
    st.tr = d.tr.slice();
    st.loaded = true; st.legacy = false; st.serverV = d.v || 3; st.loadErr = '';
    if (!fromCache) { st.fetchedAt = Date.now(); lsSet(CACHE, d); if (!pushChecked) { pushChecked = true; pushSync(); } }
    if (!fromCache) deviceSync();
    hideBanner();
    fillDatalist();
    renderAll();
  }

  function refresh(manual) {
    var btn = $('#refresh');
    btn.classList.add('spin');
    return api('getAll').then(function (d) {
      btn.classList.remove('spin');
      applyData(d);
      if (manual && Date.now() - notifiedAt > 1500) toast('Atualizado ✓');
    }, function (e) {
      btn.classList.remove('spin');
      if (e && e.code === 'AUTH') { showSetup('Este aparelho foi desligado. Entra outra vez com o teu nome e palavra-passe, ou pede um link novo.'); return; }
      if (e && /desconhecido/i.test(e.message || '')) return legacyInit();
      st.loadErr = errMsg(e);
      if (manual || !st.loaded) toast(errMsg(e), { err: true });
      else showBanner('Sem ligação: estás a ver os últimos dados guardados neste telemóvel.');
      renderAll();
    });
  }

  // Servidor antigo (sem getAll): só dá para adicionar despesas até ser atualizado.
  function legacyInit() {
    return api('getInit').then(function (c) {
      conf = c; bud = {}; st.legacy = true; st.loaded = false;
      showBanner('O servidor (Code.gs) ainda é a versão antiga. Podes adicionar despesas, mas o painel, as dívidas e a edição só aparecem depois de o atualizares (ver Definições).');
      renderAll();
    }, function (e) {
      st.loadErr = errMsg(e); toast(errMsg(e), { err: true }); renderAll();
    });
  }

  function showBanner(msg) { var b = $('#banner'); b.textContent = msg; b.hidden = false; }
  function hideBanner() { $('#banner').hidden = true; }

  /* ====================== ligar / desligar ====================== */

  function showSetup(msg) {
    CFG = null; lsDel(STORE); lsDel(CACHE);
    conf = null; bud = {}; st.loaded = false; st.all = []; st.exp = []; st.pexp = []; st.tr = [];
    $('#app').hidden = true; $('#nav').hidden = true; $('#setup').hidden = false;
    document.body.classList.add('setup-mode');
    var known = SERVER || lsGet(SRVKEY) || '';
    $('#sUrl').value = known; $('#sUrlBox').hidden = !!known;
    $('#sPass').value = ''; $('#sTok').value = '';
    $('#sErr').textContent = msg || '';
  }
  function showApp() {
    $('#setup').hidden = true; $('#app').hidden = false; $('#nav').hidden = false;
    document.body.classList.remove('setup-mode');
  }
  var byCode = false;
  function setupMode(code) {
    byCode = code;
    $('#sLogin').hidden = code; $('#sCode').hidden = !code;
    $('#sTitle').textContent = code ? 'Ligar com o código de acesso' : 'Entrar'; $('#sBtn').textContent = code ? 'Ligar' : 'Entrar';
    $('#sSwap').textContent = code ? 'Entrar com nome e palavra-passe' : 'Ainda não tenho palavra-passe: usar o código de acesso';
    if (code) $('#sUrlBox').hidden = !!SERVER; else $('#sUrlBox').hidden = !!$('#sUrl').value;
    $('#sErr').textContent = '';
  }
  $('#sSwap').addEventListener('click', function () { setupMode(!byCode); });

  /** A palavra-passe não sai do telemóvel: vai para o servidor uma chave derivada dela (PBKDF2). */
  function passKey(who, pass) {
    var enc = new TextEncoder(), hex = function (b) { return Array.prototype.map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); };
    return crypto.subtle.importKey('raw', enc.encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveBits']).then(function (k) {
      return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('despesas-da-casa|' + who), iterations: 310000 }, k, 256);
    }).then(hex);
  }
  function foldName(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase(); }
  /** Servidor v9: cada aparelho troca o código original por um só dele, sem ninguém ter de fazer nada. O novo só fica depois de provado. */
  var devDone = false;
  function deviceSync() {
    if (devDone || !CFG || st.serverV < 9) return;
    var tag = (ui.me || '') + '|' + devName();
    if (CFG.id && CFG.dn === tag) { devDone = true; return; }
    devDone = true;
    var old = CFG;
    api('device', [{ who: ui.me || '', dev: devName() }]).then(function (r) {
      if (CFG !== old) return;
      if (!r.t) { CFG = Object.assign({}, old, { id: r.id, dn: tag }); lsSet(STORE, CFG); return; }
      return fetch(old.u, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token: r.t, fn: 'loginInfo', args: [] }) }).then(function (x) { return x.json(); }).then(function (x) {
        if (!(x && x.ok) || CFG !== old) return;
        CFG = { u: old.u, t: r.t, id: r.id, dn: tag }; lsSet(STORE, CFG); pushResync();
      });
    }).catch(function () {});   // sem rede: fica tudo como estava e tenta na próxima abertura
  }
  function devName() {
    var m = /\(([^)]*)\)/.exec(navigator.userAgent) || ['', ''], a = /Android [\d.]+; ([^;)]+)/.exec(m[1]);
    return a && a[1].length > 1 ? a[1] : /Android/.test(m[1]) ? 'Android' : /iPhone|iPad/.test(m[1]) ? 'iPhone ou iPad' : /Windows/.test(m[1]) ? 'Windows' : /Mac/.test(m[1]) ? 'Mac' : 'Outro';
  }

  $('#sf').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var u = $('#sUrl').value.trim(), t = $('#sTok').value.trim(), name = $('#sName').value.trim(), pass = $('#sPass').value, btn = $('#sBtn');
    var err = function (m) { $('#sErr').textContent = m; };
    if (!URL_OK.test(u)) { $('#sUrlBox').hidden = false; err('O endereço tem de começar por https://script.google.com/macros/s/ e acabar em /exec.'); return; }
    if (byCode && !t) { err('Cola o código de acesso.'); return; }
    if (!byCode && (!name || !pass)) { err('Escreve o teu nome e a palavra-passe.'); return; }
    err(''); btn.disabled = true; btn.textContent = byCode ? 'A ligar…' : 'A entrar…';
    function reset() { btn.disabled = false; btn.textContent = byCode ? 'Ligar' : 'Entrar'; }
    CFG = { u: u, t: t };
    var step = byCode ? Promise.resolve() : passKey(foldName(name), pass).then(function (k) { return api('login', [{ name: name, key: k, dev: devName() }]); }).then(function (r) {
      CFG = { u: u, t: r.t }; ui.me = r.who; lsSet(UIKEY, ui);
    });
    step.then(function () { return api('getAll'); }).then(function (d) {
      lsSet(STORE, CFG); lsSet(SRVKEY, u); reset(); $('#sPass').value = '';
      showApp(); addSig = ''; applyData(d); showTab('add'); pushResync();
    }, function (e) {
      if (byCode && e && /desconhecido/i.test(e.message || '')) {
        lsSet(STORE, CFG); reset(); showApp(); legacyInit().then(function () { showTab('add'); });
        return;
      }
      reset(); CFG = null;
      if (e && e.net) $('#sUrlBox').hidden = !!SERVER;
      err(e && e.code === 'AUTH' ? (byCode ? 'Código de acesso inválido.' : 'O servidor ainda não tem o login (falta a versão 8). Usa o código de acesso.') : errMsg(e));
    });
  });

  /** Definições: criar/mudar a palavra-passe, link de entrada (sem código) e telemóveis que entraram com ela. */
  function loginCard() {
    var card = h('div', { class: 'card stack' }, cardHead('Palavras-passe e aparelhos', 'Entrar noutro telemóvel ou computador e ver quem está ligado'));
    if (st.serverV < 8) { card.append(h('div', { class: 'muted', text: 'Precisa do código da folha na versão 8.' })); return card; }
    var info = h('div', { class: 'hint', role: 'status', text: 'A ver…' }), list = h('div'), err = h('div', { class: 'err-inline', role: 'alert' });
    var who = segCtl('lg', [conf.p1, conf.p2], myName(), function () { draw(); });
    var user = h('input', { type: 'text', autocomplete: 'username', hidden: true, 'aria-hidden': 'true', tabIndex: -1 });
    var p1 = h('input', { type: 'password', autocomplete: 'new-password', maxLength: 100, 'aria-label': 'Palavra-passe nova', placeholder: 'Palavra-passe nova (8 ou mais letras)' });
    var p2 = h('input', { type: 'password', autocomplete: 'new-password', maxLength: 100, 'aria-label': 'Repete a palavra-passe', placeholder: 'Repete a palavra-passe' });
    var save = h('button', { type: 'submit', class: 'ghost block', text: 'Guardar palavra-passe' }), cur = null;
    function w() { return same(who.get(), conf.p2) ? 'p2' : 'p1'; }
    function draw(d) {
      cur = d || cur; user.value = who.get();
      if (!cur) return;
      info.textContent = cur[w()] ? who.get() + ' já tem palavra-passe. Podes mudá-la aqui.' : who.get() + ' ainda não tem palavra-passe.';
      list.textContent = '';
      if (cur.sessions.length) list.append(h('div', { class: 'lbl', text: st.serverV >= 9 ? 'Aparelhos ligados' : 'Quem entrou com palavra-passe' }));
      if (st.serverV < 9) list.append(h('div', { class: 'hint', text: 'Os telemóveis ligados pelo link antigo só aparecem aqui com o código da folha na versão 9.' }));
      var day = function (t) { var dt = new Date(t); return fmtDate(dt.getFullYear() + '-' + p2n(dt.getMonth() + 1) + '-' + p2n(dt.getDate())); };
      cur.sessions.forEach(function (x) {
        var mine = cur.cur && x.id === cur.cur, name = x.who === 'p2' ? conf.p2 : x.who === 'p1' ? conf.p1 : 'Por identificar';
        list.append(h('div', { class: 'xrow', style: 'cursor:default;align-items:center' }, h('span', { class: 'xl' }, h('span', { class: 'xt', text: name + ' · ' + (x.dev || 'aparelho') }), h('span', { class: 'xs', text: mine ? 'este aparelho' : (x.seen ? 'usado pela última vez a ' + day(x.seen) : 'desde ' + day(x.at)) })),
          mine ? null : confirmBtn('Desligar', 'Confirmar', function () { call('dropSession', [x.id], function (r) { draw(r); toast('Desligado ✓'); }); }, 'ghost sm danger')));
      });
    }
    function p2n(n) { return ('0' + n).slice(-2); }
    var form = h('form', { novalidate: true, class: 'stack' }, user, p1, p2, err, save);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (p1.value.length < 8) { err.textContent = 'Usa pelo menos 8 letras ou algarismos.'; return; }
      if (p1.value !== p2.value) { err.textContent = 'As duas não são iguais.'; return; }
      err.textContent = ''; save.disabled = true; save.textContent = 'A guardar…';
      var end = function () { save.disabled = false; save.textContent = 'Guardar palavra-passe'; };
      passKey(foldName(who.get()), p1.value).then(function (k) {
        call('setPassword', [w(), k], function (r) { end(); p1.value = p2.value = ''; draw(r); toast('Palavra-passe guardada ✓'); }, function (e) { end(); err.textContent = errMsg(e); });
      }, function (e) { end(); err.textContent = errMsg(e); });
    });
    card.append(h('div', null, h('div', { class: 'lbl', style: 'margin-top:0', text: 'Palavra-passe de' }), who.el), info, form, list);
    if (!SERVER) card.append(
      h('div', { class: 'hint', text: 'Para entrar noutro sítio, abre lá este link e escreve o nome e a palavra-passe. O link não leva o código de acesso.' }),
      h('button', { type: 'button', class: 'ghost block', text: 'Partilhar link de entrada', onclick: function () {
        var link = location.origin + location.pathname + '#u=' + encodeURIComponent(CFG.u);
        if (navigator.share) navigator.share({ title: 'Despesas da casa', url: link }).catch(function () {}); else navigator.clipboard.writeText(link).then(function () { toast('Link copiado ✓'); }, function () { err.textContent = link; });
      } }));
    api('loginInfo').then(draw, function (e) { info.textContent = errMsg(e); });
    return card;
  }

  /* ====================== separadores ====================== */

  function showTab(name) {
    st.tab = name;
    $$('#nav button').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.tab === name)); });
    $$('.tab').forEach(function (s) { s.classList.toggle('active', s.id === 'tab-' + name); });
    renderTab(name);
    window.scrollTo(0, 0);
  }
  function renderTab(name) {
    ({ add: renderAdd, dash: renderDash, debt: renderDebt, list: renderList, set: renderSet })[name]();
  }
  function renderAll() {
    renderTab(st.tab);
    var top = sheetStack[sheetStack.length - 1];
    if (top && top.kind === 'list') showSheet(true);
  }
  $$('#nav button').forEach(function (b) { b.addEventListener('click', function () { if (sheetStack.length) closeAllSheets(); showTab(b.dataset.tab); }); });
  $('#refresh').addEventListener('click', function () { refresh(true); });

  function placeholder(text) {
    return h('div', { class: 'card' }, h('p', { class: 'muted', style: 'margin:0', text: text }));
  }
  function guard(root) { // devolve true se ainda não dá para mostrar os dados
    root.textContent = '';
    if (st.legacy) { root.append(placeholder('Esta secção precisa do servidor atualizado. Em Definições está o que fazer (é uma vez só).')); return true; }
    if (!st.loaded) {
      root.append(h('div', { class: 'card' }, h('p', { class: 'muted', style: 'margin:0', text: st.loadErr || 'A carregar…' }),
        st.loadErr ? h('button', { class: 'ghost block', type: 'button', text: 'Tentar outra vez', onclick: function () { refresh(true); } }) : null));
      return true;
    }
    return false;
  }

  /* ====================== gaveta (editar, listas) ====================== */

  var sheetStack = [];
  var lastFocus = null;

  function pushSheet(s) {
    var panel = $('#sheet .panel');
    if (sheetStack.length) sheetStack[sheetStack.length - 1].scroll = panel.scrollTop;
    else lastFocus = document.activeElement;
    sheetStack.push(s);
    try { history.pushState({ sheet: sheetStack.length }, ''); } catch (e) {}
    showSheet();
  }
  function showSheet(keepScroll) {
    var s = sheetStack[sheetStack.length - 1];
    if (!s) return;
    var panel = $('#sheet .panel'), body = $('#sheetBody');
    var y = keepScroll ? panel.scrollTop : (s.scroll || 0);
    $('#sheetTitle').textContent = typeof s.title === 'function' ? s.title() : s.title;
    body.textContent = '';
    s.render(body);
    $('#sheet').hidden = false;
    document.body.classList.add('noscroll');
    panel.scrollTop = y;
    if (!keepScroll) panel.focus({ preventScroll: true });
  }
  // Fecha gavetas até ficarem `depth` abertas (o botão «voltar» do telemóvel também passa por aqui).
  function syncSheets(depth) {
    if (sheetStack.length <= depth) return;
    while (sheetStack.length > depth) sheetStack.pop();
    if (sheetStack.length) showSheet();
    else {
      $('#sheet').hidden = true; document.body.classList.remove('noscroll');
      if (lastFocus && lastFocus.focus) try { lastFocus.focus({ preventScroll: true }); } catch (e) {}
    }
  }
  function closeSheet() {
    if (!sheetStack.length) return;
    if (history.state && history.state.sheet) history.back(); else syncSheets(sheetStack.length - 1);
  }
  function closeAllSheets() {
    var n = sheetStack.length;
    if (!n) return;
    if (history.state && history.state.sheet) history.go(-n); else syncSheets(0);
  }
  window.addEventListener('popstate', function () { syncSheets((history.state && history.state.sheet) || 0); });
  $('#sheetClose').addEventListener('click', closeSheet);
  $('#sheetBackdrop').addEventListener('click', closeSheet);
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && sheetStack.length) closeSheet(); });

  /* ====================== controlos de formulário ====================== */

  var uid = 0;

  function segCtl(name, options, selected, onChange) {
    var el = h('div', { class: 'seg' });
    options.forEach(function (o) {
      var i = h('input', { type: 'radio', name: name, value: o, checked: o === selected });
      i.addEventListener('change', function () { if (onChange) onChange(o); });
      el.append(h('label', null, i, h('span', { text: o })));
    });
    return {
      el: el,
      get: function () { var c = el.querySelector('input:checked'); return c ? c.value : ''; },
      set: function (v) { $$('input', el).forEach(function (i) { i.checked = (i.value === v); }); }
    };
  }
  function selectCtl(id, items, first, current) {
    var s = h('select', { id: id });
    s.append(h('option', { value: '', text: first }));
    items.forEach(function (t) { s.append(h('option', { value: t, text: t })); });
    if (current && items.indexOf(current) < 0) s.append(h('option', { value: current, text: current }));
    s.value = current || '';
    return s;
  }

  /* ====================== LER TALÃO ====================== */

  // Memória local: NIF da loja → nome e categoria usados da última vez (só neste telemóvel).
  var FAT_KEY = 'despesas.fat.v1';
  function factMem() { try { return JSON.parse(localStorage.getItem(FAT_KEY)) || {}; } catch (e) { return {}; } }
  function factRemember(nif, store, cat) {
    if (!nif || !store) return;
    try { var m = factMem(); m[nif] = { s: store, c: cat }; localStorage.setItem(FAT_KEY, JSON.stringify(m)); } catch (e) {}
  }
  /** Câmara dentro da app: mostra o vídeo, tira uma fotografia só para a memória e devolve-a (nada vai para a galeria).
   *  Resolve com um Blob, com 'gallery' (a pessoa preferiu escolher um ficheiro) ou com null (cancelou). Rejeita se não houver câmara/permissão. */
  function cameraShot() {
    return new Promise(function (resolve, reject) {
      var md = navigator.mediaDevices;
      if (!md || !md.getUserMedia) { reject(new Error('sem câmara')); return; }
      md.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false }).then(function (stream) {
        var video = h('video', { class: 'camv', autoplay: true, muted: true, playsInline: true });
        video.setAttribute('playsinline', ''); video.muted = true; video.srcObject = stream;
        var done = false;
        function end(v) {
          if (done) return; done = true;
          stream.getTracks().forEach(function (t) { t.stop(); });
          document.removeEventListener('keydown', onKey);
          ov.remove(); resolve(v);
        }
        function onKey(ev) { if (ev.key === 'Escape') end(null); }
        var shot = h('button', { type: 'button', class: 'camshot', 'aria-label': 'Tirar fotografia' });
        var ov = h('div', { class: 'camov', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Câmara' },
          video,
          h('div', { class: 'camhint', text: 'Põe o talão direito e bem iluminado. A foto não fica guardada.' }),
          h('div', { class: 'cambar' },
            h('button', { type: 'button', class: 'camlink', text: 'Cancelar', onclick: function () { end(null); } }),
            shot,
            h('button', { type: 'button', class: 'camlink', text: 'Galeria', onclick: function () { end('gallery'); } })));
        // Foto «a sério» da câmara (focagem e resolução totais), que também não vai para a galeria; se o telemóvel não suportar, usa uma imagem do vídeo.
        var track = stream.getVideoTracks()[0], still = null;
        try { if (window.ImageCapture && track) still = new ImageCapture(track); } catch (e) { still = null; }
        try { if (track && track.applyConstraints) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () {}); } catch (e) {}
        function fromVideo() {
          var w = video.videoWidth, hh = video.videoHeight;
          if (!w || !hh) { shot.disabled = false; return; }
          var c = document.createElement('canvas'); c.width = w; c.height = hh;
          c.getContext('2d').drawImage(video, 0, 0, w, hh);
          c.toBlob(function (b) { c.width = c.height = 1; end(b || null); }, 'image/jpeg', 0.92);
        }
        shot.addEventListener('click', function () {
          shot.disabled = true;
          if (still && still.takePhoto) still.takePhoto().then(function (b) { if (b && b.size) end(b); else fromVideo(); }, fromVideo);
          else fromVideo();
        });
        document.addEventListener('keydown', onKey);
        document.body.append(ov);
        var pl = video.play(); if (pl && pl.catch) pl.catch(function () {});
      }, reject);
    });
  }
  var jsLoad = {};
  function js(src) {
    return jsLoad[src] = jsLoad[src] || new Promise(function (res, rej) {
      var el = document.createElement('script');
      el.src = src; el.onload = res;
      el.onerror = function () { delete jsLoad[src]; el.remove(); rej(new Error('Não consegui carregar esta parte da app (sem rede?).')); };
      document.head.appendChild(el);
    });
  }
  function scanSupported() { return typeof WebAssembly === 'object' && !!document.createElement('canvas').getContext; }
  function loadScan() { return Promise.all([js('ocr.js'), js('fatura.js'), js('extrato.js'), js('talao.js')]); }

  /* ====================== voz ======================
   * O telemóvel passa a voz a texto e a app percebe a frase (voz.js). O texto fica à vista e pode ser corrigido. */
  var VOZKEY = 'despesas.voz.v1';
  function voiceBox(onResult) {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition, rec = null, on = false, heard = '';
    var ic = h('span'); ic.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
    var lab = h('span', { text: 'Dizer despesa' });
    var btn = h('button', { type: 'button', class: 'ghost scanbtn voicebtn' }, ic, lab);
    var txt = h('textarea', { rows: 2, autocomplete: 'off', maxLength: 300, 'aria-label': 'Frase da despesa', placeholder: 'ex.: 12 euros e 50 no Continente, ontem, paguei eu' });
    var msg = h('div', { class: 'hint', role: 'status' });
    var go = h('button', { type: 'button', class: 'ghost sm', text: 'Preencher', onclick: function () { understand(txt.value); } });
    var box = h('div', { class: 'scanbox voicebox', hidden: true }, txt, h('div', { class: 'vrow' }, msg, go));
    function say(t, bad) { msg.textContent = t; box.classList.toggle('err', !!bad); }
    function live(v) { on = v; btn.classList.toggle('on', v); btn.setAttribute('aria-pressed', String(v)); lab.textContent = v ? 'A ouvir… (parar)' : 'Dizer despesa'; }
    function understand(t) {
      t = String(t || '').trim();
      if (!t) { say('Não ouvi nada. Tenta outra vez ou escreve a frase.', true); return; }
      Promise.all([js('fatura.js'), js('extrato.js'), js('voz.js')]).then(function () {
        var miss = onResult(Voz.parse(t, { today: todayStr(), cats: conf.cats, pcats: personalOn() ? conf.pcats : [], p1: conf.p1, p2: conf.p2, joint: conf.joint, me: ui.me ? myName() : '', mem: Extrato.history(st.all) }));
        say(miss.length ? 'Preenchi o que percebi. Falta ' + miss.join(' e ') + '.' : 'Preenchido. Confirma e guarda.');
      }).catch(function (e) { say(errMsg(e), true); });
    }
    function typed(m) { box.hidden = false; say(m); txt.focus(); }
    function start() {
      box.hidden = false; txt.value = ''; heard = '';
      rec = new SR(); rec.lang = 'pt-PT'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
      var failed = '';
      rec.onresult = function (ev) { var t = ''; for (var i = 0; i < ev.results.length; i++) t += ev.results[i][0].transcript; heard = t; txt.value = t; };
      rec.onerror = function (ev) { failed = ev.error || 'erro'; };
      rec.onend = function () {
        live(false); rec = null;
        if (heard) return understand(heard);
        if (failed === 'not-allowed' || failed === 'service-not-allowed') typed('Sem acesso ao microfone. Dá essa permissão nas definições do Chrome, ou usa o microfone do teclado aqui.');
        else if (failed === 'network') typed('O reconhecimento de voz precisa de internet. Podes usar o microfone do teclado aqui.');
        else if (failed === 'aborted') say('');
        else say('Não ouvi nada. Carrega e fala logo a seguir.', true);
      };
      // Se o telemóvel conseguir transcrever sozinho, o som não sai daqui.
      var ready = Promise.resolve();
      if (SR.available && 'processLocally' in rec) ready = Promise.race([
        SR.available({ langs: ['pt-PT'], processLocally: true }).then(function (a) { if (a === 'available' && rec) rec.processLocally = true; }, function () {}),
        new Promise(function (r) { setTimeout(r, 400); })]);
      ready.then(function () { if (!rec) return; try { rec.start(); live(true); say('Diz o valor, onde foi e, se quiseres, quando e quem pagou.'); } catch (e) { rec = null; live(false); typed('Não consegui ligar o microfone. Usa o do teclado aqui.'); } });
    }
    btn.addEventListener('click', function () {
      if (on && rec) { rec.stop(); return; }
      if (!SR) { typed('Este browser não tem reconhecimento de voz. Carrega no microfone do teclado e dita a frase aqui.'); return; }
      if (!lsGet(VOZKEY)) {   // da primeira vez, diz para onde vai o som
        box.hidden = false; say('');
        var ask = h('div', null, h('div', { text: 'Para passar a voz a texto, o Chrome pode enviar o som para a Google. A app não guarda nem envia o som. Se preferires, escreve a frase ou dita-a com o microfone do teclado.' }),
          h('div', { class: 'btn-row' },
            h('button', { type: 'button', class: 'ghost sm', text: 'Prefiro escrever', onclick: function () { ask.remove(); typed('Escreve ou dita com o teclado e carrega em Preencher.'); } }),
            h('button', { type: 'button', class: 'ghost sm', text: 'Usar o microfone', onclick: function () { lsSet(VOZKEY, 1); ask.remove(); start(); } })));
        if (!$('.btn-row', box)) box.insertBefore(ask, box.firstChild);
        return;
      }
      start();
    });
    txt.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); understand(txt.value); } });
    return { btn: btn, box: box };
  }

  /* ====================== importar extrato ======================
   * O ficheiro é lido neste telemóvel (extrato.js). Cada despesa guardada leva nas notas «Banco: …»: é com isso que,
   * no mês seguinte e em qualquer dos telemóveis, a app reconhece a loja e percebe o que já foi lançado. */
  var IGNKEY = 'despesas.ign.v1', SAMEKEY = 'despesas.igual.v1', LASTIMP = 'despesas.imp.v1', imp = null;
  function ignKey(t) { return Extrato.words(t).slice(0, 4).join(' '); }
  function movKey(r) { return [imp.acct, Extrato.label(r.t), r.d, r.v].join('|'); }
  /** Decisões «é a mesma» / «são as duas verdadeiras», para não voltar a perguntar neste telemóvel. */
  function decided(k, set) { var m = lsGet(SAMEKEY) || {}; if (set) { m[k] = Date.now(); var ks = Object.keys(m); if (ks.length > 400) ks.sort(function (a, b) { return m[a] - m[b]; }).slice(0, 100).forEach(function (x) { delete m[x]; }); lsSet(SAMEKEY, m); } return !!m[k]; }

  function openImport(file) {
    imp = { acct: '', file: file || null, res: null, sec: 0, items: [], left: [], busy: false, saving: false, msg: '', bad: false, mask: '', note: '' };
    pushSheet({ kind: 'import', title: 'Conferir extrato', render: function (body) { imp.body = body; if (imp.res && imp.acct) impSync(); drawImport(); } });
    if (file) impRead(file);   // vai lendo enquanto a pessoa diz de quem é a conta
  }
  function impOwner() { return imp.acct === 'p1' ? conf.p1 : imp.acct === 'p2' ? conf.p2 : ''; }
  function acctName(a) { return a === 'p1' ? 'Conta de ' + conf.p1 : a === 'p2' ? 'Conta de ' + conf.p2 : conf.joint; }
  function impCats() { return impOwner() && personalOn() ? conf.cats.concat(conf.pcats) : conf.cats; }

  function impRead(file) {
    if (!file || imp.busy) return;
    var me = imp;
    imp.busy = true; imp.bad = false; imp.mask = ''; imp.msg = 'A ler o extrato…'; drawImport();
    loadFolha().then(function () { return /\.pdf$/i.test(file.name || '') ? null : Extrato.grids(file).catch(function () { return null; }); }).then(function (g) {
      if (g && Folha.looks(g)) {   // não é um extrato: é um ficheiro de despesas exportado
        if (imp === me && sheetStack.length && sheetStack[sheetStack.length - 1].kind === 'import') { imp = null; sheetStack.pop(); sheetStack.push(bringSheet(file)); showSheet(); bringRead(file); }
        return null;
      }
      return Extrato.read(file);
    }).then(function (r) {
      if (!r || imp !== me) return;
      imp.busy = false; imp.msg = ''; imp.res = r; imp.sec = 0; if (imp.acct) impBuild(); drawImport();
    }).catch(function (e) {
      if (imp !== me) return;
      imp.busy = false; imp.bad = true; imp.file = null; imp.msg = errMsg(e); imp.mask = (e && e.mask) || ''; drawImport();
    });
  }

  /** O que já está lançado, incluindo o que este telemóvel ainda tem por enviar. */
  function impKnown() {
    return st.all.concat(qGet().map(function (q) { return { d: q.p.date, c: q.p.category, s: q.p.desc, v: q.p.value, p: q.p.payer || '', h: '', x: '', n: q.p.notes || '', pend: true }; }));
  }
  function impBuild() {
    var rows = imp.res.sections[imp.sec].rows, mem = Extrato.history(st.all), cats = impCats(), names = [conf.p1, conf.p2];
    imp.items = rows.map(function (r) {
      var g = Extrato.predict(r.t, mem, { cats: cats });
      return { r: r, c: g.c, g: g.c, s: g.s, x: g.x, h: g.h, level: g.level, on: true, why: Extrato.skip(r, names), key: ignKey(r.t) };
    });
    impSync();
  }
  function impCompare(owner, items) {
    return Extrato.reconcile(items.map(function (i) { return i.r; }), impKnown(), { payer: owner, joint: conf.joint, cat: function (i) { return items[i].g; }, skip: function (i) { return !!items[i].why; } });
  }
  /** Volta a comparar com o que está na app agora, sem perder o que a pessoa já decidiu aqui. */
  function impSync() {
    var rec = impCompare(impOwner(), imp.items), ign = lsGet(IGNKEY) || {}, count = {};
    imp.items.forEach(function (it, i) {
      var m = rec.rows[i]; it.m = m;
      if (it.sent) { it.kind = 'sent'; return; }
      if (it.force) it.kind = 'new';
      else if (m.st === 'same' || (m.st === 'maybe' && (it.same || decided(movKey(it.r))))) it.kind = 'dup';
      else if (m.st === 'maybe') it.kind = 'maybe';
      else if (!it.want && (it.why || ign[it.key])) it.kind = 'skip';
      else it.kind = 'new';
    });
    var twinKey = function (it) { return Extrato.words(it.r.t).slice(0, 2).join(' ') + '|' + it.r.d + '|' + it.r.v; };
    imp.items.forEach(function (it) { var k = twinKey(it); count[k] = (count[k] || 0) + 1; });
    imp.items.forEach(function (it) { it.multi = count[twinKey(it)]; });
    var batch = function (e) { return e.s === e.c + ' · ' + MONTHS[+e.d.slice(5, 7) - 1]; };
    imp.left = rec.left.filter(function (x) { return !x.e.pend && !batch(x.e); });
    // a conta escolhida será a certa? vê se o extrato encaixa muito melhor noutra
    imp.other = '';
    var hits = function (r) { return r.rows.filter(function (m) { return m.st === 'same'; }).length; }, mine = hits(rec), best = mine + 2;
    ['joint', 'p1', 'p2'].forEach(function (a) { if (a === imp.acct) return; var n = hits(impCompare(a === 'joint' ? '' : conf[a], imp.items)); if (n > best) { best = n; imp.other = a; imp.otherN = n; } });
  }
  function impPayload(it) {
    var me = impOwner(), pers = me && isPers(it.c) && conf.cats.indexOf(it.c) < 0;
    return {
      date: it.r.d, value: Math.round(-it.r.v * 100) / 100, desc: (it.s || '').trim() || it.c, category: it.c, payer: me,
      split: pers ? (same(me, conf.p1) ? conf.splitP1 : conf.splitP2) : (it.x || ''), room: !pers && it.h && conf.rooms.indexOf(it.h) >= 0 ? it.h : '',
      notes: Extrato.noteFor(it.r.t)
    };
  }

  /** Um lado da comparação: valor, dia, nome e conta. */
  function sideBox(title, v, d, name, sub, btn) {
    return h('div', { class: 'side' }, h('div', { class: 'lbl', text: title }), h('b', { text: money(v) }), h('div', { class: 'sd', text: fmtDate(d) }), h('div', { class: 'sn', text: name }), sub ? h('div', { class: 'xs', text: sub }) : null, btn || null);
  }
  function sideExp(title, e, btn) { return sideBox(title, e.v, e.d, e.s, e.c + ' · ' + (e.p || conf.joint) + (e.pend ? ' · por enviar' : Extrato.noteOf(e) ? ' · veio de um extrato' : ''), btn); }
  function sidesOf(it) {
    var g = h('div', { class: 'sides' }, sideBox('No banco', -it.r.v, it.r.d, Extrato.label(it.r.t), acctName(imp.acct)));
    var c = h('div', { class: 'sidecol' }); it.m.es.forEach(function (e, i) { c.append(sideExp(it.m.es.length > 1 ? 'Na app (' + (i + 1) + ')' : 'Na app', e)); }); g.append(c);
    return g;
  }

  function drawImport() {
    var body = imp.body;
    if (!body || !body.isConnected) return;
    body.textContent = '';

    /* ---- 1. de quem é a conta ---- */
    if (!imp.acct) {
      var ask = h('div', { class: 'card stack' }, h('div', { class: 'card-t', text: 'De quem é a conta deste extrato?' }));
      if (imp.file) ask.append(h('div', { class: 'hint', style: 'margin:0', text: 'Recebi «' + imp.file.name + '». Ainda não foi lançado nada.' }));
      var meK = ui.me === 'p2' ? 'p2' : 'p1', otK = meK === 'p1' ? 'p2' : 'p1';
      [['joint', 'Nossa', conf.joint], [meK, ui.me ? 'Minha' : 'De ' + conf[meK], 'Conta de ' + conf[meK]], [otK, 'De ' + conf[otK], 'Conta de ' + conf[otK]]].forEach(function (o) {
        ask.append(h('button', { type: 'button', class: 'ghost block acctbtn', 'data-acct': o[0], onclick: function () { imp.acct = o[0]; if (imp.res) impBuild(); drawImport(); } }, h('strong', { text: o[1] }), h('span', { class: 'xs', text: o[2] })));
      });
      if (imp.bad) ask.append(h('div', { class: 'err-inline', role: 'alert', text: imp.msg }));
      body.append(ask);
      return;
    }

    var top = h('div', { class: 'card stack' }, h('div', { class: 'acctline' }, h('strong', { text: acctName(imp.acct) }),
      h('button', { type: 'button', class: 'link', text: 'Mudar', disabled: imp.saving, onclick: function () { imp.acct = ''; imp.items = []; drawImport(); } })));
    body.append(top);

    /* ---- 2. ficheiro ---- */
    if (!imp.res) {
      var fi = h('input', { type: 'file', hidden: true, accept: '.pdf,.xlsx,.csv,.txt,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv', 'aria-label': 'Ficheiro do extrato' });
      fi.addEventListener('change', function () { impRead(fi.files && fi.files[0]); });
      top.append(
        h('div', { class: 'hint', text: impOwner() ? 'O que lançares fica pago por ' + impOwner() + ', como pessoal ou da casa.' : 'O que lançares fica pago pela conta conjunta.' }),
        h('button', { type: 'button', class: 'primary', disabled: imp.busy, text: imp.busy ? 'A ler…' : 'Escolher ficheiro (PDF ou Excel)', onclick: function () { fi.click(); } }), fi,
        imp.msg ? h('div', { class: imp.bad ? 'err-inline' : 'hint', role: 'status', text: imp.msg }) : null,
        h('div', { class: 'hint', text: 'O extrato é lido neste telemóvel e não é guardado nem enviado. Nada é lançado sem carregares em «Guardar».' }));
      if (imp.mask) top.append(h('details', null, h('summary', { text: 'Ajudar a corrigir' }),
        h('div', { class: 'hint', text: 'Isto mostra só o desenho do ficheiro, com letras trocadas por x e algarismos por 9. Podes copiar e enviar ao Claude.' }),
        h('pre', { class: 'maskpre', text: imp.mask }),
        h('button', { type: 'button', class: 'ghost sm', text: 'Copiar', onclick: function () { navigator.clipboard.writeText(imp.mask).then(function () { toast('Copiado ✓'); }, function () {}); } })));
      return;
    }

    /* ---- 3. conferir ---- */
    var sec = imp.res.sections[imp.sec], n = { 'new': [], dup: [], maybe: [], skip: [], sent: [] };
    imp.items.forEach(function (it) { n[it.kind].push(it); });
    if (imp.res.sections.length > 1) {
      var ss = h('select', { 'aria-label': 'Conta dentro do extrato' });
      imp.res.sections.forEach(function (x, i) { ss.append(h('option', { value: String(i), text: (x.name || 'Conta ' + (i + 1)) + ' · ' + x.rows.length + ' movimentos' })); });
      ss.value = String(imp.sec);
      ss.addEventListener('change', function () { imp.sec = +ss.value; impBuild(); drawImport(); });
      top.append(h('div', null, h('div', { class: 'lbl', text: 'O extrato tem várias contas' }), ss));
    }
    var ds = sec.rows.map(function (r) { return r.l; }).sort(), twins = imp.left.filter(function (x) { return x.twin && !decided('par|' + pairKey(x)); }), alone = imp.left.filter(function (x) { return twins.indexOf(x) < 0; });
    function pairKey(x) { return [x.e.d, x.e.s, x.e.v, x.twin.d, x.twin.s].join('|'); }
    var stat = function (k, t, cls) { return h('div', { class: 'stat' + (cls && k ? ' ' + cls : '') }, h('b', { text: String(k) }), h('span', { text: t })); };
    top.append(h('div', null,
      h('div', { class: 'card-sub', text: (imp.res.bank ? imp.res.bank + ' · ' : '') + fmtDate(ds[0]) + ' a ' + fmtDate(ds[ds.length - 1]) + ' · ' + sec.rows.length + ' movimentos' }),
      h('div', { class: 'stats' }, stat(n.dup.length + n.sent.length, 'já na app'), stat(n.maybe.length + twins.length, 'para decidires', 'warn'), stat(n['new'].length, 'novas'), stat(n.skip.length, 'de fora')),
      h('div', { class: sec.ok === false ? 'err-inline' : 'hint', text: sec.ok ? '✓ Os valores lidos batem certo com o saldo do banco.' : sec.ok === false ? 'Atenção: os valores lidos não batem certo com o saldo do banco. Confere-os antes de guardar.' : 'O ficheiro não traz o saldo, por isso não deu para conferir os valores.' })));
    if (imp.note) body.append(h('div', { class: 'banner', role: 'status', text: imp.note }));
    if (imp.other) body.append(h('div', { class: 'banner' }, h('div', { text: 'Este extrato parece ser de outra conta: ' + imp.otherN + ' movimentos encaixam em «' + acctName(imp.other) + '».' }),
      h('button', { type: 'button', class: 'link', text: 'Mudar para ' + acctName(imp.other), onclick: function () { imp.acct = imp.other; impBuild(); drawImport(); } })));
    var bw = impBatchWarn(n['new']);
    if (bw) body.append(h('div', { class: 'banner', text: bw }));

    /* talvez repetidas: banco e app lado a lado */
    if (n.maybe.length) {
      var mc = h('div', { class: 'card', id: 'impMaybe' }, cardHead('Será a mesma? · ' + n.maybe.length, 'Compara as duas. Enquanto não decidires, não é lançada.'));
      n.maybe.forEach(function (it) {
        mc.append(h('div', { class: 'pairbox' }, sidesOf(it), h('div', { class: 'hint', text: 'Dúvida: ' + it.m.why.join('; ') + '.' }),
          h('div', { class: 'btn-row' },
            h('button', { type: 'button', class: 'ghost', text: 'É a mesma', onclick: function () { it.same = true; decided(movKey(it.r), true); impSync(); drawImport(); } }),
            h('button', { type: 'button', class: 'ghost', text: 'São diferentes', onclick: function () { it.force = true; it.on = true; impSync(); drawImport(); } }))));
      });
      body.append(mc);
    }
    /* repetidas dentro da app */
    if (twins.length) {
      var tc = h('div', { class: 'card', id: 'impTwins' }, cardHead('Repetidas na app? · ' + twins.length, 'O banco só tem uma destas (ou nenhuma). Se for a mesma compra, apaga a que está a mais.'));
      twins.forEach(function (x) {
        var inBank = imp.items.some(function (it) { return it.m.es.indexOf(x.twin) >= 0; });
        var del = function (e) { return e.pend ? null : confirmBtn('Apagar esta', 'Confirmar', function () { impDelete(e); }, 'ghost sm danger'); };
        tc.append(h('div', { class: 'pairbox' }, h('div', { class: 'sides' }, sideExp(inBank ? 'Na app · está no banco' : 'Na app (1)', x.twin, del(x.twin)), sideExp(inBank ? 'Na app · não está no banco' : 'Na app (2)', x.e, del(x.e))),
          h('button', { type: 'button', class: 'link', text: 'São duas compras verdadeiras', onclick: function () { decided('par|' + pairKey(x), true); drawImport(); } })));
      });
      body.append(tc);
    }

    /* novas */
    var saveBtn = h('button', { type: 'button', class: 'primary impsave' }), err = h('div', { class: 'err-inline', role: 'alert', text: imp.bad ? imp.msg : '' }), left = h('div', { class: 'hint', role: 'status' });
    function sum() {
      var ok = n['new'].filter(function (it) { return it.on && it.c; }), no = n['new'].filter(function (it) { return it.on && !it.c; }).length, t = [];
      saveBtn.disabled = imp.saving || !ok.length;
      saveBtn.textContent = imp.saving ? 'A guardar…' : ok.length ? 'Guardar ' + ok.length + (ok.length === 1 ? ' despesa · ' : ' despesas · ') + money(ok.reduce(function (a, it) { return a - it.r.v; }, 0)) : 'Nada para guardar';
      if (no) t.push(no === 1 ? '1 sem categoria' : no + ' sem categoria');
      if (n.maybe.length) t.push(n.maybe.length === 1 ? '1 por decidir' : n.maybe.length + ' por decidir');
      left.textContent = t.length ? 'Não são guardadas: ' + t.join(' e ') + '.' : '';
    }
    function row(it) {
      var tick = h('input', { type: 'checkbox', checked: it.on, 'aria-label': 'Lançar ' + it.s }), name = h('input', { type: 'text', class: 'impn', maxLength: 200, 'aria-label': 'Descrição' });
      name.value = it.s; name.addEventListener('input', function () { it.s = name.value; it.touched = true; });
      var sel = h('select', { 'aria-label': 'Categoria de ' + it.s, class: it.c ? '' : 'todo' });
      function group(lbl, list) { var g = h('optgroup', { label: lbl }); list.forEach(function (c) { g.append(h('option', { value: c, text: c })); }); sel.append(g); }
      sel.append(h('option', { value: '', text: 'Escolhe a categoria…' }));
      if (impOwner() && personalOn()) { group('Pessoal', conf.pcats); group('Da casa (pago do bolso)', conf.cats); } else conf.cats.forEach(function (c) { sel.append(h('option', { value: c, text: c })); });
      sel.value = it.c || '';
      var TAG = { sure: '', maybe: 'parecida com outra: confirma', type: 'sugestão: confirma', '': '' };
      var tag = h('span', { class: 'imptag', text: it.c ? TAG[it.level] : '' });
      sel.addEventListener('change', function () {
        it.c = sel.value; it.level = 'sure'; it.touched = true;
        var k = 0;   // a mesma loja, no mesmo extrato, fica logo igual
        if (it.c) n['new'].forEach(function (o) { if (o !== it && !o.touched && o.key === it.key && o.c !== it.c) { o.c = it.c; o.level = 'sure'; k++; } });
        if (k) { toast('Também pus em ' + k + (k === 1 ? ' despesa igual' : ' despesas iguais')); drawImport(); return; }
        sel.className = it.c ? '' : 'todo'; tag.textContent = ''; sum();
      });
      tick.addEventListener('change', function () { it.on = tick.checked; it.off = !it.on; el.classList.toggle('off', !it.on); sum(); });
      var el = h('div', { class: 'improw' + (it.on ? '' : ' off') },
        h('label', { class: 'impc' }, tick), h('div', { class: 'impm' },
          h('div', { class: 'impt' }, name, h('b', { class: it.r.v > 0 ? 'neg' : '', text: money(-it.r.v) })),
          h('div', { class: 'xs', text: fmtDate(it.r.d) + ' · ' + Extrato.label(it.r.t) }), sel, tag,
          it.multi > 1 ? h('span', { class: 'imptag', text: 'O banco tem ' + it.multi + ' iguais neste dia: são compras separadas.' }) : null,
          it.force ? h('button', { type: 'button', class: 'link', text: 'Voltar a pôr como repetida', onclick: function () { it.force = false; impSync(); drawImport(); } }) : null));
      return el;
    }
    function list(title, sub, items) {
      if (!items.length) return;
      var c = h('div', { class: 'card' }, cardHead(title + ' · ' + items.length, sub));
      items.forEach(function (it) { c.append(row(it)); });
      body.append(c);
    }
    var pend = n['new'].filter(function (it) { return !it.c || it.level === 'maybe' || it.level === 'type'; }), known = n['new'].filter(function (it) { return pend.indexOf(it) < 0; });
    pend.sort(function (a, b) { return (a.c ? 1 : 0) - (b.c ? 1 : 0); });
    list('Faltam na app: confirma a categoria', 'O que escolheres aqui fica aprendido para os próximos meses.', pend);
    list('Faltam na app: reconhecidas', 'Lojas que já lançaram antes.', known);
    if (!n['new'].length && !n.maybe.length && !twins.length) body.append(h('div', { class: 'card empty', text: alone.length ? 'Nada em falta: tudo o que o banco tem já está na app. Vê em baixo o que está só na app.' : 'Tudo certo ✓ O que o banco tem já está na app, sem repetidas.' }));

    /* para consultar */
    function fold(id, title, sub, items, draw1) {
      if (!items.length) return;
      var d = h('details', { id: id }, h('summary', { text: title + ' · ' + items.length }), sub ? h('div', { class: 'hint', text: sub }) : null);
      items.forEach(function (x) { d.append(draw1(x)); });
      body.append(h('div', { class: 'card' }, d));
    }
    fold('impDup', 'Já na app', 'O banco de um lado, a vossa despesa do outro. Não são lançadas outra vez.', n.dup, function (it) {
      return h('div', { class: 'pairbox' }, sidesOf(it), h('button', { type: 'button', class: 'link', text: 'Afinal não é a mesma: adicionar', onclick: function () { it.force = true; it.on = true; it.same = false; impSync(); drawImport(); } }));
    });
    fold('impAlone', 'Só na app', 'Estão lançadas nesta conta e neste período, mas o banco não as tem. Podem ter sido pagas por outra conta ou ainda não terem chegado ao banco.', alone, function (x) { return expRow(x.e); });
    fold('impSkip', 'Ficam de fora', 'Não parecem despesas. Não são lançadas.', n.skip, function (it) {
      return h('div', { class: 'xrow', style: 'cursor:default' }, h('span', { class: 'xl' }, h('span', { class: 'xt', text: Extrato.label(it.r.t) }), h('span', { class: 'xs', text: fmtDate(it.r.d) + ' · ' + (it.why || 'deixaste de fora da última vez') }),
        h('button', { type: 'button', class: 'link', text: 'Afinal é para lançar', onclick: function () { it.want = true; it.on = true; impSync(); drawImport(); } })), h('span', { class: 'xv' + (it.r.v > 0 ? ' neg' : ''), text: money(it.r.v) }));
    });
    if (n['new'].length) body.append(h('div', { class: 'impfoot' }, err, left, saveBtn));
    else if (imp.bad) top.append(err);
    sum();
    saveBtn.addEventListener('click', impSave);
  }

  function impDelete(e) {
    call('deleteExpense', [e.r, orig(e)], function (r) {
      applyData(r.data); if (imp && imp.res && imp.acct) { impSync(); drawImport(); }
      toast('Despesa apagada', { action: { label: 'Anular', fn: function () { restore(e); } } });
    });
  }

  /** Se os gastos pessoais desse mês já foram lançados por totais («Roupa · novembro»), avisa para não contar duas vezes. */
  function impBatchWarn(items) {
    var me = impOwner(); if (!me) return '';
    var ms = {}, hit = {};
    items.forEach(function (it) { ms[it.r.d.slice(0, 7)] = 1; });
    st.pexp.forEach(function (e) { if (ms[e.d.slice(0, 7)] && same(e.p, me) && e.s === e.c + ' · ' + MONTHS[+e.d.slice(5, 7) - 1]) hit[e.s] = money(e.v); });
    var k = Object.keys(hit);
    return k.length ? 'Já há totais deste mês escritos à mão (' + k.map(function (x) { return x + ': ' + hit[x]; }).join('; ') + '). Se guardares também as linhas do extrato, contam duas vezes: apaga esses totais ou tira aqui as linhas.' : '';
  }

  /** Quantas despesas iguais a esta (mesmo texto do banco, dia, valor e conta) existem na folha. */
  function impCount(it) {
    var p = impPayload(it);
    return st.all.filter(function (e) { return e.d === p.date && Math.abs(e.v - p.value) < 0.005 && (e.p || '') === p.payer && Extrato.noteOf(e) === Extrato.label(it.r.t); }).length;
  }

  function impSave() {
    if (imp.saving) return;
    var me = imp, done = [], ign = lsGet(IGNKEY) || {};
    if (navigator.onLine === false) { toast('Para guardar o extrato é preciso internet.', { err: true }); return; }
    var pick = function () { return me.items.filter(function (it) { return it.kind === 'new' && it.on && it.c; }); }, before = pick();
    if (!before.length) return;
    me.items.forEach(function (it) { if (it.kind === 'new') { if (it.off) ign[it.key] = 1; else if (it.on && it.c) delete ign[it.key]; } });
    lsSet(IGNKEY, ign);
    me.saving = true; me.bad = false; me.note = ''; busy = true; drawImport();
    function end(e) {
      busy = false; me.saving = false;
      if (done.length) lsSet(LASTIMP, { at: Date.now(), acct: me.acct, list: done.map(function (it) { var p = impPayload(it); return { d: p.date, c: p.category, s: p.desc, v: p.value, p: p.payer, h: p.room, x: p.split, n: p.notes }; }) });
      renderBatchCard();
      if (imp !== me) return;
      me.bad = !!e; me.msg = e ? errMsg(e) : '';
      impSync();
      var rest = me.items.some(function (it) { return it.kind === 'maybe' || it.kind === 'new'; }) || me.left.some(function (x) { return x.twin; });
      if (done.length) toast('Guardado ✓  ' + done.length + (done.length === 1 ? ' despesa' : ' despesas') + ' · ' + money(done.reduce(function (a, it) { return a - it.r.v; }, 0)));
      if (!e && !rest) { closeSheet(); return; }
      if (!e) me.note = 'Guardei ' + done.length + (done.length === 1 ? ' despesa' : ' despesas') + '. Em baixo está o que ficou por tratar.';
      drawImport(); $('#sheet .panel').scrollTop = 0;
    }
    function auth(e) { if (e && e.code === 'AUTH') { busy = false; closeAllSheets(); showSetup('Este aparelho foi desligado. Entra outra vez.'); return true; } return false; }

    // Antes de gravar vai ver o que está na folha neste instante: o outro pode ter lançado alguma entretanto.
    api('getAll').then(function (d) {
      applyData(d); impSync();
      var now = pick(), gone = before.filter(function (it) { return now.indexOf(it) < 0; }).length;
      if (gone) { me.note = (gone === 1 ? 'Entretanto apareceu na app 1 despesa parecida' : 'Entretanto apareceram na app ' + gone + ' despesas parecidas') + ' com as que ias guardar. Ainda não guardei nada: confirma e carrega outra vez.'; busy = false; me.saving = false; drawImport(); $('#sheet .panel').scrollTop = 0; return; }
      var todo = now;
      (function next() {
        var part = todo.slice(0, 40);
        if (!part.length) return end();
        var was = part.map(impCount);
        ownUntil = Date.now() + 20000;
        return api('addExpenses', [part.map(impPayload), true, ui.me || '']).then(function (r) {
          part.forEach(function (it) { it.sent = true; done.push(it); }); todo = todo.slice(40);
          applyData(r.data);
          return next();
        }, function (e) {
          if (auth(e)) return;
          if (!(e && e.net)) return end(e);
          // A rede caiu a meio: o pedido pode ter chegado. Conta o que lá está antes de deixar repetir.
          return api('getAll').then(function (d2) {
            applyData(d2);
            var extra = {};
            part.forEach(function (it, i) { var k = movKey(it.r); if (!(k in extra)) extra[k] = impCount(it) - was[i]; if (extra[k] > 0) { extra[k]--; it.sent = true; done.push(it); } });
            end(part.every(function (it) { return it.sent; }) && todo.length <= 40 ? null : new Error('A ligação falhou a meio. O que chegou à folha já não aparece aqui: podes carregar outra vez.'));
          }, function () {
            me.res = null; me.items = []; me.file = null; busy = false; me.saving = false; me.bad = true;
            me.msg = 'Sem ligação, e não consegui confirmar o que ficou guardado. Quando houver internet escolhe outra vez o ficheiro: o que já tiver entrado aparece como «já na app».'; drawImport();
          });
        });
      })();
    }, function (e) { if (!auth(e)) end(e); });
  }

  /** Anular a última importação: apaga só as que continuam como o extrato as deixou. */
  function lastImport() {
    var l = lsGet(LASTIMP);
    if (!l || !l.list || st.serverV < 9 || Date.now() - l.at > 30 * 864e5) return null;
    var used = {}, hit = [], usedT = {}, tr = [];
    (l.tr || []).forEach(function (o) { for (var i = 0; i < st.tr.length; i++) { var t = st.tr[i]; if (!usedT[i] && ['d', 'f', 't', 'n'].every(function (k) { return (t[k] || '') === (o[k] || ''); }) && Math.abs(t.v - o.v) < 0.005) { usedT[i] = 1; tr.push(t); break; } } });
    l.list.forEach(function (o) { for (var i = 0; i < st.all.length; i++) { var e = st.all[i]; if (!used[i] && ['d', 'c', 's', 'p', 'h', 'x', 'n'].every(function (k) { return (e[k] || '') === (o[k] || ''); }) && Math.abs(e.v - o.v) < 0.005) { used[i] = 1; hit.push(e); break; } } });
    return hit.length || tr.length ? { l: l, hit: hit, tr: tr } : null;
  }
  /** «Última importação: …» e o botão para a anular. */
  function undoBits(u) {
    var t = [];
    if (u.hit.length) t.push(u.hit.length + (u.hit.length === 1 ? ' despesa · ' : ' despesas · ') + money(u.hit.reduce(function (a, e) { return a + e.v; }, 0)));
    if (u.tr.length) t.push(u.tr.length + (u.tr.length === 1 ? ' transferência' : ' transferências'));
    return [h('div', { class: 'hint', text: (u.l.file ? 'Última importação: ' : 'Último extrato: ') + t.join(' e ') }),
      confirmBtn('Anular este lançamento', 'Toca outra vez para apagar ' + (u.hit.length + u.tr.length === 1 ? (u.hit.length ? 'a despesa' : 'a transferência') : u.hit.length && u.tr.length ? 'tudo' : 'as ' + (u.hit.length + u.tr.length)), undoImport, 'ghost block danger')];
  }
  function undoImport() {
    api('getAll').then(function (d) {
      applyData(d); var u = lastImport();
      if (!u) { toast('Já não há nada para anular.'); return; }
      var n = 0, nt = 0;
      (function next() {
        var v = lastImport();
        if (v && v.hit.length) { call('deleteExpenses', [v.hit.slice(0, 200).map(function (e) { return [e.r, orig(e)]; })], function (r) { n += r.n; applyData(r.data); if (r.n) next(); else end(); }); return; }
        if (v && v.tr.length) { call('deleteTransfer', [v.tr[0].r, origT(v.tr[0])], function (r) { nt++; applyData(r.data); next(); }); return; }
        end();
      })();
      function end() {
        lsDel(LASTIMP); renderAll();
        toast('Importação anulada: ' + n + (n === 1 ? ' despesa apagada' : ' despesas apagadas') + (nt ? ' e ' + nt + (nt === 1 ? ' transferência' : ' transferências') : '') + (n < u.l.list.length ? '. As que mudaste entretanto ficaram.' : ''));
      }
    }, handleErr);
  }

  /* ====================== EXPORTAR E IMPORTAR (ficheiro Excel) ======================
   * O mesmo ficheiro serve para guardar uma cópia, abrir no Excel ou passar as despesas para outra app (folha.js). */

  var CATMAP = 'despesas.cats.v1', bri = null;   // CATMAP: categorias do ficheiro → categorias da casa, como ficaram da última vez
  function loadFolha() { return Promise.all([js('fatura.js'), js('extrato.js'), js('folha.js')]); }
  function keyOf(name) { return same(name, conf.p1) ? 'p1' : same(name, conf.p2) ? 'p2' : ''; }
  function xOf(e) { return same(e.x, conf.splitP1) ? 'p1' : same(e.x, conf.splitP2) ? 'p2' : e.p && isPers(e.c) ? keyOf(e.p) : ''; }

  function exportFile(btn) {
    btn.disabled = true;
    var old = navigator.onLine === false, fresh = old ? Promise.resolve() : api('getAll').then(applyData, function () { old = true; });
    Promise.all([js('folha.js'), fresh]).then(function () {
      var list = impKnown(), u = Folha.write(list.map(function (e) { var k = keyOf(e.p), x = xOf(e); return { d: e.d, c: e.c, s: e.s, v: e.v, p: k ? conf[k] : '', h: e.h, x: x ? conf[x] : '', n: e.n }; }),
        st.tr.map(function (t) { return { d: t.d, from: t.f, to: t.t, v: t.v, n: t.n }; }));
      var a = h('a', { href: URL.createObjectURL(new Blob([u], { type: Folha.MIME })), download: 'Despesas da casa ' + todayStr() + '.xlsx', hidden: true });
      document.body.append(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
      toast('Exportado ✓  ' + list.length + (list.length === 1 ? ' despesa' : ' despesas') + (old ? ', com os dados guardados neste telemóvel (sem ligação).' : '. O ficheiro fica na pasta de downloads.'));
    }).catch(function (e) { toast(errMsg(e), { err: true }); }).then(function () { btn.disabled = false; });
  }
  function fileCard() {
    var c = h('div', { class: 'card stack', id: 'fileCard' }, cardHead('Exportar e importar', 'Um ficheiro Excel com as despesas e as transferências'));
    c.append(h('button', { type: 'button', class: 'ghost block', text: 'Exportar despesas', onclick: function (ev) { exportFile(ev.currentTarget); } }),
      h('button', { type: 'button', class: 'ghost block', text: 'Importar despesas…', onclick: function () { pushSheet(bringSheet()); } }));
    var u = lastImport();
    if (u && u.l.file) c.append(undoBits(u)[0], undoBits(u)[1]);
    return c;
  }

  function bringSheet(file) {
    bri = { file: file || null, R: null, who: {}, map: {}, also: {}, busy: false, saving: false, bad: false, msg: '', note: '' };
    return { kind: 'bring', title: 'Importar despesas', render: function (body) { bri.body = body; drawBring(); } };
  }
  function bringRead(file) {
    if (!file || bri.busy) return;
    var me = bri;
    bri.busy = true; bri.bad = false; bri.msg = 'A ler o ficheiro…'; drawBring();
    loadFolha().then(function () { return Extrato.grids(file); }).then(function (g) {
      if (bri !== me) return;
      var R = Folha.read(g, [conf.joint]), P = Folha.plain, first = function (t) { return P(t).split(' ')[0]; };
      R.people.forEach(function (p) { ['p1', 'p2'].forEach(function (k) { if (!bri.who[p.k] && (P(conf[k]) === p.k || first(conf[k]) === first(p.name)) && Object.keys(bri.who).every(function (x) { return bri.who[x] !== k; })) bri.who[p.k] = k; }); });
      R.ask = R.people.filter(function (p) { return !bri.who[p.k]; })[0] || null;
      if (R.ask && R.people.length === 2) R.people.forEach(function (p) { if (p !== R.ask && bri.who[p.k]) bri.who[R.ask.k] = bri.who[p.k] === 'p1' ? 'p2' : 'p1'; });
      bri.busy = false; bri.msg = ''; bri.R = R; drawBring();
    }).catch(function (e) { if (bri !== me) return; bri.busy = false; bri.bad = true; bri.msg = errMsg(e); drawBring(); });
  }
  /** A categoria da casa para uma categoria do ficheiro: a mesma, a que escolheram da última vez ou uma com a primeira palavra igual. */
  function bringCat(name) {
    if (name in bri.map) return bri.map[name];
    var P = Folha.plain, k = P(name), all = personalOn() ? conf.cats.concat(conf.pcats) : conf.cats, mem = lsGet(CATMAP) || {}, find = function (f) { return all.filter(f)[0] || ''; };
    var head = k.split(/[^a-z0-9]+/).filter(function (w) { return w.length > 3; })[0];
    return find(function (c) { return P(c) === k; }) || (all.indexOf(mem[k]) >= 0 ? mem[k] : '') || (head ? find(function (c) { return P(c).split(/[^a-z0-9]+/).indexOf(head) >= 0; }) : '');
  }
  /** Compara o ficheiro com o que está na app agora. */
  function bringCalc() {
    var R = bri.R, ready = R.people.every(function (p) { return bri.who[p.k]; }), who = function (k) { return k ? bri.who[k] || '?' : ''; };
    var known = impKnown().map(function (e) { return { d: e.d, v: e.v, s: e.s, p: keyOf(e.p), e: e }; });
    var rows = R.rows.map(function (r) { return { d: r.d, v: r.v, s: r.s, p: who(r.p) }; }), M = Folha.match(rows, known);
    var items = R.rows.map(function (r, i) {
      var c = bringCat(r.c), it = { r: r, i: i, st: M[i].st, e: M[i].e && M[i].e.e, c: c, p: who(r.p), x: who(r.x) };
      it.lost = it.st !== 'same' && !!c && isPers(c) && conf.cats.indexOf(c) < 0 && !it.p;   // o servidor não aceita um gasto pessoal sem quem pagou
      it.on = !it.lost && (it.st === 'new' || (it.st === 'like' && !!bri.also[i])); return it;
    });
    var free = st.tr.slice(), moves = R.moves.filter(function (m) { for (var i = 0; i < free.length; i++) if (free[i].d === m.d && Math.abs(free[i].v - m.v) < 0.005 && keyOf(free[i].f) === who(m.from)) { free.splice(i, 1); return false; } return true; });
    var pick = items.filter(function (it) { return it.on; });
    return { ready: ready, items: items, pick: pick, moves: moves, todo: pick.filter(function (it) { return !it.c; }).length, of: function (s) { return items.filter(function (it) { return it.st === s; }); } };
  }
  function bringPayload(it) {
    var P = Folha.plain, room = conf.rooms.filter(function (x) { return P(x) === P(it.r.h); })[0] || '', pers = isPers(it.c) && conf.cats.indexOf(it.c) < 0, x = it.x || (pers ? it.p : '');
    return { date: it.r.d, value: it.r.v, desc: it.r.s.slice(0, 200).trim(), category: it.c, payer: it.p ? conf[it.p] : '', split: x ? (x === 'p1' ? conf.splitP1 : conf.splitP2) : '', room: pers ? '' : room,
      notes: [it.r.h && !room ? it.r.h : '', it.r.n].filter(Boolean).join(': ').slice(0, 1000).trim() };
  }

  function drawBring() {
    var body = bri.body;
    if (!body || !body.isConnected) return;
    body.textContent = '';
    if (!bri.R) {
      var fi = h('input', { type: 'file', id: 'bringFile', hidden: true, accept: '.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv', 'aria-label': 'Ficheiro das despesas' });
      fi.addEventListener('change', function () { bringRead(fi.files && fi.files[0]); });
      body.append(h('div', { class: 'card stack' },
        h('div', { class: 'muted', text: 'Escolhe um ficheiro exportado (Excel ou CSV), com uma linha por despesa. Vês o que lá está antes de guardar.' }),
        h('button', { type: 'button', class: 'primary', disabled: bri.busy, text: bri.busy ? 'A ler…' : 'Escolher ficheiro', onclick: function () { fi.click(); } }), fi,
        bri.msg ? h('div', { class: bri.bad ? 'err-inline' : 'hint', role: bri.bad ? 'alert' : 'status', text: bri.msg }) : null));
      return;
    }
    var R = bri.R, B = bringCalc(), like = B.of('like').filter(function (it) { return !it.lost; }), dup = B.of('same').length, lost = B.items.filter(function (it) { return it.lost; }).length;
    var ds = R.rows.concat(R.moves).map(function (r) { return r.d; }).sort(), plur = function (n, a, b) { return n + ' ' + (n === 1 ? a : b); };
    var stat = function (k, t, cls) { return h('div', { class: 'stat' + (cls && k ? ' ' + cls : '') }, h('b', { text: String(k) }), h('span', { text: t })); };
    var top = h('div', { class: 'card stack' }, h('div', null, h('strong', { text: plur(R.rows.length, 'despesa', 'despesas') + ' · ' + money(R.rows.reduce(function (a, r) { return a + r.v; }, 0)) }),
      h('div', { class: 'card-sub', text: fmtDate(ds[0]) + ' a ' + fmtDate(ds[ds.length - 1]) })));
    if (B.ready) top.append(h('div', { class: 'stats' }, stat(dup, 'já na app'), stat(like.length, 'parecidas', 'warn'), stat(B.of('new').length - B.items.filter(function (it) { return it.st === 'new' && it.lost; }).length, 'novas'), stat(B.moves.length, B.moves.length === 1 ? 'transferência' : 'transferências')));
    if (R.ask) {
      var n = ++uid, cur = bri.who[R.ask.k], seg = segCtl('bw' + n, [conf.p1, conf.p2], cur ? conf[cur] : '', function (v) {
        var k = keyOf(v); R.people.forEach(function (p) { bri.who[p.k] = p === R.ask ? k : k === 'p1' ? 'p2' : 'p1'; }); drawBring();
      });
      top.append(h('div', null, h('div', { class: 'lbl', style: 'margin-top:0', text: 'Quem é ' + R.ask.name + '?' }), seg.el));
    }
    if (bri.note) body.append(h('div', { class: 'banner', role: 'status', text: bri.note }));
    body.append(top);

    if (B.ready && like.length) {
      var lc = h('div', { class: 'card', id: 'bringLike' }, cardHead('Serão as mesmas? · ' + like.length, 'Parecem-se com outras que já estão na app. Ficam de fora, a não ser que as juntes.'));
      like.forEach(function (it) {
        var on = !!bri.also[it.i];
        lc.append(h('div', { class: 'pairbox' }, h('div', { class: 'sides' }, sideBox('No ficheiro', it.r.v, it.r.d, it.r.s, (it.r.c ? it.r.c + ' · ' : '') + (it.p ? conf[it.p] : conf.joint)), sideExp('Na app', it.e)),
          h('button', { type: 'button', class: 'link', 'aria-pressed': String(on), text: on ? '✓ Vai ser importada. Tirar' : 'São duas despesas diferentes: importar', onclick: function () { bri.also[it.i] = !on; drawBring(); } })));
      });
      body.append(lc);
    }

    var names = []; B.pick.forEach(function (it) { if (names.indexOf(it.r.c) < 0) names.push(it.r.c); });
    if (B.ready && names.length) {
      var cc = h('div', { class: 'card', id: 'bringCats' }, cardHead('Categorias', 'Do lado esquerdo a do ficheiro; escolhe a da app.'));
      names.forEach(function (name) {
        var q = B.pick.filter(function (it) { return it.r.c === name; }), sel = selectCtl('bc' + (++uid), personalOn() ? conf.cats.concat(conf.pcats) : conf.cats, 'Escolhe a categoria…', bringCat(name));
        sel.setAttribute('aria-label', 'Categoria da app para ' + (name || 'as que não têm categoria')); if (!sel.value) sel.className = 'todo';
        sel.addEventListener('change', function () { bri.map[name] = sel.value; if (name && sel.value) { var m = lsGet(CATMAP) || {}; m[Folha.plain(name)] = sel.value; lsSet(CATMAP, m); } drawBring(); });
        cc.append(h('div', { class: 'bcat' }, h('div', null, h('strong', { text: name || 'Sem categoria' }), h('div', { class: 'xs', text: plur(q.length, 'despesa', 'despesas') + ' · ' + money(q.reduce(function (a, it) { return a + it.r.v; }, 0)) })), sel));
      });
      body.append(cc);
    }

    var out = [];
    if (R.bad) out.push(plur(R.bad, 'linha sem data ou valor fica', 'linhas sem data ou valor ficam') + ' de fora.');
    if (lost) out.push(plur(lost, 'gasto pessoal sem quem pagou fica', 'gastos pessoais sem quem pagou ficam') + ' de fora.');
    var N = B.pick.length, T = B.moves.length, any = N || T;
    if (any) out.push('Passam a aparecer nos dois telemóveis. Não é enviado aviso.');
    body.append(h('div', { class: 'impfoot' }, bri.bad ? h('div', { class: 'err-inline', role: 'alert', text: bri.msg }) : null, out.length ? h('div', { class: 'hint', text: out.join(' ') }) : null,
      h('button', { type: 'button', class: 'primary', id: 'bringSave', disabled: bri.saving || !B.ready || !any || B.todo > 0, onclick: bringSave,
        text: bri.saving ? 'A guardar…' : !B.ready ? 'Falta dizer quem é ' + R.ask.name : !any ? 'Nada de novo para importar' : B.todo ? 'Falta escolher categorias' : N ? 'Importar ' + plur(N, 'despesa', 'despesas') + ' · ' + money(B.pick.reduce(function (a, it) { return a + it.r.v; }, 0)) : 'Importar ' + plur(T, 'transferência', 'transferências') })));
  }

  function bringSave() {
    if (bri.saving) return;
    if (navigator.onLine === false) { toast('Para importar é preciso internet.', { err: true }); return; }
    var me = bri, before = bringCalc(), done = [], doneT = [];
    me.saving = true; me.bad = false; me.note = ''; busy = true; drawBring();
    function auth(e) { if (e && e.code === 'AUTH') { busy = false; me.saving = false; keep(); closeAllSheets(); showSetup('Este aparelho foi desligado. Entra outra vez.'); return true; } return false; }
    function keep() { if (done.length || doneT.length) lsSet(LASTIMP, { at: Date.now(), file: true, list: done, tr: doneT }); }
    function end(e) {
      busy = false; me.saving = false; keep(); renderAll();
      if (bri !== me) return;
      me.bad = !!e; me.msg = e ? errMsg(e) : '';
      if (done.length || doneT.length) toast('Importado ✓  ' + [done.length ? done.length + (done.length === 1 ? ' despesa' : ' despesas') : '', doneT.length ? doneT.length + (doneT.length === 1 ? ' transferência' : ' transferências') : ''].filter(Boolean).join(' e '));
      if (!e) { closeSheet(); return; }
      drawBring();
    }
    var row = function (p) { return { d: p.date, c: p.category, s: p.desc, v: p.value, p: p.payer, h: p.room, x: p.split, n: p.notes }; };
    // Antes de gravar vai ver o que está na folha neste instante: a outra pessoa pode ter lançado alguma entretanto.
    api('getAll').then(function (d) {
      applyData(d);
      var B = bringCalc(), todo = B.pick.slice(), moves = B.moves.slice();
      if (B.pick.length !== before.pick.length || B.moves.length !== before.moves.length) { busy = false; me.saving = false; me.note = 'Os dados da app mudaram entretanto. Ainda não guardei nada: confirma e carrega outra vez.'; drawBring(); $('#sheet .panel').scrollTop = 0; return; }
      function lost(e, check) {   // a rede caiu a meio: o pedido pode ter chegado. Vê o que lá está antes de deixar repetir
        if (auth(e)) return;
        if (!(e && e.net)) { end(e); return; }
        api('getAll').then(function (d2) { applyData(d2); check(); end(new Error('A ligação falhou a meio. O que chegou à folha já não aparece aqui: podes carregar outra vez.')); },
          function () { me.R = null; end(new Error('Sem ligação, e não consegui confirmar o que ficou guardado. Quando houver internet escolhe outra vez o ficheiro: o que já entrou aparece como «já na app».')); });
      }
      (function next() {
        var part = todo.slice(0, 40);
        if (part.length) {
          var pay = part.map(bringPayload), cnt = function (p) { return st.all.filter(function (e) { return qSame(e, { date: p.date, category: p.category, desc: p.desc, value: p.value, payer: p.payer }); }).length; }, was = pay.map(cnt);
          ownUntil = Date.now() + 20000;
          api('addExpenses', [pay, true, '']).then(function (r) { done = done.concat(pay.map(row)); todo = todo.slice(40); applyData(r.data); next(); },
            function (e) { lost(e, function () { if (pay.every(function (p, i) { return cnt(p) > was[i]; })) done = done.concat(pay.map(row)); }); });
          return;
        }
        var m = moves.shift();
        if (!m) { end(); return; }
        var fr = me.who[m.from], T = { d: m.d, f: conf[fr], t: otherOf(conf[fr]), v: m.v, n: (m.n || 'Acerto de contas').slice(0, 200) };
        ownUntil = Date.now() + 20000;
        api('addTransfer', [{ all: true, date: T.d, from: T.f, to: T.t, value: T.v, note: T.n }]).then(function (r) { doneT.push(T); if (r.data) applyData(r.data); next(); }, function (e) { lost(e, function () {}); });
      })();
    }, function (e) { if (!auth(e)) end(e); });
  }

  /** Formulário de despesa, usado para adicionar e para editar. Com gastos pessoais ligados, tem o modo Casa / Pessoal. */
  function expenseForm(init, o) {
    var n = ++uid, id = function (k) { return 'f' + n + k; };
    var pOn = personalOn();
    var value = h('input', { id: id('v'), type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', 'aria-label': 'Valor em euros' });
    var desc = h('input', { id: id('d'), type: 'text', autocomplete: 'off', maxLength: 200, placeholder: 'ex.: Fatura da luz, Sofá…', list: 'descList' });
    desc.setAttribute('list', 'descList');
    var cat = selectCtl(id('c'), conf.cats, 'Escolhe a categoria…', init.c);
    var hint = h('p', { class: 'hint' });
    var phint = h('p', { class: 'hint' });
    var mode = pOn ? segCtl('m' + n, ['Casa', 'Pessoal'], isPers(init.c) ? 'Pessoal' : 'Casa', function (v) { setMode(v, true); }) : null;
    var payer = segCtl('p' + n, [conf.joint, conf.p1, conf.p2], conf.joint, function (v) { setHint(v); });
    var qTouched = false;
    var payerP = segCtl('q' + n, [conf.p1, conf.p2], myName(), function (v) { if (!qTouched) payerQ.set(v); setPHint(); });
    var payerQ = segCtl('w' + n, [conf.p1, conf.p2], myName(), function () { qTouched = true; setPHint(); });
    var split = segCtl('x' + n, [conf.splitShared, conf.splitP1, conf.splitP2], conf.splitShared);
    var date = h('input', { id: id('t'), type: 'date' });
    var room = selectCtl(id('r'), conf.rooms, '— nenhuma —', init.h);
    var notes = h('textarea', { id: id('n'), rows: 3, autocomplete: 'off', maxLength: st.serverV >= 7 ? 1000 : 200 });
    var err = h('div', { class: 'err-inline', role: 'alert' });
    var submit = h('button', { class: 'primary', type: 'submit', text: o.submitLabel });
    var gHouse = h('div', null, h('div', { class: 'lbl', style: 'margin-top:14px', text: 'Quem pagou' }), payer.el, hint);
    var gSplit = h('div', null, h('div', { class: 'lbl', text: 'Partilha' }), split.el);
    var gPers = h('div', { hidden: true }, h('div', { class: 'lbl', style: 'margin-top:14px', text: 'De quem é' }), payerP.el);
    var gPayQ = h('div', { hidden: true }, h('div', { class: 'lbl', text: 'Quem pagou' }), payerQ.el, phint);
    var ez = easy();
    var scanInfo = null, scanBtn = null, scanIn = null, scanBox = null, scanWrap = null;
    if (o.scan && (ez || o.scan === 'box') && scanSupported()) {   // sem botões: só o sítio onde se vê o talão a ser lido
      scanBox = h('div', { class: 'scanbox', role: 'status', hidden: true });
      scanWrap = h('div', null, scanBox);
    } else if (o.scan && scanSupported()) {
      scanIn = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Foto do talão' });
      var ic = h('span'); ic.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-2h6l2 2h3v11H4z"/><circle cx="12" cy="13.5" r="3.5"/></svg>';
      scanBtn = h('button', { type: 'button', class: 'ghost block scanbtn' }, ic, 'Ler talão');
      scanBox = h('div', { class: 'scanbox', role: 'status', hidden: true });
      var vb = voiceBox(function (r, said) { return applyVoice(r, said); });
      scanBtn.className = 'ghost scanbtn';
      scanWrap = h('div', null, h('div', { class: 'quick' }, vb.btn, scanBtn), vb.box, scanIn, scanBox);
      scanBtn.addEventListener('click', function () {
        cameraShot().then(function (r) {
          if (r === 'gallery') scanIn.click();
          else if (r) runScan(r);
        }, function () {   // sem câmara ou sem permissão: abre o seletor de ficheiros do telemóvel
          toast('Não consegui abrir a câmara da app. Escolhe uma foto (dá para tirar uma nova).', { err: true });
          scanIn.click();
        });
      });
      scanIn.addEventListener('change', function () { runScan(scanIn.files && scanIn.files[0]); });
    }
    var simple = lite();   // versão simples: partilha e «quem pagou» (gasto pessoal) ficam em «Mais opções»
    var gRoom = h('div', null, h('label', { class: 'lbl', style: 'margin-top:14px', htmlFor: id('r') }, 'Divisão da casa ', h('small', { text: '(opcional)' })), room);
    var dateLbl = h('label', { class: 'lbl', htmlFor: id('t') }, 'Data');
    var more = h('details', null, h('summary', { text: 'Mais opções' }), ez ? dateLbl : null, ez ? date : null, simple ? gSplit : null, simple ? gPayQ : null, simple ? null : gRoom,
      h('label', { class: 'lbl', htmlFor: id('n') }, 'Notas ', h('small', { text: '(opcional)' })), notes);
    var chips = ez ? h('div', { class: 'catgrid', role: 'group', 'aria-label': 'Categoria' }) : null;
    if (ez) { cat.hidden = true; desc.placeholder = 'Nota (opcional)'; }
    var form = h('form', { class: 'card', novalidate: true },
      scanWrap,
      mode ? h('div', null, h('div', { class: 'lbl', style: 'margin-top:0', text: 'Tipo de despesa' }), mode.el) : null,
      h('label', { class: 'lbl', htmlFor: id('v') }, 'Valor'),
      h('div', { class: 'amount' }, value, h('span', { text: '€' })),
      ez ? null : h('label', { class: 'lbl', htmlFor: id('d') }, 'Descrição'), ez ? null : desc,
      h('label', { class: 'lbl', htmlFor: id('c') }, 'Categoria'), cat, chips,
      ez ? h('label', { class: 'lbl', htmlFor: id('d') }, 'Nota') : null, ez ? desc : null,
      gHouse, simple ? null : gSplit, gPers, simple ? null : gPayQ,
      ez ? null : dateLbl, ez ? null : date,
      more, err, submit);
    form.setAttribute('novalidate', '');

    var isP = function () { return !!mode && mode.get() === 'Pessoal'; };
    // Modo fácil: as categorias são botões grandes; o <select> escondido guarda o valor.
    function syncChips() {
      if (!chips) return;
      chips.textContent = '';
      $$('option', cat).forEach(function (op) {
        if (!op.value) return;
        chips.append(h('button', { type: 'button', class: 'cg', text: op.value, 'aria-pressed': String(cat.value === op.value),
          onclick: function () { cat.value = op.value; err.textContent = ''; syncChips(); } }));
      });
    }
    function setHint(v) {
      if (ez) { hint.textContent = ''; return; }
      hint.textContent = v === conf.joint ? 'Conta conjunta: nada para acertar entre vocês.' : 'Pago do bolso de ' + v + ': o outro deve a sua parte (se for partilhado).';
    }
    function setPHint() {
      var o = payerP.get(), q = payerQ.get();
      if (ez) { phint.textContent = o === q ? '' : o + ' fica a dever a ' + q + '.'; return; }
      phint.textContent = o === q ? 'Gasto só de ' + o + ': não entra nas despesas da casa nem nas dívidas.'
        : 'Gasto de ' + o + ' pago por ' + q + ': ' + o + ' fica a dever a ' + q + ' (acertam quando quiserem, por ex. no próximo jantar).';
    }
    // Muda de Casa para Pessoal (e vice-versa): troca a lista de categorias e o que se pergunta.
    function setMode(m, keepCat) {
      if (!mode) return;
      var pers = m === 'Pessoal';
      mode.set(m);
      var cur = cat.value, items = pers ? conf.pcats : conf.cats;
      cat.textContent = '';
      cat.append(h('option', { value: '', text: 'Escolhe a categoria…' }));
      items.forEach(function (t) { cat.append(h('option', { value: t, text: t })); });
      if (cur && items.indexOf(cur) >= 0) cat.value = cur;
      else if (cur && !keepCat) { cat.append(h('option', { value: cur, text: cur })); cat.value = cur; }
      else cat.value = '';
      syncChips();
      gHouse.hidden = pers; gSplit.hidden = pers; gPers.hidden = !pers; gPayQ.hidden = !pers; gRoom.hidden = pers || simple;
      setPHint();
    }
    function fill(e) {
      value.value = e.v != null ? numStr(e.v) : '';
      desc.value = e.s || '';
      if (mode && e.c) setMode(isPers(e.c) ? 'Pessoal' : 'Casa', true);
      if (e.c && (isP() ? conf.pcats : conf.cats).indexOf(e.c) < 0 && !$('option[value="' + e.c.replace(/"/g, '') + '"]', cat)) cat.append(h('option', { value: e.c, text: e.c }));
      cat.value = e.c || '';
      syncChips();
      if (isP()) {
        if (e.c) {
          var ow = Calc.ownerOf(e, conf);
          if (ow) { payerP.set(personName(ow)); payerQ.set(e.p || personName(ow)); qTouched = !!e.p && !same(e.p, personName(ow)); if (qTouched) more.open = true; }
        } else if (!qTouched) payerQ.set(payerP.get());
        setPHint();
      } else { payer.set(e.p || conf.joint); setHint(e.p || conf.joint); split.set(e.x || conf.splitShared); }
      date.value = e.d || todayStr();
      room.value = e.h || '';
      notes.value = e.n || '';
      if (e.h || e.n) more.open = true;
    }
    fill(init);
    if (mode) setMode(mode.get(), true);
    if (!init.d) date.value = todayStr();

    // Ao escrever uma descrição já usada, sugere a categoria/divisão/quem pagou da última vez.
    function applySuggest(q) {
      if (!q || cat.value) return;
      var prev = null;
      for (var i = st.all.length - 1; i >= 0; i--) if (st.all[i].s.trim().toLowerCase() === q) { prev = st.all[i]; break; }
      if (!prev) return;
      if (mode && isPers(prev.c) !== isP()) setMode(isPers(prev.c) ? 'Pessoal' : 'Casa', true);
      if ((isP() ? conf.pcats : conf.cats).indexOf(prev.c) >= 0) { cat.value = prev.c; syncChips(); }
      if (isP()) { var po = Calc.ownerOf(prev, conf); if (po) { payerP.set(personName(po)); payerQ.set(prev.p); qTouched = !same(prev.p, personName(po)); } setPHint(); return; }
      if (prev.h && conf.rooms.indexOf(prev.h) >= 0) { room.value = prev.h; more.open = true; }
      payer.set(prev.p || conf.joint); setHint(prev.p || conf.joint);
      split.set(prev.x || conf.splitShared);
    }
    if (o.suggest) desc.addEventListener('change', function () { applySuggest(desc.value.trim().toLowerCase()); });

    /* Ler talão: a foto só passa pela memória do telemóvel; fica apenas o que a pessoa confirmar. */
    var art = null, artUrl = '', beat = 0;
    /** Enquanto lê: o talão à vista, com a linha a passar, e por baixo o que está a acontecer. */
    function startArt(file) {
      stopArt();
      artUrl = /^image\//.test(file.type) ? URL.createObjectURL(file) : '';
      var img = artUrl ? h('img', { src: artUrl, alt: '', onerror: function () { img.remove(); } }) : null;
      art = { m: h('p', { class: 'rmsg' }), b: h('div', { class: 'bar', hidden: true }, h('i')) };
      scanBox.hidden = false; scanBox.className = 'scanbox reading'; scanBox.textContent = '';
      scanBox.append(h('div', { class: 'rcpt' }, h('span', { class: 'rlines' }), img, h('i')), art.m, art.b);
      submit.disabled = true; submit.textContent = 'A ler o talão…';
    }
    function stopArt() {
      art = null;
      if (artUrl) { URL.revokeObjectURL(artUrl); artUrl = ''; }
      if (submit.textContent === 'A ler o talão…') { submit.disabled = false; submit.textContent = o.submitLabel; }
    }
    /** Botão para escolher o ficheiro do talão à mão, com tudo o que o telemóvel tiver: galeria e ficheiros. */
    function pickBtn(label, cls) {
      var inp = h('input', { type: 'file', accept: 'image/*,application/pdf', hidden: true, 'aria-label': 'Imagem ou PDF do talão' });
      inp.addEventListener('change', function () { var f = inp.files && inp.files[0]; if (f) runScan(f); });
      return h('div', { class: 'rpick' }, h('button', { type: 'button', class: cls || 'ghost block', text: label, onclick: function () { inp.click(); } }), inp);
    }
    /** O telemóvel abriu a app pelo «Partilhar», mas o ficheiro não veio. */
    function noFile(why) {
      if (!scanBox) return;
      var v = (/Chrome\/(\d+)/.exec(navigator.userAgent) || [])[1];
      setScan(why === 'erro' ? 'Não consegui abrir o ficheiro partilhado.' : 'O Chrome abriu a Despesas, mas não entregou o talão.', 'warn');
      scanBox.append(h('p', { class: 'rwhy', text: (why === 'erro' ? '' : 'Costuma ser uma falha de certas versões do Chrome' + (v ? ' (tens a ' + v + ')' : '') + '. ') + 'Guarda o talão no telemóvel e escolhe-o aqui.' }), pickBtn('Escolher o talão', 'primary'));
    }
    function setScan(msg, cls, pct) {
      beat = Date.now();
      if (art && !cls) {
        art.m.textContent = msg; art.b.hidden = pct == null;
        if (pct != null) art.b.firstChild.style.width = Math.round(pct * 100) + '%';
        return;
      }
      stopArt();
      scanBox.hidden = false; scanBox.className = 'scanbox' + (cls ? ' ' + cls : ''); scanBox.textContent = '';
      scanBox.append(h('div', { text: msg }));
      if (pct != null) scanBox.append(h('div', { class: 'bar' }, h('i', { style: 'width:' + Math.round(pct * 100) + '%' })));
    }
    function fitNotes(t) {
      var max = notes.maxLength > 0 ? notes.maxLength : 200;
      if (t.length <= max) return { text: t, cut: false };
      var out = '';
      t.split('\n').some(function (l) { var n = out + (out ? '\n' : '') + l; if (n.length > max - 2) return true; out = n; });
      return { text: out + '\n…', cut: true };
    }
    function runScan(file) {
      if (!file || !scanBox) return;
      if (scanBtn) scanBtn.disabled = true;
      startArt(file); setScan('A preparar o leitor…');
      var mine = art, watch = setInterval(function () {   // se parar a meio, diz; não fica a rodar para sempre
        if (art !== mine) { clearInterval(watch); return; }
        if (Date.now() - beat > 90000 && document.visibilityState === 'visible') { clearInterval(watch); failed('A leitura parou a meio.'); }
      }, 5000);
      function failed(msg) {
        setScan(msg, 'err');
        scanBox.append(h('button', { type: 'button', class: 'ghost block', text: 'Tentar outra vez', onclick: function () { runScan(file); } }), pickBtn('Escolher outra imagem'), h('p', { class: 'rwhy', text: 'Ou preenche à mão, aqui em baixo.' }));
      }
      try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}   // pede ao telemóvel para não apagar o leitor guardado
      loadScan()
        .then(function () { return Talao.text(file, function (m) { setScan(m); }, function (p) { setScan('A descarregar o leitor (só da primeira vez): ' + Math.round(p * 100) + ' %', '', p); }); })
        .then(function (res) { if (art !== mine) return; stopArt(); applyScan(Fatura.parse(res.text, { known: factMem() }), res.text); })
        .catch(function (e) { if (art === mine) failed(e && e.message && !(e instanceof DOMException) ? e.message : 'Não consegui abrir esta imagem.'); })
        .then(function () { if (scanBtn) { scanBtn.disabled = false; scanIn.value = ''; } });
    }
    /* Voz: preenche o que percebeu; o que não foi dito fica como estava por omissão. */
    function applyVoice(r) {
      fill({});
      if (r.value != null) value.value = numStr(r.value);
      if (r.desc) desc.value = r.desc;
      date.value = r.date;
      if (mode) setMode(r.owner ? 'Pessoal' : 'Casa', true);
      if (r.category && (isP() ? conf.pcats : conf.cats).indexOf(r.category) >= 0) { cat.value = r.category; syncChips(); }
      if (isP()) {
        payerP.set(r.owner);
        var q = r.payer && !same(r.payer, conf.joint) ? r.payer : r.owner;
        payerQ.set(q); qTouched = !same(q, r.owner); setPHint();
      } else if (r.payer) { payer.set(r.payer); setHint(r.payer); }
      if (simple && isP() && qTouched) more.open = true;
      err.textContent = '';
      var miss = [];
      if (r.value == null) miss.push('o valor');
      if (!r.desc) miss.push('a descrição');
      if (!cat.value) miss.push('a categoria');
      return miss;
    }
    function applyScan(r, raw) {
      var got = [], miss = [];
      if (r.total != null) { value.value = numStr(r.total); got.push(money(r.total)); } else miss.push('o total');
      if (r.date) { date.value = r.date; got.unshift(fmtDate(r.date)); } else miss.push('a data');
      var d = r.store;
      if (d && r.items.length === 1) d += ' · ' + r.items[0].name;
      if (d) { desc.value = d.slice(0, 200); got.unshift(r.store); } else miss.push('a loja');
      var fit = r.notes ? fitNotes(r.notes) : null;
      if (fit) { notes.value = fit.text; more.open = true; got.push(r.items.length + (r.items.length === 1 ? ' artigo' : ' artigos')); }
      var cl = isP() ? conf.pcats : conf.cats;
      if (r.category && cl.indexOf(r.category) >= 0) { cat.value = r.category; syncChips(); }
      else if (o.suggest && r.store) applySuggest(r.store.toLowerCase());
      var guessed = '';
      if (!cat.value && r.store) {
        guessed = Fatura.suggestCategory(r.store, raw, cl);
        if (guessed) { cat.value = guessed; syncChips(); }
      }
      scanInfo = { nif: r.nif, store: r.store };
      [[value, r.total != null], [desc, d], [ez ? null : cat, cat.value], [date, r.date]].forEach(function (x) {   // acende por um momento o que ficou preenchido
        if (!x[1] || !x[0]) return;
        x[0].classList.remove('got'); void x[0].offsetWidth; x[0].classList.add('got');
      });
      setScan('Li o talão: ' + (got.join(' · ') || 'quase nada') + '. Confirma tudo antes de guardar.' + (miss.length ? ' Não encontrei ' + miss.join(', ') + '.' : '')
        + (fit && fit.cut ? ' As notas foram encurtadas' + (st.serverV < 7 ? ' (o servidor ainda só guarda 200 letras: atualiza o código da folha para a versão 7).' : '.') : '')
        + (r.remembered ? ' Loja conhecida: categoria preenchida.' : (guessed ? ' Categoria sugerida: ' + guessed + ' (confirma).' : '')));
      var twin = r.total != null && st.all.filter(function (e) { return e.d === date.value && Math.abs(e.v - r.total) < 0.005; })[0];
      if (twin) scanBox.append(h('p', { class: 'twin', text: 'Atenção: já há uma despesa de ' + money(twin.v) + ' neste dia (' + twin.s + ').' }));
      scanBox.append(h('details', null, h('summary', { text: 'Texto lido' }), h('pre', { text: raw })));
      err.textContent = '';
    }

    function fail(msg, el) { err.textContent = msg; if (el) el.focus(); return null; }
    function read() {
      err.textContent = '';
      var v = parseNum(value.value);
      if (!isFinite(v) || v === 0) return fail('Escreve o valor (usa negativo para um reembolso).', value);
      if (!cat.value) return fail('Escolhe a categoria.', ez ? null : cat);
      if (!desc.value.trim() && !ez) return fail('Escreve uma descrição.', desc);
      if (!date.value) return fail('Escolhe a data.', date);
      if (isP()) {
        var who = payerP.get();
        return { date: date.value, value: v, desc: desc.value.trim() || cat.value, category: cat.value, payer: payerQ.get(), split: who === conf.p1 ? conf.splitP1 : conf.splitP2, room: '', notes: notes.value.trim() };
      }
      return { date: date.value, value: v, desc: desc.value.trim() || cat.value, category: cat.value, payer: payer.get(), split: split.get(), room: room.value, notes: notes.value.trim() };
    }
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (busy) return;
      var p = read();
      if (p && scanInfo && scanInfo.nif) {
        var ds = desc.value.trim(), s0 = scanInfo.store || '';
        factRemember(scanInfo.nif, (s0 && ds.toLowerCase().indexOf(s0.toLowerCase()) === 0) ? s0 : ds.split(' · ')[0], p.category);
      }
      if (p) o.onSubmit(p);
    });
    if (o.extra) form.append(h('div', { class: 'btn-row' }, o.extra));
    return {
      el: form,
      scan: scanBox ? runScan : null,
      noFile: noFile,
      setBusy: function (b) { busy = b; submit.disabled = b; submit.textContent = b ? 'A guardar…' : o.submitLabel; },
      reset: function () { qTouched = false; scanInfo = null; if (scanBox) scanBox.hidden = true; fill({}); more.open = false; if (hasKeyboard()) value.focus(); },
      fill: fill
    };
  }

  /** Botão que pede confirmação (dois toques) antes de agir. */
  function confirmBtn(label, confirmLabel, fn, cls) {
    var armed = false, timer;
    var b = h('button', { type: 'button', class: cls || 'ghost danger', text: label });
    b.addEventListener('click', function () {
      if (!armed) { armed = true; b.textContent = confirmLabel; timer = setTimeout(function () { armed = false; b.textContent = label; }, 4000); return; }
      clearTimeout(timer); armed = false; b.textContent = label; fn(b);
    });
    return b;
  }

  /* ====================== ADICIONAR ====================== */

  var addForm = null, addSig = '';

  function renderAdd() {
    var root = $('#tab-add');
    if (!conf) {
      addSig = '';
      root.textContent = '';
      root.append(h('div', { class: 'card' }, h('p', { class: 'muted', style: 'margin:0', text: st.loadErr || 'A carregar…' }),
        st.loadErr ? h('button', { class: 'ghost block', type: 'button', text: 'Tentar outra vez', onclick: function () { refresh(true); } }) : null));
      return;
    }
    var sig = JSON.stringify([conf.cats, conf.pcats, personalOn(), ui.me, curMode(), conf.rooms, conf.joint, conf.p1, conf.p2, conf.splitShared, conf.splitP1, conf.splitP2]);
    if (sig !== addSig) {
      addSig = sig;
      root.textContent = '';
      addForm = expenseForm({}, { submitLabel: 'Guardar despesa', suggest: true, scan: true, onSubmit: submitNew });
      root.append(addForm.el, h('div', { class: 'card', id: 'pendCard', hidden: true }), h('div', { class: 'card', id: 'batchCard', hidden: true }), h('div', { class: 'card', id: 'recentCard' }));
    }
    renderPending();
    renderBatchCard();
    renderRecent();
  }

  /** O que chega pelo «Partilhar» do telemóvel: um talão abre uma despesa nova já preenchida; um extrato ou um ficheiro de despesas segue para a conferência. */
  function when(ok, fn) { (function wait(n) { if (ok()) fn(); else if (n) setTimeout(function () { wait(n - 1); }, 300); })(200); }
  function openShared(f) {
    if (/^image\//.test(f.type)) { openReceipt(f); return; }
    toast('A abrir o ficheiro…');
    loadScan().then(function () { return Talao.kind(f); }).then(function (k) { return k === 'imagem' ? 'talao' : k === 'pdf' ? Talao.sort(f) : 'extrato'; }).then(function (w) {
      if (w === 'talao') openReceipt(f);
      else when(function () { return st.loaded; }, function () { if (st.serverV >= 5) openImport(f); else toast('Para conferir extratos é preciso atualizar o servidor.', { err: true }); });
    }).catch(function (e) { toast(errMsg(e), { err: true }); });
  }

  /** Um talão partilhado: a folha «Nova despesa» abre logo, com o talão a ser lido, e fecha-se ao guardar. Sem `f`, explica porque é que não veio. */
  function openReceipt(f, why) {
    var form = null, me = { kind: 'receipt', title: 'Nova despesa', render: function (body) {
      if (conf && !form) {
        form = expenseForm({}, { submitLabel: 'Guardar despesa', suggest: true, scan: 'box', onSubmit: function (p) { sendNew(form, p, function () { closeSheet(); }); } });
        if (!form.scan) toast('Este telemóvel não consegue ler talões.', { err: true });
        else if (f) form.scan(f);
        else form.noFile(why);
      }
      if (form) { body.append(form.el); return; }
      body.append(placeholder(st.loadErr || 'A ligar à folha das despesas…'));
      when(function () { return conf; }, function () { if (sheetStack[sheetStack.length - 1] === me) showSheet(true); });
    } };
    pushSheet(me);
  }

  /** Fim do mês: escrever os gastos pessoais por categoria ou anexar o extrato do banco. */
  function renderBatchCard() {
    var c = $('#batchCard');
    if (!c) return;
    c.textContent = '';
    var pers = personalOn(), ext = !easy() && st.serverV >= 5;
    c.hidden = !(st.loaded && (pers || ext));
    if (c.hidden) return;
    c.append(cardHead(ext ? 'Fechar o mês' : 'Gastos pessoais do mês', easy() ? '' : ext ? 'Compara com o extrato do banco: vê o que falta e o que está repetido.' : 'Lança tudo de uma vez, só por categoria.'));
    if (ext) c.append(h('button', { type: 'button', class: 'ghost block', text: 'Conferir com o extrato do banco', onclick: function () { openImport(); } }));
    var u = ext && lastImport();
    if (u) c.append(undoBits(u)[0], undoBits(u)[1]);
    if (pers) c.append(h('button', { type: 'button', class: 'ghost block', text: ext ? 'Escrever gastos pessoais por categoria' : 'Lançar o mês de uma vez', onclick: function () { openBatch(); } }));
  }

  function renderRecent() {
    var c = $('#recentCard');
    if (!c) return;
    c.textContent = '';
    if (st.legacy || !st.loaded) { c.hidden = true; return; }
    c.hidden = false;
    c.append(h('div', { class: 'card-h' }, h('div', null, h('div', { class: 'card-t', text: 'Últimas despesas' }), easy() ? null : h('div', { class: 'card-sub', text: 'Toca numa para corrigir ou apagar.' }))));
    var last = st.all.slice().sort(function (a, b) { return b.r - a.r; }).slice(0, 5);
    if (!last.length) { c.append(h('div', { class: 'empty', text: 'Ainda não há despesas.' })); return; }
    last.forEach(function (e) { c.append(expRow(e)); });
  }

  function submitNew(p) { sendNew(addForm, p, function () { addForm.reset(); }); }
  /** Guarda uma despesa nova. `done` limpa o formulário ou fecha a folha, conforme de onde veio. */
  function sendNew(form, p, done) {
    if (navigator.onLine === false) { qPush(p, false); done(); return; }   // sem rede: nem tenta
    form.setBusy(true);
    call('addExpense', [Object.assign({}, p, { all: true, by: ui.me || '' })], function (r) {
      form.setBusy(false);
      if (r.data) applyData(r.data);
      done();
      var added = r.data ? st.all.filter(function (e) { return e.r === r.row; })[0] : null;
      toast('Guardado ✓  ' + r.summary, added ? { action: { label: 'Desfazer', fn: function () { undoAdd(added); } } } : null);
    }, function (e) {
      form.setBusy(false);
      if (e && e.net) { qPush(p, true); done(); return; }   // a rede falhou a meio: guarda aqui e tenta mais tarde
      handleErr(e);
    });
  }

  /* ====================== fila sem rede ======================
   * Sem rede (ou se a ligação cai ao gravar), a despesa fica neste telemóvel e sobe sozinha quando houver internet.
   * «maybe» = o pedido pode ter chegado à folha sem a resposta voltar: antes de reenviar, vê se já lá está. */
  var QKEY = 'despesas.q.v1', qBusy = false;
  function qGet() { var q = lsGet(QKEY); return Array.isArray(q) ? q : []; }
  function qSet(q) { if (q.length) lsSet(QKEY, q); else lsDel(QKEY); }
  function qSame(e, p) { return e.d === p.date && e.c === p.category && e.s === p.desc && Math.abs(e.v - p.value) < 0.005 && (e.p || '') === (p.payer || ''); }
  function qCount(p) { return st.all.filter(function (e) { return qSame(e, p); }).length; }
  function qPush(p, maybe) {
    var q = qGet();
    q.push({ id: Date.now() + '' + Math.floor(Math.random() * 1000), p: p, at: Date.now(), maybe: !!maybe, before: qCount(p) });
    qSet(q);
    renderPending();
    toast('Sem rede: guardada neste telemóvel. Sobe sozinha quando houver internet.');
  }
  function qFlush(manual) {
    if (qBusy || !CFG) return;
    var q = qGet().filter(function (i) { return !i.bad; });
    if (!q.length) { if (manual) toast('Nada por enviar.'); return; }
    if (navigator.onLine === false) { if (manual) toast('Ainda sem rede.', { err: true }); return; }
    qBusy = true; renderPending();
    var sent = 0, drop = function (id) { qSet(qGet().filter(function (i) { return i.id !== id; })); };
    function next() {
      var it = qGet().filter(function (i) { return !i.bad; })[0];
      if (!it) return done();
      ownUntil = Date.now() + 20000;
      return api('addExpense', [Object.assign({}, it.p, { by: ui.me || '' })]).then(function () {
        drop(it.id); sent++; return next();
      }, function (e) {
        if (e && e.net) {   // caiu outra vez: pode ter chegado mesmo assim
          var all = qGet(); all.forEach(function (i) { if (i.id === it.id) { i.maybe = true; i.before = qCount(it.p); } }); qSet(all);
          return done(true);
        }
        if (e && e.code === 'AUTH') { qBusy = false; showSetup('Este aparelho foi desligado. Entra outra vez com o teu nome e palavra-passe, ou pede um link novo.'); return; }
        var all2 = qGet(); all2.forEach(function (i) { if (i.id === it.id) i.bad = errMsg(e); }); qSet(all2);   // recusada pelo servidor: não bloqueia as outras
        return next();
      });
    }
    function done(failed) {
      qBusy = false; renderPending();
      if (sent) toast('Enviadas ' + sent + (sent === 1 ? ' despesa guardada sem rede ✓' : ' despesas guardadas sem rede ✓'));
      else if (failed && manual) toast('Ainda sem ligação ao servidor.', { err: true });
      return refresh();
    }
    // 1.º: o que pode já estar na folha (resposta perdida) confirma-se antes de reenviar
    var chain = Promise.resolve();
    if (q.some(function (i) { return i.maybe; })) {
      chain = api('getAll').then(function (d) {
        applyData(d);
        qSet(qGet().filter(function (i) { return !(i.maybe && qCount(i.p) > i.before); }));
      }, function () {});
    }
    chain.then(next);
  }
  function renderPending() {
    var c = $('#pendCard');
    if (!c) return;
    var q = qGet();
    c.textContent = '';
    c.hidden = !q.length;
    if (!q.length) return;
    var okN = q.filter(function (i) { return !i.bad; }).length;
    c.append(h('div', { class: 'card-h' }, h('div', null,
      h('div', { class: 'card-t', text: 'Por enviar · ' + q.length }),
      h('div', { class: 'card-sub', text: okN ? 'Guardadas neste telemóvel. Sobem sozinhas quando houver internet.' : 'O servidor recusou estas. Apaga-as e lança-as de novo.' }))));
    q.forEach(function (i) {
      c.append(h('div', { class: 'xrow', style: 'cursor:default' },
        h('span', { class: 'xl' }, h('span', { class: 'xt', text: i.p.desc }), h('span', { class: 'xs', text: fmtDate(i.p.date) + ' · ' + i.p.category + (i.bad ? ' · ' + i.bad : '') })),
        h('span', { class: 'xv' + (i.p.value < 0 ? ' neg' : ''), text: money(i.p.value) }),
        h('button', { type: 'button', class: 'ghost sm danger', text: 'Apagar', style: 'margin-left:8px', onclick: function () { qSet(qGet().filter(function (x) { return x.id !== i.id; })); renderPending(); } })));
    });
    if (okN) c.append(h('button', { type: 'button', class: 'ghost block', text: qBusy ? 'A enviar…' : 'Enviar agora', disabled: qBusy, onclick: function () { qFlush(true); } }));
  }
  window.addEventListener('online', function () { qFlush(); });
  function undoAdd(e) {
    call('deleteExpense', [e.r, orig(e)], function (r) { applyData(r.data); toast('Anulado'); });
  }

  function fillDatalist() {
    var dl = $('#descList');
    if (!dl) return;
    var seen = {}, out = [];
    st.all.slice().sort(function (a, b) { return b.r - a.r; }).forEach(function (e) {
      var k = e.s.trim().toLowerCase();
      if (k && !seen[k] && out.length < 150) { seen[k] = 1; out.push(e.s.trim()); }
    });
    dl.textContent = '';
    out.forEach(function (s) { dl.append(h('option', { value: s })); });
  }

  /* ====================== linhas de despesa e edição ====================== */

  function expMeta(e) {
    var parts = [fmtDate(e.d), e.c];
    if (e.h) parts.push(e.h);
    parts.push(payerName(e));
    if (e.x) parts.push(e.x);
    return parts.join(' · ');
  }
  function expRow(e) {
    return h('button', { class: 'xrow', type: 'button', onclick: function () { openEdit(e); }, 'aria-label': e.s + ', ' + money(e.v) + '. Editar' },
      h('span', { class: 'xl' }, h('span', { class: 'xt', text: e.s }), h('span', { class: 'xs', text: expMeta(e) })),
      h('span', { class: 'xv' + (e.v < 0 ? ' neg' : ''), text: money(e.v) }));
  }

  function openEdit(e) {
    pushSheet({
      kind: 'edit', title: 'Editar despesa',
      render: function (body) {
        var f = expenseForm(e, {
          submitLabel: 'Guardar alterações',
          onSubmit: function (p) {
            f.setBusy(true);
            call('updateExpense', [e.r, orig(e), p], function (r) {
              f.setBusy(false); applyData(r.data); closeSheet(); toast('Guardado ✓  ' + r.summary);
            }, function (er) { f.setBusy(false); handleErr(er); });
          },
          extra: [
            h('button', { type: 'button', class: 'ghost', text: 'Duplicar', onclick: function () { duplicate(e); } }),
            confirmBtn('Apagar', 'Toca outra vez para apagar', function () {
              call('deleteExpense', [e.r, orig(e)], function (r) {
                applyData(r.data); closeSheet();
                toast('Despesa apagada', { action: { label: 'Anular', fn: function () { restore(e); } } });
              });
            })
          ]
        });
        body.append(f.el);
      }
    });
  }
  function duplicate(e) {
    closeAllSheets();
    setTimeout(function () {
      showTab('add');
      addForm.fill(Object.assign({}, e, { d: todayStr() }));
      toast('Copiada: ajusta o que mudou e guarda');
    }, 60);
  }
  function restore(e) {
    call('addExpense', [{ date: e.d || todayStr(), value: e.v, desc: e.s, category: e.c, payer: e.p, split: e.x, room: e.h, notes: e.n, all: true }], function (r) {
      applyData(r.data); toast('Despesa reposta ✓');
    });
  }

  /** Lista de despesas numa gaveta (usada em todos os «ver as despesas por trás»). */
  function openList(title, pred, src) {
    pushSheet({
      kind: 'list', title: title, sort: 'date', limit: 60,
      render: function (body) {
        var s = sheetStack[sheetStack.length - 1];
        var items = (src || st.exp).filter(pred);
        items.sort(s.sort === 'value' ? function (a, b) { return b.v - a.v; } : function (a, b) { return (b.d || '').localeCompare(a.d || '') || b.r - a.r; });
        var total = Calc.sum(items);
        var card = h('div', { class: 'card' },
          h('div', { class: 'card-h' },
            h('div', null, h('div', { class: 'card-t', text: money(total) }), h('div', { class: 'card-sub', text: items.length + (items.length === 1 ? ' despesa' : ' despesas') })),
            h('div', { class: 'btn-row', style: 'margin:0' },
              h('button', { type: 'button', class: 'chip', 'aria-pressed': String(s.sort === 'date'), text: 'Data', onclick: function () { s.sort = 'date'; showSheet(true); } }),
              h('button', { type: 'button', class: 'chip', 'aria-pressed': String(s.sort === 'value'), text: 'Valor', onclick: function () { s.sort = 'value'; showSheet(true); } }))));
        if (!items.length) card.append(h('div', { class: 'empty', text: 'Sem despesas.' }));
        items.slice(0, s.limit).forEach(function (e) { card.append(expRow(e)); });
        if (items.length > s.limit) card.append(h('button', { type: 'button', class: 'ghost block', text: 'Mostrar mais', onclick: function () { s.limit += 60; showSheet(true); } }));
        body.append(card);
      }
    });
  }

  /* ====================== LOTE DE GASTOS PESSOAIS ====================== */

  function lastDayOf(y, m) { return new Date(y, m, 0).getDate(); }
  function p2(n) { return (n < 10 ? '0' : '') + n; }

  /** Gaveta para lançar, de uma vez, os gastos pessoais de um mês (um valor por categoria). */
  function openBatch() {
    pushSheet({
      kind: 'batch', title: 'Gastos pessoais do mês',
      render: function (body) {
        var t = todayStr(), ty = +t.slice(0, 4), tm = +t.slice(5, 7), td = +t.slice(8, 10);
        // ao início do mês é provável que se esteja a fechar o mês anterior
        var dy = td <= 7 ? (tm === 1 ? ty - 1 : ty) : ty, dm = td <= 7 ? (tm === 1 ? 12 : tm - 1) : tm;
        var who = segCtl('bw', [conf.p1, conf.p2], myName(), function () { hints(); });
        var msel = h('select', { 'aria-label': 'Mês' });
        var cy = ty, cm = tm;
        for (var i = 0; i < 13; i++) {
          msel.append(h('option', { value: cy + '-' + p2(cm), text: cap(MONTHS[cm - 1]) + ' de ' + cy }));
          cm--; if (cm === 0) { cm = 12; cy--; }
        }
        msel.value = dy + '-' + p2(dm);
        msel.addEventListener('change', function () { hints(); });
        var rows = {}, totalEl = h('div', { class: 'kv-r' }), err = h('div', { class: 'err-inline', role: 'alert' });
        var card = h('div', { class: 'card stack' },
          h('div', null, h('div', { class: 'lbl', style: 'margin-top:0', text: 'De quem são estes gastos' }), who.el),
          h('div', null, h('div', { class: 'lbl', text: 'Mês' }), msel),
          h('div', { class: 'hint', style: 'margin-top:0', text: 'Escreve só o que gastaste em cada categoria. O que deixares em branco não é lançado, e o que já estava lançado fica como está (soma-se).' }));
        var list = h('div');
        conf.pcats.forEach(function (c) {
          var inp = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', 'aria-label': c });
          var sub = h('span', { class: 'kv-s' });
          rows[c] = { inp: inp, sub: sub };
          inp.addEventListener('input', total);
          list.append(h('div', { class: 'brow' }, h('span', null, h('span', { class: 'kv-l', text: c }), sub), h('div', { class: 'amt-sm' }, inp, h('span', { text: '€' }))));
        });
        card.append(list, totalEl);
        var save = h('button', { type: 'button', class: 'primary', text: 'Guardar tudo' });
        card.append(err, save);
        body.append(card);

        function ym() { var v = msel.value; return [+v.slice(0, 4), +v.slice(5, 7)]; }
        function hints() {
          var p = ym(), key = p[0] * 100 + p[1];
          conf.pcats.forEach(function (c) {
            var done = Calc.sum(st.pexp.filter(function (e) { return e.y * 100 + e.m === key && Calc.ownerOf(e, conf) === (same(who.get(), conf.p2) ? 2 : 1) && e.c === c; }));
            rows[c].sub.textContent = Math.abs(done) > 0.005 ? 'já lançado: ' + money(done) : '';
          });
        }
        function total() {
          var sum = 0, n = 0, bad = false;
          conf.pcats.forEach(function (c) {
            var t = rows[c].inp.value.trim();
            if (!t) return;
            var v = parseNum(t);
            if (!isFinite(v) || v === 0) { bad = true; return; }
            sum += v; n++;
          });
          totalEl.textContent = '';
          totalEl.append(h('span', { class: 'kv-l', text: n ? 'A lançar' : 'Nada para lançar' }), h('b', { text: n ? money(sum) + ' · ' + n + (n === 1 ? ' categoria' : ' categorias') : '' }));
          return { sum: sum, n: n, bad: bad };
        }
        hints(); total();
        save.addEventListener('click', function () {
          if (busy) return;
          var tt = total();
          if (tt.bad) { err.textContent = 'Há um valor inválido (usa números; negativo para reembolso).'; return; }
          if (!tt.n) { err.textContent = 'Escreve pelo menos um valor.'; return; }
          err.textContent = '';
          var p = ym(), last = lastDayOf(p[0], p[1]);
          var day = (p[0] === ty && p[1] === tm) ? Math.min(td, last) : last;   // nunca com data futura
          var date = p[0] + '-' + p2(p[1]) + '-' + p2(day), me = who.get();
          var out = [];
          conf.pcats.forEach(function (c) {
            var t = rows[c].inp.value.trim();
            if (!t) return;
            out.push({ date: date, category: c, desc: c + ' · ' + MONTHS[p[1] - 1], value: parseNum(t), payer: me, split: me === conf.p1 ? conf.splitP1 : conf.splitP2, room: '', notes: '' });
          });
          busy = true; save.disabled = true; save.textContent = 'A guardar…';
          call('addExpenses', [out, true], function (r) {
            busy = false; save.disabled = false; save.textContent = 'Guardar tudo';
            applyData(r.data); closeSheet(); toast('Guardado ✓  ' + r.summary);
          }, function (e) {
            busy = false; save.disabled = false; save.textContent = 'Guardar tudo';
            if (e && /desconhecido/i.test(e.message || '')) toast('O servidor ainda não está na versão 5.', { err: true }); else handleErr(e);
          });
        });
      }
    });
  }

  /* ====================== gráficos ====================== */

  var PLOT = 168;

  function gcolor(i) { return i < 0 ? 'var(--gray)' : 'var(--s' + ((i % 8) + 1) + ')'; }
  function niceScale(max) {
    var raw = max / 4, mag = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / mag;
    var step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
    var n = Math.ceil(max / step - 1e-9);
    return { step: step, n: n, max: step * n };
  }
  function axisLabel(v) { return v >= 10000 ? nf0.format(v / 1000) + 'k' : nf0.format(v); }

  /**
   * Colunas verticais. kind: 'stack' (empilhadas) ou 'cluster' (lado a lado).
   * buckets: [{ key, label, parts:[{ v, color }] }]
   */
  function colChart(o) {
    var buckets = o.buckets, kind = o.kind;
    var maxV = 1;
    buckets.forEach(function (b) {
      var m = kind === 'stack' ? b.parts.reduce(function (a, p) { return a + Math.max(0, p.v); }, 0) : Math.max.apply(null, [0].concat(b.parts.map(function (p) { return p.v; })));
      if (m > maxV) maxV = m;
    });
    var sc = niceScale(maxV);
    var root = h('div', { class: 'chart' + (o.selected != null ? ' has-sel' : ''), style: 'height:' + (PLOT + 22) + 'px;margin-top:12px' });
    var grid = h('div', { class: 'grid', style: 'height:' + PLOT + 'px' });
    for (var i = 0; i <= sc.n; i++) {
      grid.append(h('div', { class: 'gl' + (i === 0 ? ' base' : ''), style: 'bottom:' + Math.round(i * sc.step / sc.max * PLOT) + 'px' }, h('span', { text: axisLabel(i * sc.step) })));
    }
    var cols = h('div', { class: 'cols' });
    var hpx = function (v) { return Math.max(2, Math.round(v / sc.max * PLOT)); };
    buckets.forEach(function (b) {
      var inner;
      if (kind === 'stack') {
        var pos = b.parts.filter(function (p) { return p.v > 0.005; });
        inner = h('span', { class: 'stk' }, pos.map(function (p, i2) {
          return h('i', { class: i2 === pos.length - 1 ? 'cap' : '', style: 'height:' + hpx(p.v) + 'px;background:' + p.color });
        }));
      } else {
        inner = h('span', { class: 'cluster' }, b.parts.map(function (p) {
          return h('i', { style: 'height:' + (p.v > 0.005 ? hpx(p.v) : 0) + 'px;background:' + p.color });
        }));
      }
      var btn = h('button', {
        class: 'colb', type: 'button', 'aria-pressed': String(b.key === o.selected), 'aria-label': o.aria(b),
        onclick: function () { if (o.onSelect) o.onSelect(b); },
        onpointerenter: function (ev) { if (ev.pointerType === 'mouse' && o.onHover) o.onHover(b); },
        onpointerleave: function (ev) { if (ev.pointerType === 'mouse' && o.onHover) o.onHover(null); },
        onfocus: function () { if (o.onHover) o.onHover(b); },
        onblur: function () { if (o.onHover) o.onHover(null); }
      }, h('span', { class: 'barwrap', style: 'height:' + PLOT + 'px' }, inner), h('span', { class: 'xl-lab', text: b.label }));
      cols.append(btn);
    });
    root.append(grid, cols);
    return root;
  }


  /**
   * Linhas com pontos (uma linha por série). buckets: [{ key, label, parts:[{ name, v|null, color }] }].
   * Cada coluna é um botão (toque/passagem do rato) que mostra os valores nesse ponto.
   * o.scrub: muitos pontos (dias) → arrastar o dedo em vez de um botão por ponto.
   */
  function lineChart(o) {
    var buckets = o.buckets, n = buckets.length, ns = buckets[0].parts.length, maxV = 1;
    buckets.forEach(function (b) { b.parts.forEach(function (p) { if (p.v != null && p.v > maxV) maxV = p.v; }); });
    var sc = niceScale(maxV);
    var root = h('div', { class: 'chart linechart', style: 'height:' + (PLOT + 22) + 'px;margin-top:12px' });
    var grid = h('div', { class: 'grid', style: 'height:' + PLOT + 'px' });
    for (var i = 0; i <= sc.n; i++) {
      grid.append(h('div', { class: 'gl' + (i === 0 ? ' base' : ''), style: 'bottom:' + Math.round(i * sc.step / sc.max * PLOT) + 'px' }, h('span', { text: axisLabel(i * sc.step) })));
    }
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'lc-svg'); svg.setAttribute('viewBox', '0 0 ' + (n * 100) + ' ' + PLOT);
    svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true'); svg.style.height = PLOT + 'px';
    var yOf = function (v) { return PLOT - Math.round(Math.max(0, v) / sc.max * PLOT); };
    var lastIdx = [];
    for (var si = 0; si < ns; si++) {
      var segs = [[]], color = buckets[0].parts[si].color; lastIdx[si] = -1;
      buckets.forEach(function (b, bi) {
        var p = b.parts[si];
        if (p.v == null) { if (segs[segs.length - 1].length) segs.push([]); return; }
        segs[segs.length - 1].push(((bi + 0.5) * 100) + ',' + yOf(p.v)); lastIdx[si] = bi;
      });
      segs.forEach(function (sg) {
        if (sg.length < 2) return;
        var pl = document.createElementNS(NS, 'polyline');
        pl.setAttribute('points', sg.join(' ')); pl.setAttribute('fill', 'none'); pl.setAttribute('stroke-width', '2');
        pl.setAttribute('stroke-linejoin', 'round'); pl.setAttribute('stroke-linecap', 'round'); pl.setAttribute('vector-effect', 'non-scaling-stroke');
        pl.style.stroke = color; svg.appendChild(pl);
      });
    }
    var cols = h('div', { class: 'cols' });
    buckets.forEach(function (b, bi) {
      var dots = h('span', { class: 'barwrap lc-w', style: 'height:' + PLOT + 'px' });
      b.parts.forEach(function (p, si2) {
        if (p.v == null) return;
        if (o.scrub && bi !== lastIdx[si2]) return;
        dots.append(h('i', { class: 'pt', style: 'bottom:' + Math.round(Math.max(0, p.v) / sc.max * PLOT) + 'px;background:' + p.color }));
      });
      cols.append(h('button', {
        class: 'colb', type: 'button', 'aria-pressed': String(b.key === o.selected), 'aria-label': o.aria(b), tabindex: o.scrub ? '-1' : '0',
        onclick: function () { if (o.onSelect) o.onSelect(b); },
        onpointerenter: function (ev) { if (!o.scrub && ev.pointerType === 'mouse' && o.onHover) o.onHover(b); },
        onpointerleave: function (ev) { if (!o.scrub && ev.pointerType === 'mouse' && o.onHover) o.onHover(null); },
        onfocus: function () { if (o.onHover) o.onHover(b); },
        onblur: function () { if (o.onHover) o.onHover(null); }
      }, dots, h('span', { class: 'xl-lab', text: b.label })));
    });
    if (o.scrub) {
      var pick = function (ev) {
        var r = cols.getBoundingClientRect(), ix = Math.max(0, Math.min(n - 1, Math.floor((ev.clientX - r.left) / r.width * n)));
        if (o.onHover) o.onHover(buckets[ix]);
      };
      cols.addEventListener('pointerdown', pick);
      cols.addEventListener('pointermove', function (ev) { if (ev.pointerType === 'mouse' || ev.buttons) pick(ev); });
      cols.addEventListener('pointerleave', function (ev) { if (ev.pointerType === 'mouse' && o.onHover) o.onHover(null); });
    }
    root.append(grid, svg, cols);
    return root;
  }

  /** Gasto acumulado dia a dia no mês escolhido, contra o mês anterior. */
  function paceBuckets(list, y, m) {
    var t = todayStr(), isCur = y === +t.slice(0, 4) && m === +t.slice(5, 7), cd = +t.slice(8, 10);
    var py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1, dim = lastDayOf(y, m), pdim = lastDayOf(py, pm), N = Math.max(dim, pdim);
    var cum = function (yy, mm, limit) {
      var daily = [], k;
      for (k = 0; k < 31; k++) daily.push(0);
      list.forEach(function (e) { if (e.y === yy && e.m === mm) daily[Math.max(1, +e.d.slice(8, 10)) - 1] += e.v; });
      var out = [], acc = 0;
      for (k = 1; k <= N; k++) { if (k > limit) { out.push(null); continue; } acc += daily[k - 1]; out.push(acc); }
      return out;
    };
    var a = cum(y, m, isCur ? cd : dim), b = cum(py, pm, pdim);
    var hasPrev = b[pdim - 1] > 0.005, hasCur = a.some(function (v) { return v != null && v > 0.005; });
    if (!hasPrev && !hasCur) return null;
    var out = [];
    for (var i = 0; i < N; i++) {
      var parts = [{ name: cap(MONTHS[m - 1]), v: a[i], color: 'var(--s1)' }];
      if (hasPrev) parts.push({ name: cap(MONTHS[pm - 1]), v: b[i], color: 'var(--gray)' });
      out.push({ key: i + 1, day: i + 1, label: (i === 0 || (i + 1) % 5 === 0) ? String(i + 1) : '', parts: parts });
    }
    return out;
  }
  function paceCard(list, y, m) {
    var bk = paceBuckets(list, y, m);
    if (!bk) return null;
    var host = h('div'), ro = h('div', { class: 'readout', 'aria-live': 'polite' }), tbl = false;
    var lastCur = null;
    bk.forEach(function (b) { if (b.parts[0].v != null) lastCur = b; });
    var show = function (b) {
      ro.textContent = '';
      b = b || lastCur || bk[bk.length - 1];
      ro.append(h('b', { text: 'Dia ' + b.day }));
      b.parts.forEach(function (p) { if (p.v != null) ro.append(' ', h('span', { class: 'ro-g' }, h('i', { class: 'swatch', style: 'background:' + p.color }), p.name + ' ' + money0(p.v))); });
    };
    var draw = function () {
      host.textContent = '';
      if (tbl) {
        var days = [7, 14, 21, 28].filter(function (x) { return x <= bk.length; }).concat([bk.length]).filter(function (x, i, arr) { return arr.indexOf(x) === i; });
        host.append(h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
          h('thead', null, h('tr', null, [h('th', { scope: 'col', text: 'Até ao dia' })].concat(bk[0].parts.map(function (p) { return h('th', { scope: 'col', text: p.name }); })))),
          h('tbody', null, days.map(function (dy) {
            return h('tr', null, h('td', { text: String(dy) }), bk[dy - 1].parts.map(function (p) { return h('td', { text: p.v == null ? '—' : money0(p.v) }); }));
          })))));
      } else {
        host.append(lineChart({ buckets: bk, scrub: true, aria: function (b) { return 'Dia ' + b.day + ': ' + b.parts.map(function (p) { return p.name + ' ' + (p.v == null ? '—' : money0(p.v)); }).join(', '); }, onHover: show }), ro);
        show(null);
      }
    };
    var btn = h('button', { type: 'button', class: 'ghost sm', text: 'Tabela', onclick: function () { tbl = !tbl; btn.textContent = tbl ? 'Gráfico' : 'Tabela'; draw(); } });
    var card = h('div', { class: 'card' }, cardHead('Ritmo do mês', 'Gasto acumulado, dia a dia' + (bk[0].parts.length > 1 ? ' · a cinzento, ' + bk[0].parts[1].name.toLowerCase() : ''), easy() ? null : btn), host);
    draw();
    return card;
  }

  function rankList(items, total) {
    var max = Math.max.apply(null, [1].concat(items.map(function (i) { return Math.abs(i.total); })));
    return items.map(function (i) {
      var share = total > 0 ? pct(i.total / total) : '';
      return h('button', { class: 'rk', type: 'button', onclick: i.onclick, 'aria-label': i.name + ': ' + money(i.total) + (share ? ', ' + share : '') + '. Ver despesas' },
        h('span', { class: 'rk-top' }, h('span', { class: 'rk-name', text: i.name }), h('span', { class: 'rk-val' }, money(i.total), share ? h('small', { text: share }) : null)),
        h('span', { class: 'rk-bar', style: 'width:' + (Math.max(0, i.total) / max * 100) + '%;background:' + i.color }));
    });
  }

  function legendRow(color, name, sub, value, onclick) {
    return h('button', { class: 'legend-row', type: 'button', onclick: onclick, 'aria-label': name + ': ' + value + '. Ver despesas' },
      h('i', { class: 'swatch', style: 'background:' + color }),
      h('span', null, h('span', { class: 'nm', text: name }), h('br'), h('span', { class: 'sb', text: sub })),
      h('span', { class: 'vl', text: value }),
      chevron());
  }
  function chevron() {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'chev'); s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', 'M9 6l6 6-6 6'); s.append(p);
    return s;
  }
  function chip(label, pressed, onclick, swatchColor) {
    return h('button', { class: 'chip', type: 'button', 'aria-pressed': String(!!pressed), onclick: onclick },
      swatchColor ? h('i', { class: 'swatch', style: 'background:' + swatchColor }) : null, label);
  }
  function cardHead(title, sub, actions) {
    return h('div', { class: 'card-h' }, h('div', null, h('div', { class: 'card-t', text: title }), sub ? h('div', { class: 'card-sub', text: sub }) : null), actions || null);
  }

  /* ====================== ORÇAMENTO E POUPANÇA ====================== */

  /** Texto com *negrito* (partes entre asteriscos). */
  function rich(str, tag) {
    var p = h(tag || 'p');
    String(str).split('*').forEach(function (t, i) { if (t) p.append(i % 2 ? h('b', { text: t }) : document.createTextNode(t)); });
    return p;
  }

  /** Explicação das dívidas em frases curtas (a tabela fica escondida por baixo). */
  function debtStory(s) {
    var R = s.rows, p1 = conf.p1, p2 = conf.p2, m = money, items = [];
    var joint = conf.joint.toLowerCase();
    var l1 = 'Do bolso, *' + p1 + '* pagou *' + m(R.direct[0]) + '* e *' + p2 + '* pagou *' + m(R.direct[1]) + '*.';
    if (s.joint > 0.005) l1 += ' A ' + joint + ' pagou *' + m(s.joint) + '*: é dos dois, por isso não cria dívida.';
    items.push(l1);
    var only = [];
    if (R.only[0] > 0.005) only.push('*' + m(R.only[0]) + '* só de ' + p1);
    if (R.only[1] > 0.005) only.push('*' + m(R.only[1]) + '* só de ' + p2);
    if (only.length) items.push('Há despesas que são só de um deles (' + only.join(' e ') + '): cada um paga as suas.');
    var d1 = R.diff[0];
    items.push('Contando só as despesas, ' + (Math.abs(d1) < 0.005 ? 'estão quites.' : '*' + (d1 > 0 ? p2 : p1) + '* deve *' + m(Math.abs(d1)) + '* a ' + (d1 > 0 ? p1 : p2) + '.'));
    var tr = [];
    if (R.sent[0] > 0.005) tr.push('*' + p1 + '* enviou *' + m(R.sent[0]) + '* a ' + p2);
    if (R.recv[0] > 0.005) tr.push('*' + p2 + '* enviou *' + m(R.recv[0]) + '* a ' + p1);
    if (tr.length) items.push('Já fizeram transferências: ' + tr.join(' e ') + '.');
    items.push('Por isso: ' + (s.quits ? '*estão quites*.' : '*' + s.text + ' ' + m(s.value) + '*.'));
    return h('div', { class: 'story' }, items.map(function (t) { return rich(t); }));
  }

  /** Cartão do Painel: gasto corrente vs. orçamento, poupança e conta conjunta. */
  function budgetCard() {
    if (st.legacy || st.serverV < 4) return null;
    var today = todayStr(), B = Calc.budget(st.exp, bud, conf, today);
    var goSet = function () { st.setFocus = 'budget'; showTab('set'); };
    if (!B.has) {
      return h('div', { class: 'card' }, cardHead('Orçamento da casa', 'Opcional'),
        h('p', { class: 'muted', style: 'margin:0 0 6px', text: 'Diz quanto entra por mês na conta conjunta e a app mostra se estão dentro do previsto.' }),
        h('button', { type: 'button', class: 'ghost block', text: 'Definir orçamento', onclick: goSet }));
    }
    var oneoff = B.oneoff;
    var isRun = function (e) { return oneoff.indexOf(Calc.groupOf(conf, e.c)) < 0; };
    var ty = +today.slice(0, 4), tm = +today.slice(5, 7);
    var card = h('div', { class: 'card', id: 'budgetCard' },
      cardHead('Orçamento da casa', 'Mês atual e últimos meses · não depende do filtro', h('button', { type: 'button', class: 'ghost sm', text: 'Ajustar', onclick: goSet })));

    /* este mês */
    var col = B.status === 'over' ? 'var(--err)' : 'var(--accent)';
    var msg = B.status === 'over' ? 'Passaram o orçamento em *' + money0(-B.left) + '*.'
      : B.status === 'pace' ? 'A gastar mais depressa do que o previsto para esta altura do mês, mas ainda dentro do orçamento (faltam *' + money0(B.left) + '*).'
      : 'Dentro do ritmo: faltam *' + money0(B.left) + '* até ao orçamento.';
    card.append(h('div', { class: 'lbl', style: 'margin-top:6px', text: 'Este mês · ' + MONTHS[tm - 1] }),
      h('div', { class: 'bud-big' }, h('b', { text: money0(B.spentNow) }), ' de ' + money0(B.monthly)),
      h('div', { class: 'meter', role: 'img', 'aria-label': money0(B.spentNow) + ' de ' + money0(B.monthly) + ' do orçamento deste mês' },
        h('i', { style: 'width:' + Math.min(100, B.used * 100) + '%;background:' + col }), h('s', { style: 'left:' + (B.dayFrac * 100) + '%' })),
      rich(msg, 'div'),
      h('div', { class: 'hint', text: 'O traço marca o ritmo certo para esta altura do mês.' + (B.oneNow > 0.005 ? ' Fora disto, ' + money0(B.oneNow) + ' em compras pontuais (' + oneoff.join(', ') + ') que não contam.' : '') }),
      h('button', { type: 'button', class: 'kpi-go link', text: 'Ver as despesas do mês ›', onclick: function () { openList('Gasto corrente · ' + MONTHS[tm - 1], function (e) { return e.y === ty && e.m === tm && isRun(e); }); } }));

    /* mês a mês */
    var shown = B.months.slice(-6).reverse();
    if (shown.length) {
      var maxV = Math.max.apply(null, [B.monthly].concat(shown.map(function (x) { return x.v; })));
      var list = h('div', { class: 'bm-list' });
      shown.forEach(function (x) {
        list.append(h('button', { type: 'button', class: 'bm', 'aria-label': cap(MONTHS[x.m - 1]) + ' de ' + x.y + ': ' + money0(x.v) + (x.over ? ', acima do orçamento' : '') + '. Ver despesas',
          onclick: function () { openList('Gasto corrente · ' + MONTHS[x.m - 1] + ' de ' + x.y, function (e) { return e.y === x.y && e.m === x.m && isRun(e); }); } },
          h('span', { class: 'bm-l', text: cap(MS[x.m - 1]) + (x.y !== ty ? ' ' + String(x.y).slice(2) : '') }),
          h('span', { class: 'bm-track' }, h('i', { style: 'width:' + (x.v / maxV * 100) + '%;background:' + (x.over ? 'var(--err)' : 'var(--accent)') }), h('s', { style: 'left:' + (B.monthly / maxV * 100) + '%' })),
          h('span', { class: 'bm-v', text: money0(x.v) + (x.over ? ' ▲' : '') })));
      });
      card.append(h('div', { class: 'lbl', text: 'Mês a mês' }), list, h('div', { class: 'hint', text: 'O traço é o orçamento (' + money0(B.monthly) + '). ▲ = acima. Compras pontuais não entram.' }));
    }

    /* números-chave */
    var kv = h('div', { class: 'kv' });
    var row = function (l, v, sub) { kv.append(h('div', { class: 'kv-r' }, h('span', null, h('span', { class: 'kv-l', text: l }), sub ? h('span', { class: 'kv-s', text: sub }) : null), h('b', { text: v }))); };
    if (B.avgN) {
      var gap = B.monthly - B.avg;
      row('Média mensal corrente', money0(B.avg), B.avgN + (B.avgN === 1 ? ' mês' : ' meses') + ' · ' + pct(B.avg / B.monthly) + ' do orçamento · ' + (gap >= 0 ? 'sobram ' + money0(gap) : 'faltam ' + money0(-gap)) + ' por mês');
    }
    if (B.doneMonths) row('Meses acima do orçamento', B.overCount + ' de ' + B.doneMonths, 'só meses já acabados');
    if (B.balNow !== null && B.avg > 0) {
      row('A conta conjunta cobre', nf1.format(B.cover) + ' meses', 'de gasto corrente médio · saldo ' + (B.est ? 'estimado' : 'indicado') + ' de ' + money0(B.balNow));
      row('Colchão de segurança', money0(B.avg) + ' a ' + money0(B.avg * 2), '1 a 2 meses de gasto corrente médio');
    }
    if (kv.childNodes.length) card.append(h('div', { class: 'lbl', text: 'Em resumo' }), kv);

    return card;
  }

  /** Definições: entrada na conta conjunta, saldo de referência, compras pontuais e categorias pessoais. */
  function budgetSettingsCard() {
    var card = h('div', { class: 'card stack', id: 'budCard' }, cardHead('Conta conjunta', 'Opcional · igual nos dois telemóveis'));
    if (st.legacy || st.serverV < 4) {
      card.append(h('div', { class: 'muted', text: 'Precisa do servidor na versão 5. Abre o Apps Script da folha, substitui o conteúdo de Código.gs pelo ficheiro novo e, em Implementar › Gerir implementações, escolhe o lápis, «Nova versão» e Implementar. O endereço e o código mantêm-se.' }));
      return card;
    }
    var B = bud || {};
    var inputs = {};
    var fld = function (key, name, ph) {
      var inp = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: ph || '—', 'aria-label': name });
      inp.value = typeof B[key] === 'number' ? numStr(B[key]) : '';
      inputs[key] = inp;
      return h('div', { class: 'fld' }, h('span', { class: 'fl', text: name }), h('div', { class: 'amt-sm' }, inp, h('span', { text: key === 'inDay' ? '' : '€' })));
    };
    var pair = function (k1, k2) { return h('div', { class: 'pair' }, fld(k1, conf.p1), fld(k2, conf.p2)); };
    var live2 = h('div', { class: 'hint' }), live3 = h('div', { class: 'hint' });
    var upd = function () {
      var num = function (k) { var v = parseNum(inputs[k].value); return isFinite(v) && v >= 0 ? v : null; };
      var a = num('in1'), b = num('in2');
      var t2 = '';
      if (a !== null && b !== null && a + b > 0) {
        t2 = conf.p1 + ' ' + pct(a / (a + b)) + ' · ' + conf.p2 + ' ' + pct(b / (a + b)) + ' (total ' + money0(a + b) + ')';
      }
      live2.textContent = t2;
      var bal = parseNum(inputs.bal.value), t3 = '';
      if (inputs.bal.value.trim() && isFinite(bal) && inputs.balDate.value) {
        var d = parseNum(inputs.inDay.value);
        var est = Calc.jointEstimate(st.exp, { bal: bal, balDate: inputs.balDate.value, in1: a || 0, in2: b || 0, inDay: isFinite(d) ? d : 1 }, conf, todayStr());
        if (est) t3 = 'Estimativa de hoje: ' + money(est.est) + ' (' + est.n + (est.n === 1 ? ' entrada' : ' entradas') + ' e ' + money0(est.spent) + ' pagos pela conta conjunta desde essa data).';
      }
      live3.textContent = t3;
    };
    var one = {};
    Calc.oneoffGroups(conf, B).forEach(function (g) { one[g] = 1; });
    var chips = h('div', { class: 'chips', style: 'flex-wrap:wrap;overflow:visible;margin-top:2px' });
    conf.groups.forEach(function (g) {
      var b = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(!!one[g]), text: g });
      b.addEventListener('click', function () { one[g] = one[g] ? 0 : 1; b.setAttribute('aria-pressed', String(!!one[g])); });
      chips.append(b);
    });
    var dateIn = h('input', { type: 'date', 'aria-label': 'Data do saldo' });
    dateIn.value = B.balDate || todayStr();
    inputs.balDate = dateIn;
    var balRow = h('div', { class: 'pair' }, fld('bal', 'Saldo', 'ex.: 0'), h('div', { class: 'fld' }, h('span', { class: 'fl', text: 'A (data)' }), dateIn));

    var err = h('div', { class: 'err-inline', id: 'budErr', role: 'alert' });
    var save = h('button', { type: 'button', class: 'primary', text: 'Guardar' });
    card.append(
      h('div', { class: 'hint', style: 'margin-top:0', text: 'Fica guardado na folha e os dois veem estes valores.' }),
      h('div', { class: 'lbl', style: 'margin-top:14px', text: 'Quanto entra por mês na conta conjunta' }), pair('in1', 'in2'), live2,
      h('div', { class: 'lbl', text: 'Dia do mês em que entra' }), h('div', { class: 'pair' }, fld('inDay', 'Dia (1 a 28)', '1'), h('div')),
      h('div', { class: 'lbl', text: 'Saldo da conta conjunta (só uma vez)' }), balRow, live3,
      h('div', { class: 'hint', text: 'Escreve o saldo que vês no banco e a data. A partir daí a app estima o saldo sozinha (entradas − despesas pagas pela conta conjunta): não tens de o andar a atualizar. Se a conta ainda não existe, escreve 0 e a data em que vai abrir.' }),
      h('div', { class: 'lbl', text: 'Compras pontuais (não contam para o orçamento mensal)' }), chips,
      h('div', { class: 'hint', text: 'Ex.: mobília e eletrodomésticos. Servem para ver só o gasto do dia a dia contra o orçamento.' }));

    if (st.serverV >= 8) card.append(h('div', { class: 'lbl', text: 'Avisar quando o saldo estimado baixar de' }), h('div', { class: 'pair' }, fld('minBal', 'Saldo mínimo', '0'), h('div')),
      h('div', { class: 'hint', text: 'Os dois recebem uma notificação, uma vez, quando a conta conjunta ficar abaixo deste valor. Em branco, avisa só quando ficar sem dinheiro. Precisa do saldo preenchido em cima.' }));

    /* categorias de gastos pessoais */
    var pc = null;
    if (st.serverV >= 5 && conf.pcats) {
      pc = conf.pcats.slice();
      var usedP = {};
      st.all.forEach(function (e) { usedP[e.c] = 1; });
      var pcHost = h('div', { class: 'chips', style: 'flex-wrap:wrap;overflow:visible;margin-top:2px' });
      var pcErr = h('div', { class: 'err-inline', role: 'alert' });
      var pcIn = h('input', { type: 'text', autocomplete: 'off', maxLength: 30, placeholder: 'Nova categoria pessoal…', 'aria-label': 'Nova categoria pessoal' });
      var drawPc = function () {
        pcHost.textContent = '';
        pc.forEach(function (c) {
          var locked = !!usedP[c];
          pcHost.append(h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', title: locked ? 'Já tem despesas: não dá para tirar' : 'Tirar', 'aria-label': locked ? c + ' (tem despesas)' : 'Tirar ' + c, disabled: false,
            onclick: function () {
              if (locked) { pcErr.textContent = '«' + c + '» já tem despesas, por isso não dá para a tirar.'; return; }
              if (pc.length <= 1) { pcErr.textContent = 'Tem de ficar pelo menos uma categoria.'; return; }
              pcErr.textContent = ''; pc = pc.filter(function (x) { return x !== c; }); drawPc();
            } }, c + (locked ? '' : '  ✕')));
        });
      };
      var addPc = function () {
        var t = pcIn.value.trim();
        if (!t) return;
        if (t.length > 30) { pcErr.textContent = 'Máximo de 30 letras.'; return; }
        if (conf.cats.some(function (c) { return same(c, t); })) { pcErr.textContent = '«' + t + '» já é uma categoria da casa.'; return; }
        if (pc.some(function (c) { return same(c, t); })) { pcErr.textContent = 'Essa já existe.'; return; }
        if (pc.length >= 15) { pcErr.textContent = 'No máximo 15 categorias pessoais.'; return; }
        pcErr.textContent = ''; pc.push(t); pcIn.value = ''; drawPc();
      };
      pcIn.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); addPc(); } });
      drawPc();
      card.append(h('div', { class: 'lbl', text: 'Categorias dos gastos pessoais' }), pcHost,
        h('div', { class: 'btn-row' }, pcIn, h('button', { type: 'button', class: 'ghost', style: 'flex:none', text: 'Juntar', onclick: addPc })), pcErr,
        h('div', { class: 'hint', text: 'Servem para lançar os gastos de cada um (lazer, roupa…). Uma categoria com despesas não se pode tirar. Só ficam guardadas quando carregas em «Guardar».' }));
    } else {
      card.append(h('div', { class: 'lbl', text: 'Gastos pessoais' }),
        h('div', { class: 'muted', text: 'Para lançar os gastos de cada um atualiza o servidor para a versão 5: substitui o Código.gs pelo ficheiro novo e, em Implementar › Gerir implementações, lápis › «Nova versão» › Implementar.' }));
    }
    card.append(err, save);

    ['in1', 'in2', 'bal', 'inDay'].forEach(function (k) { inputs[k].addEventListener('input', upd); });
    inputs.balDate.addEventListener('change', upd);
    upd();
    save.addEventListener('click', function () {
      if (busy) return;
      var out = {}, bad = '';
      [['in1', conf.p1 + ' (entrada)'], ['in2', conf.p2 + ' (entrada)'], ['bal', 'saldo'], ['inDay', 'dia da entrada'], ['minBal', 'saldo mínimo']].forEach(function (f) {
        if (!inputs[f[0]]) return;
        var t = inputs[f[0]].value.trim();
        if (!t) { out[f[0]] = null; return; }
        var n = parseNum(t);
        if (!isFinite(n) || (n < 0 && f[0] !== 'bal')) { bad = bad || 'Valor inválido em ' + f[1] + '.'; return; }
        if (f[0] === 'inDay' && (n < 1 || n > 28 || Math.floor(n) !== n)) { bad = bad || 'O dia tem de ser um número de 1 a 28.'; return; }
        out[f[0]] = Math.round(n * 100) / 100;
      });
      if (bad) { err.textContent = bad; return; }
      err.textContent = '';
      out.sav1 = null; out.sav2 = null;                       // campo antigo, já não existe
      out.balDate = out.bal === null ? null : (inputs.balDate.value || todayStr());
      out.oneoff = conf.groups.reduce(function (a, g, i) { return a + (one[g] ? Math.pow(2, i) : 0); }, 0);
      if (pc) out.pcats = pc;
      busy = true; save.disabled = true;
      call('setBudget', [out], function (r) { busy = false; save.disabled = false; applyData(r.data); toast('Guardado ✓'); }, function (e) {
        busy = false; save.disabled = false;
        if (e && /desconhecido/i.test(e.message || '')) toast('O servidor ainda não está na versão certa.', { err: true }); else handleErr(e);
      });
    });
    return card;
  }

  /* ====================== PAINEL ====================== */

  function periodName() {
    var d = st.dash;
    if (d.year === 'all') return 'todo o período';
    return d.month ? MONTHS[d.month - 1] + ' de ' + d.year : String(d.year);
  }

  /** Dois cartões pequenos: saldo estimado da conta conjunta e quem deve a quem. */
  function whereCard() {
    if (st.legacy || st.serverV < 4) return null;
    var today = todayStr(), B = Calc.budget(st.exp, bud, conf, today), s = Calc.settle(st.all, st.tr, conf);
    var goSet = function () { st.setFocus = 'budget'; showTab('set'); };
    var box = h('div', { class: 'kpis', id: 'whereCard' });
    if (B.est) {
      box.append(h('button', { class: 'kpi', type: 'button', onclick: openBalance, 'aria-label': 'Conta conjunta, estimado: ' + money0(B.est.est) + '. Tocar para acertar com o banco' },
        h('div', { class: 'kpi-l', text: 'Conta conjunta' }), h('div', { class: 'kpi-v', text: '≈ ' + money0(B.est.est) }),
        h('div', { class: 'kpi-s', text: B.cover !== null ? 'cobre ' + nf1.format(B.cover) + ' meses' : 'estimado' })));
    } else {
      box.append(h('button', { class: 'kpi', type: 'button', onclick: goSet },
        h('div', { class: 'kpi-l', text: 'Conta conjunta' }), h('div', { class: 'kpi-v', text: 'Definir' }), h('div', { class: 'kpi-s', text: 'indica o saldo uma vez' })));
    }
    box.append(h('button', { class: 'kpi', type: 'button', onclick: function () { showTab('debt'); } },
      h('div', { class: 'kpi-l', text: 'Quem deve a quem' }), h('div', { class: 'kpi-v', text: s.quits ? 'Quites' : money(s.value) }),
      h('div', { class: 'kpi-s', text: s.quits ? 'nada para acertar' : s.text })));
    return box;
  }

  /** Gaveta para acertar a estimativa da conta conjunta com o saldo real do banco. */
  function openBalance() {
    pushSheet({
      kind: 'balance', title: 'Acertar o saldo da conta conjunta',
      render: function (body) {
        var today = todayStr(), est = Calc.jointEstimate(st.exp, bud, conf, today);
        var inp = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', 'aria-label': 'Saldo no banco' });
        inp.value = est ? numStr(est.est) : '';
        var err = h('div', { class: 'err-inline', role: 'alert' });
        var save = h('button', { type: 'button', class: 'primary', text: 'Guardar saldo de hoje' });
        body.append(h('div', { class: 'card stack' },
          h('div', { class: 'muted', text: est ? 'A app estimou ' + money(est.est) + ' (saldo de ' + money0(est.bal) + ' a ' + fmtDate(est.balDate) + ', mais ' + est.n + (est.n === 1 ? ' entrada' : ' entradas') + ', menos ' + money0(est.spent) + ' pagos pela conta conjunta).' : 'Escreve o saldo que vês no banco.' }),
          h('div', null, h('label', { class: 'lbl', style: 'margin-top:0', htmlFor: 'balIn' }, 'Saldo que vês no banco hoje'), h('div', { class: 'amount' }, inp, h('span', { text: '€' }))),
          h('div', { class: 'hint', text: 'Só precisas disto de vez em quando, para corrigir diferenças (comissões, juros, algo que ficou por lançar). A estimativa continua sozinha a partir de hoje.' }),
          err, save));
        inp.id = 'balIn';
        save.addEventListener('click', function () {
          if (busy) return;
          var v = parseNum(inp.value);
          if (!inp.value.trim() || !isFinite(v)) { err.textContent = 'Escreve o saldo (um número).'; return; }
          err.textContent = ''; busy = true; save.disabled = true;
          call('setBudget', [{ bal: Math.round(v * 100) / 100, balDate: today }], function (r) {
            busy = false; save.disabled = false; applyData(r.data); closeSheet(); toast('Saldo acertado ✓');
          }, function (e) { busy = false; save.disabled = false; handleErr(e); });
        });
      }
    });
  }

  /** Painel de uma pessoa: quanto sobra por mês e os seus gastos pessoais. */
  function renderDashPerson(root, k, keepY) {
    var d = st.dash, name = personName(k), today = todayStr();
    var yrs = Calc.years(st.all);
    var goSet = function () { st.setFocus = 'budget'; showTab('set'); };
    var P = Calc.person(st.all, bud, conf, today, k);
    var mine = st.pexp.filter(function (e) { return Calc.ownerOf(e, conf) === k; });
    var ty = +today.slice(0, 4), tm = +today.slice(5, 7);

    /* --- valor do mês (ou do ano) em gastos pessoais --- */
    if (!yrs.length) { root.append(h('div', { class: 'card empty', text: 'Ainda não há despesas com data para analisar.' })); return; }
    var fr = h('div');
    if (lite()) monthStepper(root, st.all); else dashFilters(fr, yrs);
    var inP = function (e) { return Calc.inPeriod(e, d.year, d.month); };
    var list = mine.filter(inP), total = Calc.sum(list);
    var inK = bud && typeof bud['in' + k] === 'number' ? bud['in' + k] : null;
    var sub = list.length + (list.length === 1 ? ' despesa' : ' despesas');
    if (d.month) {
      var ppy = d.month === 1 ? d.year - 1 : d.year, ppm = d.month === 1 ? 12 : d.month - 1;
      var pprev = Calc.sum(mine.filter(function (e) { return e.y === ppy && e.m === ppm; }));
      if (Math.abs(pprev) > 0.005 && list.length && !easy()) {
        var pdl = (total - pprev) / Math.abs(pprev);
        sub += ' · ' + (pdl >= 0 ? '▲ ' : '▼ ') + Math.abs(Math.round(pdl * 100)) + '% face a ' + MONTHS[ppm - 1];
      }
    } else if (!list.length) sub = 'Ainda sem gastos pessoais';
    var heroLbl = d.year === 'all' ? 'Gastos pessoais de ' + name : (d.month ? 'Gastos pessoais de ' + name + ' em ' + MONTHS[d.month - 1] : 'Gastos pessoais de ' + name + ' em ' + d.year);
    var head = h('div', { class: 'kpis', id: 'personCard' },
      h('button', { class: 'kpi hero', type: 'button', onclick: function () { if (list.length) openList(heroLbl, function (e) { return inP(e) && Calc.ownerOf(e, conf) === k; }, st.pexp); else showTab('add'); } },
        h('div', { class: 'kpi-l', text: heroLbl }), h('div', { class: 'kpi-v', text: money(total) }), h('div', { class: 'kpi-s', text: sub }),
        h('div', { class: 'kpi-go', text: list.length ? 'Ver as despesas ›' : 'Adicionar despesa ›' })));
    if (!easy() && inK !== null) {
      head.append(h('button', { class: 'kpi', type: 'button', onclick: goSet }, h('div', { class: 'kpi-l', text: 'Entra na conta conjunta' }), h('div', { class: 'kpi-v', text: money0(inK) }), h('div', { class: 'kpi-s', text: 'por mês' })));
      if (P.oopAvg >= 1) head.append(h('div', { class: 'kpi' }, h('div', { class: 'kpi-l', text: 'Casa paga do bolso' }), h('div', { class: 'kpi-v', text: money0(P.oopAvg) }), h('div', { class: 'kpi-s', text: 'média por mês, já acertado' })));
    }
    root.append(head);
    if (fr.firstChild) root.append(fr.firstChild);
    if (easy()) { window.scrollTo(0, keepY); return; }

    /* --- mês a mês --- */
    var shown = lite() ? [] : P.months.slice(-6).reverse().filter(function (x) { return x.pers > 0.005; });
    if (shown.length) {
      var maxV = Math.max.apply(null, [1, P.persAvg].concat(shown.map(function (x) { return x.pers; })));
      var mm = h('div', { class: 'card' }, cardHead('Gastos pessoais mês a mês', 'Os últimos meses com gastos · o traço é a média'));
      var bl = h('div', { class: 'bm-list' });
      shown.forEach(function (x) {
        bl.append(h('button', { type: 'button', class: 'bm', 'aria-label': cap(MONTHS[x.m - 1]) + ' de ' + x.y + ': ' + money0(x.pers) + (x.current ? ' (mês a decorrer)' : '') + '. Ver despesas',
          onclick: function () { openList('Gastos de ' + name + ' · ' + MONTHS[x.m - 1] + ' de ' + x.y, function (e) { return e.y === x.y && e.m === x.m && Calc.ownerOf(e, conf) === k; }, st.pexp); } },
          h('span', { class: 'bm-l', text: cap(MS[x.m - 1]) + (x.y !== ty ? ' ' + String(x.y).slice(2) : '') }),
          h('span', { class: 'bm-track' }, h('i', { style: 'width:' + (Math.max(0, x.pers) / maxV * 100) + '%;background:var(--s4)' }), h('s', { style: 'left:' + (P.persAvg / maxV * 100) + '%' })),
          h('span', { class: 'bm-v', text: money0(x.pers) })));
      });
      mm.append(bl);
      root.append(mm);
    }

    /* --- por categoria (período escolhido) --- */
    var cats = Calc.byCategory(list, { cats: conf.pcats, catGroups: {} }).sort(function (a, b) { return b.total - a.total; });
    var catCard = h('div', { class: 'card' }, cardHead('Gastos pessoais de ' + name, cap(periodName()) + ' · ' + money(total)));
    if (!cats.length) catCard.append(h('div', { class: 'empty', text: 'Sem gastos pessoais lançados neste período.' }));
    rankList(cats.map(function (c) {
      return {
        name: c.name, total: c.total, color: 'var(--s4)',
        onclick: function () { openList(c.name + ' · ' + name + ' · ' + periodName(), function (e) { return inP(e) && Calc.ownerOf(e, conf) === k && (c.other ? conf.pcats.indexOf(e.c) < 0 : e.c === c.name); }, st.pexp); }
      };
    }), total).forEach(function (r) { catCard.append(r); });
    if (!easy()) catCard.append(h('button', { type: 'button', class: 'ghost block', text: 'Lançar o mês de uma vez', onclick: function () { openBatch(); } }));
    root.append(catCard);

    var big = lite() ? [] : list.slice().sort(function (a, b) { return b.v - a.v; }).slice(0, 5);
    if (big.length) {
      var bigCard = h('div', { class: 'card' }, cardHead('Maiores gastos pessoais', cap(periodName())));
      big.forEach(function (e) { bigCard.append(expRow(e)); });
      root.append(bigCard);
    }
    var sc = $('.chips', root), on = sc && $('[aria-pressed="true"]', sc);
    if (on) sc.scrollLeft = on.offsetLeft - sc.clientWidth / 2 + on.offsetWidth / 2;
    window.scrollTo(0, keepY);
  }

  /** Linha com o mês escolhido e setas para o anterior/seguinte (versão simples). */
  function monthStepper(root, list) {
    var d = st.dash, t = todayStr(), ty = +t.slice(0, 4), tm = +t.slice(5, 7);
    if (d.year === 'all' || d.year == null || !d.month) { d.year = ty; d.month = tm; }
    var keys = list.filter(function (e) { return e.y; }).map(function (e) { return e.y * 100 + e.m; });
    var lo = Math.min.apply(null, keys.concat([ty * 100 + tm])), hi = Math.max.apply(null, keys.concat([ty * 100 + tm]));
    var cur = d.year * 100 + d.month;
    var step = function (dir) {
      var y = d.year, m = d.month + dir;
      if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
      d.year = y; d.month = m; renderDash();
    };
    var arrow = function (dir, label, disabled) {
      var b = h('button', { type: 'button', class: 'st-b', 'aria-label': label, disabled: disabled, onclick: function () { step(dir); } }, dir < 0 ? '‹' : '›');
      return b;
    };
    root.append(h('div', { class: 'filters' }, h('div', { class: 'filters-in stepper' },
      arrow(-1, 'Mês anterior', cur <= lo), h('div', { class: 'st-l', 'aria-live': 'polite', text: cap(MONTHS[d.month - 1]) + ' ' + d.year }), arrow(1, 'Mês seguinte', cur >= hi))));
  }

  /** Resumo simples da casa: quanto gastámos no mês, para onde foi e quem deve a quem. */
  function renderDashLite(root, keepY) {
    var d = st.dash;
    monthStepper(root, st.exp);
    var inP = function (e) { return Calc.inPeriod(e, d.year, d.month); };
    var list = st.exp.filter(inP), total = Calc.sum(list);
    var py = d.month === 1 ? d.year - 1 : d.year, pm = d.month === 1 ? 12 : d.month - 1;
    var prev = Calc.sum(st.exp.filter(function (e) { return e.y === py && e.m === pm; }));
    var sub = list.length ? list.length + (list.length === 1 ? ' despesa' : ' despesas') : 'Ainda sem despesas neste mês';
    if (Math.abs(prev) > 0.005 && list.length && !easy()) {
      var dl = (total - prev) / Math.abs(prev);
      sub += ' · ' + (dl >= 0 ? '▲ ' : '▼ ') + Math.abs(Math.round(dl * 100)) + '% face a ' + MONTHS[pm - 1];
    }
    root.append(h('div', { class: 'card lite-hero' },
      h('div', { class: 'lbl', style: 'margin-top:0', text: 'Gastámos em ' + MONTHS[d.month - 1] }),
      h('div', { class: 'big', text: money(total) }), h('div', { class: 'hint', text: sub }),
      list.length ? h('button', { type: 'button', class: 'ghost block', text: easy() ? 'Ver todas' : 'Ver as despesas do mês', onclick: function () { openList(cap(periodName()), inP); } }) : h('button', { type: 'button', class: 'primary', text: 'Adicionar despesa', onclick: function () { showTab('add'); } })));
    if (easy()) { window.scrollTo(0, keepY); return; }
    var wc = whereCard();
    if (wc) root.append(wc);
    var pc0 = paceCard(st.exp, d.year, d.month);
    if (pc0) root.append(pc0);

    /* para onde foi */
    var cats = Calc.byCategory(list, conf).sort(function (a, b) { return b.total - a.total; });
    if (cats.length) {
      var catCard = h('div', { class: 'card' }, cardHead('Para onde foi o dinheiro', cap(periodName()) + ' · toca para ver as despesas'));
      var shown = d.allCats ? cats : cats.slice(0, 5);
      rankList(shown.map(function (c) {
        return { name: c.name, total: c.total, color: gcolor(c.other ? -1 : conf.groups.indexOf(c.group)),
          onclick: function () { openList(c.name + ' · ' + periodName(), function (e) { return inP(e) && (c.other ? conf.cats.indexOf(e.c) < 0 : e.c === c.name); }); } };
      }), total).forEach(function (r) { catCard.append(r); });
      if (cats.length > 5) catCard.append(h('button', { type: 'button', class: 'ghost block', text: d.allCats ? 'Mostrar só as 5 maiores' : 'Ver todas (' + cats.length + ')', onclick: function () { d.allCats = !d.allCats; renderDash(); } }));
      root.append(catCard);
    }

    /* mês a mês */
    var buckets = Calc.series(st.exp, conf, d.year);
    var showRest = buckets.some(function (b) { return Math.abs(b.rest) > 0.005; });
    buckets.forEach(function (b) {
      b.label = MS[b.m - 1];
      b.parts = conf.groups.map(function (g, i) { return { name: g, v: b.groups[i], color: gcolor(i) }; });
      if (showRest) b.parts.push({ name: 'Sem grupo', v: b.rest, color: gcolor(-1) });
    });
    if (buckets.some(function (b) { return b.count > 0; })) {
      var leg = h('div', { class: 'readout' });
      conf.groups.forEach(function (g, i) { if (buckets.some(function (b) { return b.groups[i] > 0.005; })) leg.append(h('span', { class: 'ro-g' }, h('i', { class: 'swatch', style: 'background:' + gcolor(i) }), g), ' '); });
      root.append(h('div', { class: 'card' }, cardHead('Mês a mês em ' + d.year, 'Toca num mês para o ver'),
        colChart({ kind: 'stack', buckets: buckets, selected: d.month,
          aria: function (b) { return cap(MONTHS[b.m - 1]) + ' de ' + b.y + ': ' + money(b.total) + '. Ver este mês'; },
          onSelect: function (b) { d.month = b.m; renderDash(); } }), leg));
    }
    window.scrollTo(0, keepY);
  }

  /** Escolher o que ver: a casa ou o que é de cada pessoa. */
  function scopeBar() {
    var d = st.dash, names = ['Casa', conf.p1, conf.p2];
    var cur = d.scope === 'p1' ? conf.p1 : d.scope === 'p2' ? conf.p2 : 'Casa';
    var c = segCtl('scope', names, cur, function (v) { d.scope = v === conf.p1 ? 'p1' : v === conf.p2 ? 'p2' : 'house'; renderDash(); });
    return h('div', { class: 'scope' }, c.el);
  }

  /** Ano por omissão e linha de filtros (ano + meses), iguais para a casa e para cada pessoa. */
  function dashFilters(root, yrs) {
    var d = st.dash;
    if (d.year == null || (d.year !== 'all' && yrs.indexOf(d.year) < 0)) {
      var cy = new Date().getFullYear();
      d.year = yrs.indexOf(cy) >= 0 ? cy : yrs[0]; d.month = d.year === cy ? new Date().getMonth() + 1 : 0;
    }
    var sel = h('select', { 'aria-label': 'Ano', onchange: function (ev) { d.year = ev.target.value === 'all' ? 'all' : +ev.target.value; d.month = 0; renderDash(); } });
    yrs.forEach(function (y) { sel.append(h('option', { value: y, text: String(y) })); });
    sel.append(h('option', { value: 'all', text: 'Tudo' }));
    sel.value = String(d.year);
    var chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Mês' });
    if (d.year !== 'all') {
      chips.append(chip('Ano todo', d.month === 0, function () { d.month = 0; renderDash(); }));
      for (var m = 1; m <= 12; m++) (function (mm) {
        chips.append(chip(cap(MS[mm - 1]), d.month === mm, function () { d.month = d.month === mm ? 0 : mm; renderDash(); }));
      })(m);
    }
    root.append(h('div', { class: 'filters' }, h('div', { class: 'filters-in' }, sel, chips)));
  }

  function renderDash() {
    var root = $('#tab-dash');
    var keepY = window.scrollY;
    if (guard(root)) return;
    var d = st.dash;
    if (!personalOn()) d.scope = 'house';
    if (personalOn()) root.append(scopeBar());
    if (d.scope !== 'house') { renderDashPerson(root, d.scope === 'p2' ? 2 : 1, keepY); return; }
    if (lite()) { renderDashLite(root, keepY); return; }
    var yrs = Calc.years(st.exp);
    if (!yrs.length) { root.append(h('div', { class: 'card empty', text: 'Ainda não há despesas da casa com data para analisar.' })); return; }
    var inP = function (e) { return Calc.inPeriod(e, d.year, d.month); };
    var fr = h('div');
    dashFilters(fr, yrs);
    var list = st.exp.filter(inP);
    var yearList = Calc.filterPeriod(st.exp, d.year, 0);
    var total = Calc.sum(list);

    /* --- números principais --- */
    var heroSub = list.length + (list.length === 1 ? ' despesa' : ' despesas');
    if (d.month) {
      var py = d.month === 1 ? d.year - 1 : d.year, pm = d.month === 1 ? 12 : d.month - 1;
      var prev = Calc.sum(st.exp.filter(function (e) { return e.y === py && e.m === pm; }));
      if (Math.abs(prev) > 0.005) {
        var dl = (total - prev) / Math.abs(prev);
        heroSub += ' · ' + (dl >= 0 ? '▲ ' : '▼ ') + Math.abs(Math.round(dl * 100)) + '% face a ' + MONTHS[pm - 1];
      }
    }
    var hero = h('button', { class: 'kpi hero', type: 'button', onclick: function () { openList(cap(periodName()), inP); } },
      h('div', { class: 'kpi-l', text: d.year === 'all' ? 'Gasto total' : (d.month ? 'Gasto em ' + periodName() : 'Gasto em ' + d.year) }),
      h('div', { class: 'kpi-v', text: money(total) }),
      h('div', { class: 'kpi-s', text: heroSub }),
      h('div', { class: 'kpi-go', text: 'Ver as despesas ›' }));
    root.append(h('div', { class: 'kpis' }, hero));
    var wc = whereCard();
    if (wc) root.append(wc);
    root.append(fr.firstChild);
    var pc1 = d.month ? paceCard(st.exp, d.year, d.month) : null;
    if (pc1) root.append(pc1);
    /* --- quem pagou --- */
    var ps = Calc.payerSplit(list, conf);
    var pcol = ['var(--s5)', 'var(--s6)', 'var(--s7)'];
    var pred = [
      function (e) { return !same(e.p, conf.p1) && !same(e.p, conf.p2); },
      function (e) { return same(e.p, conf.p1); },
      function (e) { return same(e.p, conf.p2); }
    ];
    var thin = h('div', { class: 'thin', role: 'img', 'aria-label': 'Quem pagou: ' + ps.map(function (p) { return p.name + ' ' + money(p.total); }).join(', ') });
    ps.forEach(function (p, i) { if (p.total > 0 && total > 0) thin.append(h('i', { style: 'width:' + (p.total / total * 100) + '%;background:' + pcol[i] })); });
    var payCard = h('div', { class: 'card' }, cardHead('Quem pagou', 'Em ' + periodName()), thin);
    ps.forEach(function (p, i) {
      payCard.append(legendRow(pcol[i], p.name, p.count + (p.count === 1 ? ' despesa' : ' despesas'), money(p.total) + (total > 0 ? ' · ' + pct(p.total / total) : ''),
        function () { openList('Pagas por ' + p.name + ' · ' + periodName(), function (e) { return inP(e) && pred[i](e); }); }));
    });
    root.append(payCard);

    /* --- gasto por mês e por grupo --- */
    var buckets = Calc.series(st.exp, conf, d.year);
    var showRest = buckets.some(function (b) { return Math.abs(b.rest) > 0.005; });
    var byCat = d.by === 'cat', TOPN = 7, topCats = [];
    if (byCat) {
      // as categorias com mais gasto no ano (ou em todos os anos) ficam com cor própria; o resto junta-se em «Outras»
      var tot = {};
      Calc.filterPeriod(st.exp, d.year, 0).forEach(function (e) { var k = e.c || 'Sem categoria'; tot[k] = (tot[k] || 0) + e.v; });
      topCats = Object.keys(tot).filter(function (k) { return tot[k] > 0.005; }).sort(function (a, b) { return tot[b] - tot[a]; }).slice(0, TOPN);
      var catSum = {};
      st.exp.forEach(function (e) {
        var key = d.year === 'all' ? e.y : (e.y === d.year ? e.m : null);
        if (key == null) return;
        var k = e.c || 'Sem categoria', ix = topCats.indexOf(k) < 0 ? -1 : topCats.indexOf(k);
        var id = key + '|' + ix;
        catSum[id] = (catSum[id] || 0) + e.v;
      });
      var anyOther = Calc.filterPeriod(st.exp, d.year, 0).some(function (e) { return topCats.indexOf(e.c || 'Sem categoria') < 0; });
    }
    buckets.forEach(function (b) {
      b.label = d.year === 'all' ? String(b.y) : MS[b.m - 1];
      if (byCat) {
        b.parts = topCats.map(function (c, i) { return { name: c, v: catSum[b.key + '|' + i] || 0, color: gcolor(i) }; });
        if (anyOther) b.parts.push({ name: 'Restantes', v: catSum[b.key + '|-1'] || 0, color: gcolor(-1) });
      } else {
        b.parts = conf.groups.map(function (g, i) { return { name: g, v: b.groups[i], color: gcolor(i) }; });
        if (showRest) b.parts.push({ name: 'Sem grupo', v: b.rest, color: gcolor(-1) });
      }
    });
    var bname = function (b) { return d.year === 'all' ? String(b.y) : cap(MONTHS[b.m - 1]) + ' de ' + b.y; };
    var selKey = d.year === 'all' ? null : (d.month || null);
    var ro = h('div', { class: 'readout', 'aria-live': 'polite' });
    var roShow = function (b) {
      ro.textContent = '';
      if (!b && selKey) b = buckets.filter(function (x) { return x.key === selKey; })[0];
      if (!b) { ro.append(d.year === 'all' ? 'Toca numa coluna para ver só esse ano.' : 'Toca numa coluna para ver só esse mês.'); return; }
      ro.append(h('b', { text: bname(b) }), ' · ' + money(b.total));
      if (b.parts.some(function (p) { return p.v < -0.005; })) ro.append(h('div', { class: 'hint', text: 'Há reembolsos neste período: o total já os desconta, a coluna mostra só os gastos.' }));
    };
    var chartHost = h('div');
    var drawA = function () {
      chartHost.textContent = '';
      if (d.tableA) {
        var head = ['Mês'].concat(buckets[0].parts.map(function (p) { return p.name; }), ['Total']);
        if (d.year === 'all') head[0] = 'Ano';
        chartHost.append(h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
          h('thead', null, h('tr', null, head.map(function (t) { return h('th', { scope: 'col', text: t }); }))),
          h('tbody', null, buckets.filter(function (b) { return b.count > 0; }).map(function (b) {
            return h('tr', null, h('td', { text: d.year === 'all' ? String(b.y) : cap(MONTHS[b.m - 1]) }), b.parts.map(function (p) { return h('td', { text: money0(p.v) }); }), h('td', { class: 'k', text: money0(b.total) }));
          })),
          h('tfoot', null, h('tr', null, h('td', { text: 'Total' }), buckets[0].parts.map(function (p, i) {
            return h('td', { text: money0(buckets.reduce(function (a, b) { return a + b.parts[i].v; }, 0)) });
          }), h('td', { text: money0(buckets.reduce(function (a, b) { return a + b.total; }, 0)) }))))));
      } else {
        chartHost.append(colChart({
          kind: 'stack', buckets: buckets, selected: selKey,
          aria: function (b) { return bname(b) + ': ' + money(b.total) + (b.total > 0 ? ' (' + b.parts.filter(function (p) { return p.v >= 0.005; }).map(function (p) { return p.name + ' ' + money0(p.v); }).join(', ') + ')' : '') + '. ' + (d.year === 'all' ? 'Tocar para ver só este ano' : 'Tocar para ver só este mês'); },
          onSelect: function (b) { if (d.year === 'all') { d.year = b.y; d.month = 0; } else d.month = d.month === b.m ? 0 : b.m; renderDash(); },
          onHover: roShow
        }), ro);
        roShow(null);
      }
    };
    var tblBtnA = h('button', { type: 'button', class: 'ghost sm', text: d.tableA ? 'Gráfico' : 'Tabela', onclick: function () { d.tableA = !d.tableA; tblBtnA.textContent = d.tableA ? 'Gráfico' : 'Tabela'; drawA(); } });
    var cardA = h('div', { class: 'card' }, cardHead(d.year === 'all' ? 'Gasto por ano' : 'Gasto por mês em ' + d.year,
      byCat ? 'Por categoria · as ' + topCats.length + ' maiores' + (anyOther ? ' e as restantes juntas' : '') : 'Por grupo de categorias', tblBtnA),
      h('div', { class: 'chips', style: 'flex-wrap:wrap;overflow:visible;margin-top:10px' },
        chip('Por grupo', !byCat, function () { d.by = 'group'; renderDash(); }),
        chip('Por categoria', byCat, function () { d.by = 'cat'; renderDash(); })),
      chartHost);
    drawA();
    // legenda = resumo por grupo (período escolhido)
    var gl = byCat ? [] : Calc.byGroup(list, conf).filter(function (g) { return g.count > 0; });
    var gHead = h('div', { class: 'lbl', style: 'margin-top:16px', text: (byCat ? 'Resumo por categoria · ' : 'Resumo por grupo · ') + periodName() });
    cardA.append(gHead);
    if (byCat) {
      var inTop = function (e) { return topCats.indexOf(e.c || 'Sem categoria') >= 0; };
      topCats.map(function (c, i) {
        var f = function (e) { return (e.c || 'Sem categoria') === c; }, l2 = list.filter(f), t2 = Calc.sum(l2);
        return { c: c, i: i, f: f, n: l2.length, t: t2 };
      }).concat(anyOther ? [{ c: 'Restantes', i: -1, f: function (e) { return !inTop(e); }, n: list.filter(function (e) { return !inTop(e); }).length, t: Calc.sum(list.filter(function (e) { return !inTop(e); })) }] : [])
        .filter(function (r) { return r.n > 0; }).forEach(function (r) {
          var avg = d.month ? '' : ' · média ' + money0(Calc.avgPerMonth(list.filter(r.f))) + '/mês';
          cardA.append(legendRow(gcolor(r.i), r.c, (total > 0 ? pct(r.t / total) : '0%') + (d.month ? ' do total' : '') + avg, money(r.t),
            function () { openList(r.c + ' · ' + periodName(), function (e) { return inP(e) && r.f(e); }); }));
        });
    }
    gl.forEach(function (g) {
      var gl2 = g.other ? function (e) { return conf.groups.indexOf(Calc.groupOf(conf, e.c)) < 0; } : function (e) { return Calc.groupOf(conf, e.c) === g.name; };
      var avg = d.month ? '' : ' · média ' + money0(Calc.avgPerMonth(list.filter(gl2))) + '/mês';
      cardA.append(legendRow(gcolor(g.idx), g.name, (total > 0 ? pct(g.total / total) : '0%') + (d.month ? ' do total' : '') + avg, money(g.total),
        function () { openList(g.name + ' · ' + periodName(), function (e) { return inP(e) && gl2(e); }); }));
    });
    root.append(cardA);

    /* --- categorias --- */
    var cats = Calc.byCategory(list, conf).sort(function (a, b) { return b.total - a.total; });
    var catCard = h('div', { class: 'card' }, cardHead('Categorias', 'Em ' + periodName() + ' · cor = grupo'));
    if (!cats.length) catCard.append(h('div', { class: 'empty', text: 'Sem despesas neste período.' }));
    var shown = d.allCats ? cats : cats.slice(0, 8);
    rankList(shown.map(function (c) {
      return {
        name: c.name, total: c.total, color: gcolor(c.other ? -1 : conf.groups.indexOf(c.group)),
        onclick: function () { openList(c.name + ' · ' + periodName(), function (e) { return inP(e) && (c.other ? conf.cats.indexOf(e.c) < 0 : e.c === c.name); }); }
      };
    }), total).forEach(function (r) { catCard.append(r); });
    if (cats.length > 8) catCard.append(h('button', { type: 'button', class: 'ghost block', text: d.allCats ? 'Mostrar só as 8 maiores' : 'Ver todas (' + cats.length + ')', onclick: function () { d.allCats = !d.allCats; renderDash(); } }));
    root.append(catCard);

    /* --- divisões da casa --- */
    var rooms = Calc.byRoom(list, conf).sort(function (a, b) { return b.total - a.total; });
    if (rooms.length) {
      var roomCard = h('div', { class: 'card' }, cardHead('Divisões da casa', 'Em ' + periodName()));
      rankList(rooms.map(function (r) {
        return {
          name: r.name, total: r.total, color: r.other ? 'var(--gray)' : 'var(--s1)',
          onclick: function () { openList(r.name + ' · ' + periodName(), function (e) { return inP(e) && (r.other ? conf.rooms.indexOf(e.h) < 0 : e.h === r.key); }); }
        };
      }), total).forEach(function (r) { roomCard.append(r); });
      root.append(roomCard);
    }

    /* --- evolução de categorias (luz, água, gás…) --- */
    var evoYear = d.year === 'all' ? yrs[0] : d.year;
    if (!d.evo) d.evo = conf.cats.slice(0, 3);
    d.evo = d.evo.filter(function (c) { return conf.cats.indexOf(c) >= 0; });
    var used = {};
    d.evo.forEach(function (c) { if (d.slots[c]) used[d.slots[c]] = 1; });
    d.evo.forEach(function (c) { if (!d.slots[c]) for (var k = 1; k <= 4; k++) if (!used[k]) { d.slots[c] = k; used[k] = 1; break; } });
    var evoCol = function (c) { return 'var(--s' + d.slots[c] + ')'; };
    var evoBuckets = [];
    for (var mi = 1; mi <= 12; mi++) evoBuckets.push({ key: mi, m: mi, label: MS[mi - 1], parts: [] });
    var nowY = +todayStr().slice(0, 4), nowM = +todayStr().slice(5, 7);
    d.evo.forEach(function (c) {
      var ser = Calc.catSeries(st.exp, c, evoYear);
      evoBuckets.forEach(function (b, i) { b.parts.push({ name: c, v: (evoYear === nowY && b.m > nowM) || evoYear > nowY ? null : ser[i], color: evoCol(c) }); });
    });
    var evoHost = h('div');
    var evoRo = h('div', { class: 'readout', 'aria-live': 'polite' });
    var evoShow = function (b) {
      evoRo.textContent = '';
      if (!b && d.year !== 'all' && d.month) b = evoBuckets[d.month - 1];
      if (!b) { evoRo.append('Toca num mês para ver os valores.'); return; }
      evoRo.append(h('b', { text: cap(MONTHS[b.m - 1]) + ' de ' + evoYear }));
      b.parts.forEach(function (p) { if (p.v != null) evoRo.append(' ', h('span', { class: 'ro-g' }, h('i', { class: 'swatch', style: 'background:' + p.color }), p.name + ' ' + money(p.v))); });
    };
    var evoPick = null;
    var drawE = function () {
      evoHost.textContent = '';
      if (!d.evo.length) { evoHost.append(h('div', { class: 'empty', text: 'Escolhe uma categoria para ver a evolução.' })); return; }
      if (d.tableE) {
        evoHost.append(h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
          h('thead', null, h('tr', null, [h('th', { scope: 'col', text: 'Mês' })].concat(d.evo.map(function (c) { return h('th', { scope: 'col', text: c }); })))),
          h('tbody', null, evoBuckets.map(function (b) { return h('tr', null, h('td', { text: cap(MONTHS[b.m - 1]) }), b.parts.map(function (p) { return h('td', { text: p.v == null ? '—' : money(p.v) }); })); })),
          h('tfoot', null, h('tr', null, h('td', { text: 'Total' }), d.evo.map(function (c, i) { return h('td', { text: money(evoBuckets.reduce(function (a, b) { return a + (b.parts[i].v || 0); }, 0)) }); }))))));
      } else {
        evoHost.append(lineChart({
          buckets: evoBuckets, selected: d.year !== 'all' && d.month ? d.month : null,
          aria: function (b) { return cap(MONTHS[b.m - 1]) + ': ' + b.parts.map(function (p) { return p.name + ' ' + (p.v == null ? '—' : money(p.v)); }).join(', '); },
          onSelect: function (b) { evoShow(b); },
          onHover: evoShow
        }), evoRo);
        evoShow(null);
      }
    };
    var tblBtnE = h('button', { type: 'button', class: 'ghost sm', text: d.tableE ? 'Gráfico' : 'Tabela', onclick: function () { d.tableE = !d.tableE; tblBtnE.textContent = d.tableE ? 'Gráfico' : 'Tabela'; drawE(); } });
    var evoChips = h('div', { class: 'chips', style: 'flex-wrap:wrap;overflow:visible;margin-top:8px' });
    d.evo.forEach(function (c) {
      evoChips.append(chip(c + '  ✕', true, function () { d.evo = d.evo.filter(function (x) { return x !== c; }); delete d.slots[c]; renderDash(); }, null));
      evoChips.lastChild.insertBefore(h('i', { class: 'swatch', style: 'background:' + evoCol(c) }), evoChips.lastChild.firstChild);
    });
    if (d.evo.length < 4) {
      evoPick = h('select', { 'aria-label': 'Juntar categoria', style: 'width:auto;min-height:40px;padding-top:6px;padding-bottom:6px', onchange: function (ev) { if (ev.target.value) { d.evo.push(ev.target.value); renderDash(); } } });
      evoPick.append(h('option', { value: '', text: '＋ Juntar categoria' }));
      conf.cats.filter(function (c) { return d.evo.indexOf(c) < 0; }).forEach(function (c) { evoPick.append(h('option', { value: c, text: c })); });
      evoChips.append(evoPick);
    }
    root.append(h('div', { class: 'card' }, cardHead('Evolução por categoria', 'Mês a mês em ' + evoYear + ' · pontos e linha (até 4 categorias)', tblBtnE), evoChips, evoHost));
    drawE();

    var bc = budgetCard();
    if (bc) root.append(bc);

    /* --- maiores despesas --- */
    var big = list.slice().sort(function (a, b) { return b.v - a.v; }).slice(0, 5);
    if (big.length) {
      var bigCard = h('div', { class: 'card' }, cardHead('Maiores despesas', 'Em ' + periodName()));
      big.forEach(function (e) { bigCard.append(expRow(e)); });
      root.append(bigCard);
    }

    // posição certa nos filtros e no scroll
    var sc = $('.chips', root), on = sc && $('[aria-pressed="true"]', sc);
    if (on) sc.scrollLeft = on.offsetLeft - sc.clientWidth / 2 + on.offsetWidth / 2;
    window.scrollTo(0, keepY);
  }

  /* ====================== DÍVIDAS ====================== */

  function renderDebt() {
    var root = $('#tab-debt');
    var keepY = window.scrollY;
    if (guard(root)) return;
    var s = Calc.settle(st.all, st.tr, conf);
    var debtList = Calc.debtOf(st.all, conf);   // casa + gastos pessoais pagos pelo outro
    var hero = h('div', { class: 'card debt-hero' },
      h('div', { class: 'muted', text: 'Acerto de contas' }),
      h('div', { class: 'who', text: s.text }),
      s.quits ? h('div', { class: 'muted', style: 'margin:8px 0', text: easy() ? 'Contas certas ✓' : 'Não há nada para acertar.' }) : h('div', { class: 'amt', text: money(s.value) }),
      easy() && s.quits ? null : h('button', { type: 'button', class: s.quits ? 'ghost block' : 'primary', text: easy() ? 'Já acertámos' : 'Registar transferência',
        onclick: function () { openTransfer(s.quits ? { from: conf.p2, value: '' } : { from: s.from, value: s.value }); } }),
      easy() ? null : h('div', { class: 'muted small', style: 'margin-top:10px', text: 'A conta conjunta não cria dívida. Se um pagar por outro (um jantar, umas sapatilhas), acertam quando quiserem: o que um deve ao outro vai-se compensando.' }));
    root.append(hero);

    /* --- como se chega a este valor: frases simples; a tabela fica escondida --- */
    var R = s.rows;
    var line = function (label, arr, o) {
      o = o || {};
      return h('tr', { class: o.bold ? 'b' : '' }, h('td', { text: label }), h('td', { text: (o.sign || '') + money(arr[0]) }), h('td', { text: (o.sign || '') + money(arr[1]) }));
    };
    var table = h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl fit' },
      h('thead', null, h('tr', null, h('th', { scope: 'col', text: '' }), h('th', { scope: 'col', text: conf.p1 }), h('th', { scope: 'col', text: conf.p2 }))),
      h('tbody', null,
        line('Pagou do bolso', R.direct),
        line('A sua parte da conta conjunta', R.jointShare),
        line('Total que pagou', R.paid, { bold: true }),
        line('Despesas só dele/dela', R.only),
        line('A sua parte de tudo', R.part),
        line('Diferença (pagou − parte)', R.diff, { bold: true }),
        line('Transferências recebidas', R.recv, { sign: '− ' }),
        line('Transferências enviadas', R.sent, { sign: '+ ' }),
        line('Saldo (+ = tem a receber)', R.net, { bold: true }))));
    if (easy()) { window.scrollTo(0, keepY); return; }
    root.append(h('div', { class: 'card' },
      cardHead('Porquê este valor?', 'Tudo desde o início'),
      debtList.length || st.tr.length ? debtStory(s) : h('div', { class: 'empty', text: 'Ainda sem despesas.' }),
      lite() ? null : h('details', null, h('summary', { text: 'Ver as contas por extenso' }), table,
        h('p', { class: 'hint', text: 'Despesas partilhadas pelos dois: ' + money(s.shared) + '. Metade para cada um; a conta conjunta é dos dois.' }))));
    if (lite()) { window.scrollTo(0, keepY); return; }

    /* --- ver as despesas por trás --- */
    var rows = [
      ['Pagas do bolso de ' + conf.p1, function (e) { return same(e.p, conf.p1); }],
      ['Pagas do bolso de ' + conf.p2, function (e) { return same(e.p, conf.p2); }],
      ['Pagas pela ' + conf.joint.toLowerCase(), function (e) { return !same(e.p, conf.p1) && !same(e.p, conf.p2); }],
      ['Só de ' + conf.p1, function (e) { return same(e.x, conf.splitP1); }],
      ['Só de ' + conf.p2, function (e) { return same(e.x, conf.splitP2); }]
    ];
    var back = h('div', { class: 'card' }, cardHead('As despesas por trás', 'Toca para ver a lista'));
    rows.forEach(function (r) {
      var l = debtList.filter(r[1]);
      back.append(h('button', { class: 'mrow', type: 'button', onclick: function () { openList(r[0], r[1], debtList); }, 'aria-label': r[0] + ': ' + money(Calc.sum(l)) },
        h('span', null, h('b', { text: r[0] }), h('br'), h('span', { class: 'muted small', text: l.length + (l.length === 1 ? ' despesa' : ' despesas') })),
        h('span', { style: 'font-weight:700', text: money(Calc.sum(l)) })));
    });
    root.append(back);

    /* --- transferências --- */
    var trCard = h('div', { class: 'card' }, cardHead('Transferências entre vocês', 'Já feitas para acertar contas',
      h('button', { type: 'button', class: 'ghost sm', text: 'Registar', onclick: function () { openTransfer({ from: s.from || conf.p2, value: s.value || '' }); } })));
    var trs = st.tr.slice().sort(function (a, b) { return (b.d || '').localeCompare(a.d || '') || b.r - a.r; });
    if (!trs.length) trCard.append(h('div', { class: 'empty', text: 'Ainda sem transferências.' }));
    trs.forEach(function (t) {
      trCard.append(h('button', { class: 'xrow', type: 'button', onclick: function () { openTransfer(t, true); }, 'aria-label': t.f + ' para ' + t.t + ', ' + money(t.v) + '. Editar' },
        h('span', { class: 'xl' }, h('span', { class: 'xt', text: t.f + ' → ' + t.t }), h('span', { class: 'xs', text: fmtDate(t.d) + (t.n ? ' · ' + t.n : '') })),
        h('span', { class: 'xv', text: money(t.v) })));
    });
    root.append(trCard);

    /* --- mês a mês --- */
    var yrs = Calc.years(debtList);
    if (yrs.length) {
      var yd = st.debt;
      if (yd.year == null || yrs.indexOf(yd.year) < 0) yd.year = yrs.indexOf(st.dash.year) >= 0 ? st.dash.year : yrs[0];
      var ysel = h('select', { 'aria-label': 'Ano', style: 'width:auto;min-height:40px;padding-top:6px;padding-bottom:6px', onchange: function (ev) { yd.year = +ev.target.value; renderDebt(); } });
      yrs.forEach(function (y) { ysel.append(h('option', { value: y, text: String(y) })); });
      ysel.value = String(yd.year);
      var mm = h('div', { class: 'card' }, cardHead('Mês a mês', 'Saldo de cada mês, sem contar transferências', ysel));
      var any = false;
      for (var m = 1; m <= 12; m++) {
        var sm = Calc.settleMonth(st.all, conf, yd.year, m);
        if (!sm.count) continue;
        any = true;
        (function (mo, smo) {
          var pill = Math.abs(smo.net1) < 0.005 ? 'quites' : (smo.net1 > 0 ? conf.p2 + ' deve ' + money(smo.net1) : conf.p1 + ' deve ' + money(-smo.net1));
          mm.append(h('button', { class: 'mrow', type: 'button', onclick: function () { openList(cap(MONTHS[mo - 1]) + ' de ' + yd.year, function (e) { return e.y === yd.year && e.m === mo; }, debtList); } },
            h('span', null, h('b', { text: cap(MONTHS[mo - 1]) }), h('br'), h('span', { class: 'muted small', text: money(smo.total) + ' gastos · ' + smo.count + (smo.count === 1 ? ' despesa' : ' despesas') })),
            h('span', { class: 'pill', text: pill })));
        })(m, sm);
      }
      if (!any) mm.append(h('div', { class: 'empty', text: 'Sem despesas neste ano.' }));
      root.append(mm);
    }
    window.scrollTo(0, keepY);
  }

  /** Formulário de transferência (registar ou editar). */
  function openTransfer(init, existing) {
    pushSheet({
      kind: 'transfer', title: existing ? 'Editar transferência' : 'Registar transferência',
      render: function (body) {
        var n = ++uid;
        var people = [conf.p1, conf.p2];
        // uma transferência guardada usa f/t/v/n; o pedido novo usa from/value
        var T = existing ? { from: init.f, value: init.v, d: init.d, n: init.n } : init;
        var to = h('div', { class: 'hint' });
        var from = segCtl('tf' + n, people, T.from || conf.p2, function () { upd(); });
        var upd = function () { to.textContent = 'Para: ' + otherOf(from.get()); };
        upd();
        var value = h('input', { id: 'tv' + n, type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', 'aria-label': 'Valor em euros' });
        value.value = T.value === '' || T.value == null ? '' : numStr(T.value);
        var date = h('input', { id: 'td' + n, type: 'date' });
        date.value = T.d || todayStr();
        var note = h('textarea', { id: 'tn' + n, rows: 2, autocomplete: 'off', maxLength: 200, style: 'min-height:64px' });
        note.value = existing ? (T.n || '') : 'Acerto de contas';
        var err = h('div', { class: 'err-inline', role: 'alert' });
        var submit = h('button', { class: 'primary', type: 'submit', text: existing ? 'Guardar alterações' : 'Registar transferência' });
        var f = h('form', { class: 'card', novalidate: true },
          h('div', { class: 'lbl', text: 'Quem enviou' }), from.el, to,
          h('label', { class: 'lbl', htmlFor: 'tv' + n, text: 'Valor' }), h('div', { class: 'amount' }, value, h('span', { text: '€' })),
          h('label', { class: 'lbl', htmlFor: 'td' + n, text: 'Data' }), date,
          h('label', { class: 'lbl', htmlFor: 'tn' + n }, 'Nota ', h('small', { text: '(opcional)' })), note,
          err, submit);
        f.setAttribute('novalidate', '');
        f.addEventListener('submit', function (ev) {
          ev.preventDefault();
          if (busy) return;
          var v = parseNum(value.value);
          if (!isFinite(v) || v <= 0) { err.textContent = 'Escreve um valor maior que zero.'; value.focus(); return; }
          if (!date.value) { err.textContent = 'Escolhe a data.'; return; }
          var fr = from.get(), p = { date: date.value, from: fr, to: otherOf(fr), value: v, note: note.value };
          busy = true; submit.disabled = true;
          var done = function (r) {
            busy = false; submit.disabled = false;
            if (r.data) applyData(r.data); else { refresh(); }
            closeSheet(); toast('Registado ✓  ' + r.summary);
          };
          var bad = function (e) { busy = false; submit.disabled = false; handleErr(e); };
          if (existing) call('updateTransfer', [init.r, origT(init), p], done, bad);
          else call('addTransfer', [Object.assign({ all: true }, p)], done, bad);
        });
        if (existing) f.append(h('div', { class: 'btn-row' }, confirmBtn('Apagar', 'Toca outra vez para apagar', function () {
          call('deleteTransfer', [init.r, origT(init)], function (r) { applyData(r.data); closeSheet(); toast('Transferência apagada'); });
        })));
        body.append(f);
      }
    });
  }

  /* ====================== DESPESAS (lista, procurar, editar) ====================== */

  var listSig = '';

  function listFiltered() {
    var f = st.list, q = f.q.trim().toLowerCase();
    return st.all.filter(function (e) {
      if (f.kind === 'house' && isPers(e.c) && Calc.isPersonal(e, conf)) return false;
      if (f.kind === 'personal' && !Calc.isPersonal(e, conf)) return false;
      if (f.year !== 'all' && e.y !== f.year) return false;
      if (f.month && e.m !== f.month) return false;
      if (f.cat && e.c !== f.cat) return false;
      if (f.payer === 'joint' && (same(e.p, conf.p1) || same(e.p, conf.p2))) return false;
      if (f.payer === 'p1' && !same(e.p, conf.p1)) return false;
      if (f.payer === 'p2' && !same(e.p, conf.p2)) return false;
      if (q) {
        var hay = [e.s, e.c, e.h, e.n, payerName(e), e.x, numStr(e.v), e.d].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    }).sort(function (a, b) { return (b.d || '').localeCompare(a.d || '') || b.r - a.r; });
  }

  function renderList() {
    var root = $('#tab-list');
    if (st.legacy || !st.loaded) { listSig = ''; guard(root); return; }
    var yrs = Calc.years(st.all);
    var sig = JSON.stringify([yrs, conf.cats, conf.pcats, personalOn(), curMode(), conf.p1, conf.p2, conf.joint]);
    if (sig !== listSig) {
      listSig = sig;
      root.textContent = '';
      var f = st.list;
      var q = h('input', { type: 'search', placeholder: 'Procurar descrição ou valor…', 'aria-label': 'Procurar', autocomplete: 'off', value: f.q });
      q.addEventListener('input', function () { f.q = q.value; f.limit = 40; renderListResults(); });
      var mk = function (label, opts, cur, fn) {
        var s = h('select', { 'aria-label': label });
        opts.forEach(function (o) { s.append(h('option', { value: o[0], text: o[1] })); });
        s.value = String(cur);
        s.addEventListener('change', function () { fn(s.value); f.limit = 40; renderListResults(); });
        return s;
      };
      var selYear = mk('Ano', [['all', 'Todos os anos']].concat(yrs.map(function (y) { return [String(y), String(y)]; })), f.year, function (v) { f.year = v === 'all' ? 'all' : +v; });
      var selMonth = mk('Mês', [['0', 'Ano todo']].concat(MONTHS.map(function (m, i) { return [String(i + 1), cap(m)]; })), f.month, function (v) { f.month = +v; });
      var allCats = conf.cats.concat(personalOn() ? conf.pcats : []);
      var selCat = mk('Categoria', [['', 'Todas as categorias']].concat(allCats.map(function (c) { return [c, c]; })), f.cat, function (v) { f.cat = v; });
      var selKind = personalOn() ? mk('Tipo', [['', 'Casa e pessoais'], ['house', 'Só da casa'], ['personal', 'Só pessoais']], f.kind, function (v) { f.kind = v; }) : null;
      var selPay = mk('Quem pagou', [['', 'Quem pagou: todos'], ['joint', conf.joint], ['p1', conf.p1], ['p2', conf.p2]], f.payer, function (v) { f.payer = v; });
      selCat.style.gridColumn = '1 / -1'; selPay.style.gridColumn = '1 / -1';
      if (selKind) selKind.style.gridColumn = '1 / -1';
      root.append(h('div', { class: 'card' }, q,
        h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px' }, selYear, selMonth, selKind, lite() ? null : selCat, lite() ? null : selPay)),
        h('div', { id: 'listRes' }));
    }
    renderListResults();
  }

  function renderListResults() {
    var host = $('#listRes');
    if (!host) return;
    var f = st.list, items = listFiltered();
    host.textContent = '';
    var card = h('div', { class: 'card' }, h('div', { class: 'card-h' },
      h('div', null, h('div', { class: 'card-t', text: money(Calc.sum(items)) }), h('div', { class: 'card-sub', text: items.length + (items.length === 1 ? ' despesa' : ' despesas') }))));
    if (!items.length) card.append(h('div', { class: 'empty', text: 'Nenhuma despesa encontrada.' }));
    items.slice(0, f.limit).forEach(function (e) { card.append(expRow(e)); });
    if (items.length > f.limit) card.append(h('button', { type: 'button', class: 'ghost block', text: 'Mostrar mais', onclick: function () { f.limit += 40; renderListResults(); } }));
    host.append(card);
  }

  /* ====================== DEFINIÇÕES ====================== */

  function renderSet() {
    var root = $('#tab-set');
    root.textContent = '';
    var shareErr = h('div', { class: 'err-inline' });
    var shareCard = h('div', { class: 'card stack' },
      h('div', null, h('strong', { text: 'Este telemóvel está ligado ✓' })),
      h('div', { class: 'muted', text: 'Para ligar outro telemóvel, envia-lhe o link de acesso. O link contém o código, por isso envia-o só em privado.' }),
      h('button', { type: 'button', class: 'primary', style: 'margin-top:0', text: 'Partilhar acesso', onclick: function () { share(shareErr); } }),
      shareErr,
      h('button', { type: 'button', class: 'ghost block', text: 'Atualizar dados agora', onclick: function () { refresh(true); } }));
    if (!easy()) root.append(shareCard);
    if (!easy() && conf && st.loaded) root.append(loginCard());

    var MODES = { easy: 'Fácil', lite: 'Simples', pro: 'Completo' };
    var curMode = easy() ? 'easy' : lite() ? 'lite' : 'pro';
    var modeCtl = segCtl('mode', ['Fácil', 'Simples', 'Completo'], MODES[curMode], function (v) {
      preview = ''; ui.mode = { 'Fácil': 'easy', 'Simples': 'lite', 'Completo': 'pro' }[v]; lsSet(UIKEY, ui); applyUi(); addSig = ''; listSig = ''; st.dash.month = 0; st.dash.year = null;
      if (st.tab === 'list' && easy()) st.tab = 'set';
      toast(v + ' ✓'); renderAll(); renderSet();
    });
    root.insertBefore(h('div', { class: 'card stack' }, cardHead('Como queres ver a app', 'Só muda neste telemóvel · os dados são os mesmos'), modeCtl.el,
      easy() ? h('div', { class: 'hint', text: 'Fácil: só o essencial, com botões grandes. Adicionar, ver o mês e as contas.' }) : null,
      easy() ? h('button', { type: 'button', class: 'ghost block', text: 'Ver todas as despesas', onclick: function () { openList('Todas as despesas', function () { return true; }); } }) : null,
      easy() ? null : h('div', { class: 'hint', text: lite() ? 'Simples: adicionar despesas, ver quanto gastámos e quem deve a quem, com menos coisas no ecrã. Tudo o que adicionas aparece também na versão completa.' : 'Completo: todos os gráficos, o orçamento, a conta conjunta e o que sobra a cada um. Se for demais, muda para Simples.' })), root.firstChild);
    root.append(pushCard());
    if (!lite()) root.append(budgetSettingsCard());
    if (easy()) {
      var meE = conf ? segCtl('me', [conf.p1, conf.p2], ui.me === 'p2' ? conf.p2 : (ui.me === 'p1' ? conf.p1 : ''), function (v) {
        ui.me = same(v, conf.p2) ? 'p2' : 'p1'; lsSet(UIKEY, ui); addSig = ''; pushResync(); toast(v + ' ✓');
      }) : null;
      if (meE) root.append(h('div', { class: 'card stack' }, cardHead('Este telemóvel é de'), meE.el));
      return;
    }

    /* aspeto */
    var themeCtl = segCtl('theme', ['Automático', 'Claro', 'Escuro'], { auto: 'Automático', light: 'Claro', dark: 'Escuro' }[ui.theme], function (v) {
      ui.theme = { 'Automático': 'auto', 'Claro': 'light', 'Escuro': 'dark' }[v]; lsSet(UIKEY, ui); applyUi(); renderAll();
    });
    var sw = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Cor de destaque' });
    ACCENTS.forEach(function (a) {
      sw.append(h('button', { type: 'button', class: 'sw', style: 'background:' + a.l, 'aria-label': a.n, 'aria-pressed': String(ui.accent === a.id), title: a.n,
        onclick: function () { ui.accent = a.id; lsSet(UIKEY, ui); applyUi(); renderSet(); } }));
    });
    var file = h('input', { type: 'file', accept: 'image/*', hidden: true });
    file.addEventListener('change', function () { if (file.files && file.files[0]) pickPhoto(file.files[0]); });
    var meCtl = conf ? segCtl('me', [conf.p1, conf.p2], ui.me === 'p2' ? conf.p2 : (ui.me === 'p1' ? conf.p1 : ''), function (v) {
      ui.me = same(v, conf.p2) ? 'p2' : 'p1'; lsSet(UIKEY, ui); addSig = ''; pushResync(); toast('Este telemóvel é de ' + v + ' ✓');
    }) : null;
    root.append(h('div', { class: 'card stack' },
      cardHead('Aspeto', 'Só muda neste telemóvel'),
      meCtl ? h('div', null, h('div', { class: 'lbl', style: 'margin-top:0', text: 'De quem é este telemóvel' }), meCtl.el, h('div', { class: 'hint', text: 'Serve só para a app abrir os gastos pessoais já com o teu nome.' })) : null,
      h('div', { class: 'lbl', text: 'Tema' }), themeCtl.el,
      h('div', { class: 'lbl', text: 'Cor de destaque' }), sw,
      h('div', { class: 'lbl', text: 'Foto de fundo' }),
      h('div', { class: 'btn-row', style: 'margin-top:0' },
        h('button', { type: 'button', class: 'ghost', text: 'Escolher foto…', onclick: function () { file.click(); } }),
        lsGet(BGKEY) ? h('button', { type: 'button', class: 'ghost', text: 'Tirar foto', onclick: function () { lsDel(BGKEY); applyBg(); renderSet(); } }) : null),
      file));

    if (conf && st.loaded && st.serverV >= 5) root.append(fileCard());

    /* servidor */
    var srv = h('div', { class: 'card stack' }, cardHead('Servidor', st.legacy ? 'Versão antiga' : 'Versão ' + (st.serverV || '—')));
    if (lite() && !st.legacy) srv = h('div', { class: 'card stack' });
    if (st.legacy) {
      srv.append(h('div', { class: 'muted', text: 'Para ter o painel, as dívidas e a edição: abre o Apps Script da folha, substitui o conteúdo de Código.gs pelo ficheiro novo, e em Implementar › Gerir implementações escolhe o lápis, «Nova versão» e Implementar. O endereço e o código mantêm-se e nenhum telemóvel precisa de ser ligado outra vez.' }));
    } else if (!lite()) {
      srv.append(h('div', { class: 'muted', text: st.serverV < 5 ? 'Funciona, mas há uma versão mais nova (5) com gastos pessoais e o que sobra a cada um. Para a ter, segue os passos do cartão «Dinheiro e poupança».' : 'Tudo certo: a app lê e escreve diretamente na folha de cálculo.' }));
    }
    srv.append(confirmBtn('Desligar este telemóvel', 'Toca outra vez para confirmar', function () { showSetup('Telemóvel desligado.'); }, 'ghost block'));
    root.append(srv);
    if (st.setFocus) { st.setFocus = ''; var bcEl = $('#budCard'); if (bcEl) setTimeout(function () { bcEl.scrollIntoView(); }, 0); }
  }

  function share(errEl) {
    if (!CFG) return;
    var link = '', make = function (t) { link = location.origin + location.pathname + '#u=' + encodeURIComponent(CFG.u) + '&t=' + encodeURIComponent(t); };
    if (st.serverV >= 9 && !share.t) {   // o outro aparelho leva um código próprio, não o deste
      api('invite').then(function (r) { share.t = r.t; share(errEl); }, function (e) { errEl.textContent = errMsg(e); });
      return;
    }
    var own = share.t; make(own || CFG.t); share.t = ''; errEl.textContent = '';
    var text = 'Abre este link no telemóvel para ligar a app das despesas da casa:';
    if (navigator.share) navigator.share({ title: 'Despesas da casa', text: text, url: link }).catch(function (e) {
      if (e && e.name === 'NotAllowedError') { share.t = own; errEl.textContent = 'O link está pronto: toca outra vez em «Partilhar acesso».'; }   // o servidor demorou e o telemóvel já não aceita abrir a partilha
    });
    else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(function () { toast('Link copiado ✓'); }, function () { errEl.textContent = link; });
    else errEl.textContent = link;
  }

  /* ====================== aspeto: tema, cor, foto ====================== */

  function isDark() {
    return ui.theme === 'dark' || (ui.theme === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function applyUi() {
    var root = document.documentElement;
    if (ui.theme === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', ui.theme);
    var a = ACCENTS.filter(function (x) { return x.id === ui.accent; })[0] || ACCENTS[0], dark = isDark();
    root.style.setProperty('--accent', dark ? a.d : a.l);
    root.style.setProperty('--accent-ink', dark ? '#0f1522' : '#ffffff');
    document.body.classList.toggle('lite', lite());
    document.body.classList.toggle('easy', easy());
    var NL = easy() ? { add: 'Adicionar', dash: 'Mês', debt: 'Contas', list: 'Despesas', set: 'Mais' }
      : { add: 'Adicionar', dash: lite() ? 'Resumo' : 'Painel', debt: 'Dívidas', list: 'Despesas', set: 'Definições' };
    Object.keys(NL).forEach(function (k) { var sp = $('#nav [data-tab=' + k + '] span'); if (sp) sp.textContent = NL[k]; });
    var lb = $('#nav [data-tab=list]'); if (lb) lb.hidden = easy();
    var pvb = $('#pvBar');
    if (preview && !pvb) {
      pvb = h('div', { id: 'pvBar', class: 'pvbar', role: 'status' });
      document.body.insertBefore(pvb, document.body.firstChild);
    }
    if (pvb) {
      pvb.textContent = '';
      if (!preview) pvb.hidden = true;
      else {
        var nm = { easy: 'Fácil', lite: 'Simples', pro: 'Completo' }[preview];
        pvb.hidden = false;
        pvb.append(h('span', { text: 'A ver a versão ' + nm }),
          h('button', { type: 'button', text: 'Ficar com esta', onclick: function () {
            ui.mode = preview; preview = ''; lsSet(UIKEY, ui); try { history.replaceState(null, '', location.pathname); } catch (e) {}
            applyUi(); addSig = ''; listSig = ''; renderAll(); toast(nm + ' ✓'); } }),
          h('button', { type: 'button', text: 'Sair', onclick: function () {
            preview = ''; try { history.replaceState(null, '', location.pathname); } catch (e) {}
            applyUi(); addSig = ''; listSig = ''; renderAll(); } }));
      }
    }
    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#12151c' : a.l);
  }
  function applyBg() {
    var data = lsGet(BGKEY);
    var set = function (url) {
      document.documentElement.style.setProperty('--bgimg', 'url("' + url + '")');
      document.body.classList.add('hasbg');
    };
    if (typeof data === 'string' && data.indexOf('data:image/') === 0) { set(data); return; }
    document.body.classList.remove('hasbg');
    var im = new Image(); // ficheiro fundo.jpg no GitHub (opcional)
    im.onload = function () { if (!lsGet(BGKEY)) set('fundo.jpg'); };
    im.src = 'fundo.jpg';
  }
  function pickPhoto(file) {
    var url = URL.createObjectURL(file), im = new Image();
    im.onload = function () {
      var max = 1100, k = Math.min(1, max / Math.max(im.width, im.height));
      var cv = document.createElement('canvas'); cv.width = Math.round(im.width * k); cv.height = Math.round(im.height * k);
      cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      var ok = lsSet(BGKEY, cv.toDataURL('image/jpeg', 0.62));
      if (!ok) toast('A foto é demasiado grande para guardar. Tenta outra.', { err: true });
      applyBg(); renderSet();
    };
    im.onerror = function () { URL.revokeObjectURL(url); toast('Não consegui abrir essa imagem.', { err: true }); };
    im.src = url;
  }
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (mq.addEventListener) mq.addEventListener('change', function () { if (ui.theme === 'auto') applyUi(); });
  }

  /* ====================== arranque ====================== */

  var saved0 = lsGet(UIKEY);
  if (saved0 && typeof saved0 === 'object') ui = Object.assign(ui, saved0);
  applyUi();
  applyBg();

  // Link de acesso: …/#u=<servidor>&t=<código>. Guarda e limpa o endereço.
  var hash = location.hash.replace(/^#/, '');
  if (hash) {
    var p = new URLSearchParams(hash), lu = p.get('u'), lt = p.get('t');
    if (lu && !lt && URL_OK.test(lu)) { history.replaceState(null, '', location.pathname + location.search); lsSet(SRVKEY, lu); }   // link de entrada: só o endereço
    if (lu && lt) {
      history.replaceState(null, '', location.pathname + location.search);
      if (URL_OK.test(lu)) { lsSet(STORE, { u: lu, t: lt }); lsDel(CACHE); }
    }
  }

  var saved = lsGet(STORE);
  if (saved && saved.u && saved.t && URL_OK.test(saved.u)) {
    CFG = saved; lsSet(SRVKEY, saved.u);
    showApp();
    var cached = lsGet(CACHE);
    if (cached && cached.cfg && cached.exp) applyData(cached, true); // abre já com os últimos números
    else renderAll();
    refresh().then(function () { qFlush(); });
    // Ficheiro partilhado por outra app (talão, extrato do banco): o service worker deixou-o guardado; lê-se e apaga-se logo.
    var came = /[?&](?:partilha|extrato)=(\w+)/.exec(location.search);
    if (came && came[1] !== '1') { history.replaceState(null, '', location.pathname); openReceipt(null, came[1]); }
    else if (came && window.caches) {
      history.replaceState(null, '', location.pathname);
      caches.open('despesas-partilha').then(function (c) {
        return c.match('partilhado').then(function (r) { return r ? r.blob().then(function (b) { return new File([b], decodeURIComponent(r.headers.get('x-nome') || 'ficheiro'), { type: b.type }); }) : null; });
      }).then(function (f) {
        caches.delete('despesas-partilha');
        if (f) openShared(f); else openReceipt(null, 'vazio');
      }).catch(function () { openReceipt(null, 'erro'); });
    } else if (window.caches) caches.delete('despesas-partilha');
  } else {
    if (window.caches) caches.delete('despesas-partilha');   // sem sessão não há onde o pôr: não fica cá nada
    showSetup('');
  }

  // Ao voltar à app, atualiza se os dados já têm algum tempo.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && CFG) qFlush();
    if (document.visibilityState === 'visible' && CFG && !busy && !sheetStack.length && Date.now() - st.fetchedAt > 45000) refresh();
  });

  // Com a app aberta, vai ver se há despesas novas de minuto a minuto (sem mexer no que estás a escrever).
  setInterval(function () {
    if (CFG && document.visibilityState === 'visible') qFlush();
    var a = document.activeElement, typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
    if (document.visibilityState === 'visible' && CFG && st.loaded && !busy && !sheetStack.length && !typing && st.tab !== 'set' && Date.now() - st.fetchedAt > 55000) refresh();
  }, 20000);

  if ('serviceWorker' in navigator) { window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); }); }
})();
