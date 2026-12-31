/* Leitor de talões: corre inteiro no telemóvel (PP-OCRv5 via onnxruntime-web). Nada é enviado para fora.
 * Só é carregado quando se carrega em «Ler talão». Os ficheiros (~24 MB) ficam guardados no telemóvel
 * depois da primeira vez (ver sw.js, cache «despesas-ocr»).
 *
 *   Ocr.ready(onProgress)           → Promise; descarrega e prepara o leitor
 *   Ocr.read(fileOrBlob, onStatus)  → Promise<{ lines: [{ text, score, y, h }], text }>
 */
(function (root) {
  'use strict';

  var BASE = './ocr/';
  var DET_MAX = 1280;      // lado maior da imagem para a deteção (múltiplo de 32)
  var SRC_MAX = 2200;      // lado maior da imagem de trabalho (os recortes saem daqui)
  var S = { ort: null, det: null, rec: null, chars: null, loading: null };

  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = src; s.onload = res;
      s.onerror = function () { rej(new Error('Não consegui carregar o leitor (sem rede?).')); };
      document.head.appendChild(s);
    });
  }

  /** Descarrega um ficheiro e vai dizendo quantos bytes já chegaram. */
  function getBuf(url, onBytes) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('Falhou ' + url.replace(BASE, '') + ' (' + r.status + ')');
      if (!r.body || !r.body.getReader) return r.arrayBuffer().then(function (b) { onBytes(b.byteLength); return b; });
      var rd = r.body.getReader(), parts = [], got = 0;
      return (function pump() {
        return rd.read().then(function (x) {
          if (x.done) {
            var out = new Uint8Array(got), o = 0;
            parts.forEach(function (p) { out.set(p, o); o += p.length; });
            return out.buffer;
          }
          parts.push(x.value); got += x.value.length; onBytes(x.value.length);
          return pump();
        });
      })();
    });
  }

  /** Um ficheiro do leitor. Quem o tiver guardado de outra maneira diz onde em `OcrPart(nome, contar)`. */
  function part(name, tick) { return root.OcrPart ? root.OcrPart(name, tick) : getBuf(BASE + name, tick); }

  var TOTAL = 11210254 + 4748769 + 8066518 + 2617;

  function ready(onProgress) {
    if (S.rec) return Promise.resolve();
    if (S.loading) return S.loading;
    var done = 0;
    function tick(n) { done += n; if (onProgress) onProgress(Math.min(1, done / TOTAL)); }
    S.loading = loadScript(BASE + 'ort.wasm.min.js').then(function () {
      var ort = root.ort; S.ort = ort;
      return Promise.all([
        part('ort-wasm-simd-threaded.wasm', tick),
        part('det.onnx', tick),
        part('rec.onnx', tick),
        part('dict.txt', tick)
      ]).then(function (f) {
        ort.env.wasm.wasmBinary = f[0];
        ort.env.wasm.wasmPaths = new URL(BASE, document.baseURI).href;   // tem de ser absoluto (o ort resolve a partir do próprio script)
        ort.env.wasm.numThreads = 1;      // sem «crossOriginIsolated» não há threads
        ort.env.wasm.proxy = false;
        var opt = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
        return Promise.all([ort.InferenceSession.create(new Uint8Array(f[1]), opt), ort.InferenceSession.create(new Uint8Array(f[2]), opt)]).then(function (s) {
          S.det = s[0]; S.rec = s[1];
          var lines = new TextDecoder('utf-8').decode(f[3]).split('\n');
          if (lines.length && lines[lines.length - 1] === '') lines.pop();
          lines = lines.map(function (l) { return l.replace(/\r$/, ''); });
          S.chars = lines.concat([' ']);   // índice 0 = «branco» do CTC (a 1.ª linha do ficheiro é vazia); o último = espaço
        });
      });
    }).then(function () { S.loading = null; }, function (e) { S.loading = null; throw e; });
    return S.loading;
  }

  /* ---------- imagem ---------- */

  function canvas(w, h) { var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }

  function bitmapOf(file) {
    if (root.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return createImageBitmap(file); });
    }
    return new Promise(function (res, rej) {
      var u = URL.createObjectURL(file), im = new Image();
      im.onload = function () { URL.revokeObjectURL(u); res(im); };
      im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('Não consegui abrir a imagem.')); };
      im.src = u;
    });
  }
  function dims(b) { return { w: b.naturalWidth || b.width, h: b.naturalHeight || b.height }; }

  /** Imagem de trabalho: reduzida (se for enorme) e rodada de 0/90/180/270 graus. */
  function work(bmp, rot) {
    var d = dims(bmp), k = Math.min(1, SRC_MAX / Math.max(d.w, d.h));
    var w = d.w * k, h = d.h * k, sw = rot % 180 ? h : w, sh = rot % 180 ? w : h;
    var c = canvas(sw, sh), x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.translate(c.width / 2, c.height / 2); x.rotate(rot * Math.PI / 180);
    x.drawImage(bmp, -w / 2, -h / 2, w, h);
    return c;
  }

  /* ---------- deteção (DB) ---------- */

  var MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

  /** O leitor ocupa o telemóvel de seguida. De vez em quando dá a vez ao ecrã, para a pessoa ver que está a andar. */
  var turn = 0;
  function breathe(now) { var t = Date.now(); if (!now && t - turn < 70) return Promise.resolve(); return new Promise(function (ok) { setTimeout(function () { turn = Date.now(); ok(); }, now ? 30 : 0); }); }

  function detect(src) { return breathe(true).then(function () { return find(src); }); }
  function find(src) {
    var ort = S.ort, k = Math.min(1, DET_MAX / Math.max(src.width, src.height));
    var W = Math.max(32, Math.round(src.width * k / 32) * 32), H = Math.max(32, Math.round(src.height * k / 32) * 32);
    var c = canvas(W, H), x = c.getContext('2d'); x.drawImage(src, 0, 0, W, H);
    var px = x.getImageData(0, 0, W, H).data, n = W * H, inp = new Float32Array(3 * n);
    // os modelos do Paddle esperam BGR
    for (var i = 0; i < n; i++) {
      inp[i] = (px[i * 4 + 2] / 255 - MEAN[0]) / STD[0];
      inp[n + i] = (px[i * 4 + 1] / 255 - MEAN[1]) / STD[1];
      inp[2 * n + i] = (px[i * 4] / 255 - MEAN[2]) / STD[2];
    }
    return S.det.run({ x: new ort.Tensor('float32', inp, [1, 3, H, W]) }).then(function (out) {
      var map = out[S.det.outputNames[0]].data;
      return { boxes: boxesFrom(map, W, H), W: W, H: H };
    });
  }

  /** Componentes ligadas do mapa de probabilidade → retângulos (rodados) à volta de cada linha de texto. */
  function boxesFrom(map, W, H) {
    var THR = 0.3, n = W * H, seen = new Uint8Array(n), stack = new Int32Array(n), pix = new Int32Array(n), boxes = [];
    for (var s = 0; s < n; s++) {
      if (seen[s] || map[s] <= THR) continue;
      var sp = 0, cnt = 0; stack[sp++] = s; seen[s] = 1;
      while (sp) {
        var p = stack[--sp]; pix[cnt++] = p;
        var px = p % W, py = (p / W) | 0, q;
        if (px > 0 && !seen[q = p - 1] && map[q] > THR) { seen[q] = 1; stack[sp++] = q; }
        if (px < W - 1 && !seen[q = p + 1] && map[q] > THR) { seen[q] = 1; stack[sp++] = q; }
        if (py > 0 && !seen[q = p - W] && map[q] > THR) { seen[q] = 1; stack[sp++] = q; }
        if (py < H - 1 && !seen[q = p + W] && map[q] > THR) { seen[q] = 1; stack[sp++] = q; }
      }
      if (cnt < 12) continue;
      var sx = 0, sy = 0, sc = 0, i, x, y;
      for (i = 0; i < cnt; i++) { x = pix[i] % W; y = (pix[i] / W) | 0; sx += x; sy += y; sc += map[pix[i]]; }
      if (sc / cnt < 0.5) continue;
      var mx = sx / cnt, my = sy / cnt, cxx = 0, cyy = 0, cxy = 0;
      for (i = 0; i < cnt; i++) { x = (pix[i] % W) - mx; y = ((pix[i] / W) | 0) - my; cxx += x * x; cyy += y * y; cxy += x * y; }
      var th = 0.5 * Math.atan2(2 * cxy, cxx - cyy), co = Math.cos(th), si = Math.sin(th);
      var u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9, u, v;
      for (i = 0; i < cnt; i++) {
        x = (pix[i] % W) - mx; y = ((pix[i] / W) | 0) - my;
        u = x * co + y * si; v = -x * si + y * co;
        if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
      }
      var w = u1 - u0 + 1, h = v1 - v0 + 1;
      if (Math.min(w, h) < 4) continue;
      var d = w * h * 1.6 / (2 * (w + h));   // «unclip» do DB: devolve o tamanho real do texto
      w += 2 * d; h += 2 * d;
      var cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      boxes.push({ cx: mx + cu * co - cv * si, cy: my + cu * si + cv * co, w: w, h: h, th: th });
    }
    return boxes;
  }

  /* ---------- leitura (CTC) ---------- */

  function crop(src, b, sx, sy) {
    var wS = b.w * sx, hS = b.h * sy, outH = 48, outW = Math.min(1600, Math.max(16, Math.round(outH * wS / hS)));
    var c = canvas(outW, outH), x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, outW, outH);
    x.translate(outW / 2, outH / 2); x.scale(outW / wS, outH / hS); x.rotate(-b.th); x.translate(-b.cx * sx, -b.cy * sy);
    x.drawImage(src, 0, 0);
    return c;
  }

  function recognize(cv) {
    var ort = S.ort, W = cv.width, H = 48, n = W * H, px = cv.getContext('2d').getImageData(0, 0, W, H).data, inp = new Float32Array(3 * n);
    for (var i = 0; i < n; i++) {
      inp[i] = (px[i * 4 + 2] / 255 - 0.5) / 0.5;
      inp[n + i] = (px[i * 4 + 1] / 255 - 0.5) / 0.5;
      inp[2 * n + i] = (px[i * 4] / 255 - 0.5) / 0.5;
    }
    return S.rec.run({ x: new ort.Tensor('float32', inp, [1, 3, H, W]) }).then(function (out) {
      var o = out[S.rec.outputNames[0]], T = o.dims[1], C = o.dims[2], d = o.data, txt = '', last = 0, sum = 0, m = 0;
      for (var t = 0; t < T; t++) {
        var best = 0, bv = -1, off = t * C;
        for (var c = 0; c < C; c++) if (d[off + c] > bv) { bv = d[off + c]; best = c; }
        if (best !== 0 && best !== last) { txt += S.chars[best] || ''; sum += bv; m++; }
        last = best;
      }
      return { text: txt, score: m ? sum / m : 0 };
    });
  }

  /* ---------- tudo junto ---------- */

  function median(a) { a = a.slice().sort(function (x, y) { return x - y; }); return a.length ? a[a.length >> 1] : 0; }

  /** Agrupa as caixas em linhas (de cima para baixo) e junta as que estão na mesma linha (da esquerda para a direita). */
  function toLines(items) {
    items.sort(function (a, b) { return a.b.cy - b.b.cy; });
    var mh = median(items.map(function (i) { return i.b.h; })) || 10, rows = [];
    items.forEach(function (it) {
      var r = rows[rows.length - 1];
      if (r && Math.abs(it.b.cy - r.cy) < mh * 0.55) { r.items.push(it); r.cy = (r.cy * (r.items.length - 1) + it.b.cy) / r.items.length; }
      else rows.push({ cy: it.b.cy, items: [it] });
    });
    return rows.map(function (r) {
      r.items.sort(function (a, b) { return a.b.cx - b.b.cx; });
      var txt = '', prev = null, sc = 0;
      r.items.forEach(function (it) {
        if (prev) {
          var gap = (it.b.cx - it.b.w / 2) - (prev.b.cx + prev.b.w / 2);
          txt += gap > it.b.h * 1.2 ? '  ' : ' ';
        }
        txt += it.r.text; sc += it.r.score; prev = it;
      });
      return { text: txt.trim(), score: sc / r.items.length, y: r.cy, h: median(r.items.map(function (i) { return i.b.h; })) };
    }).filter(function (l) { return l.text; });
  }

  /** Lê o texto de (parte das) caixas. `only` limita a quantidade (usado para escolher a orientação). */
  function recBoxes(src, d, list, onStatus, label) {
    var sx = src.width / d.W, sy = src.height / d.H, items = [], i = 0;
    function next() {
      if (i >= list.length) return Promise.resolve(items);
      var b = list[i++];
      if (onStatus && label) onStatus(label + ' ' + i + ' de ' + list.length);
      return breathe().then(function () { return recognize(crop(src, b, sx, sy)); }).then(function (r) { if (r.text.trim()) items.push({ b: b, r: r }); return next(); });
    }
    return next();
  }

  function meanScore(items) {
    return items.length ? items.reduce(function (a, i) { return a + i.r.score; }, 0) / items.length : 0;
  }

  /**
   * Um talão digital partilhado por uma app de loja é uma imagem muito comprida: reduzida inteira, as letras ficavam ilegíveis.
   * Lê-se aos bocados, que se sobrepõem um pouco; de cada um só contam as linhas do seu miolo, para nenhuma sair cortada nem repetida.
   */
  function readTall(bmp, onStatus) {
    var d = dims(bmp), W = Math.min(d.w, 1280), k = W / d.w, H = Math.round(d.h * k), step = Math.round(Math.max(W, 900) * 1.1), over = 160, all = [], n = Math.max(1, Math.ceil((H - over) / step)), i = 0;
    function next() {
      if (i >= n) return Promise.resolve(all);
      var y0 = i * step, h = Math.min(step + over, H - y0), top = i ? y0 + over / 2 : 0, end = i === n - 1 ? H + 1 : y0 + step + over / 2, c = canvas(W, h), x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, W, h); x.drawImage(bmp, 0, y0 / k, d.w, h / k, 0, 0, W, h);
      i++;
      if (onStatus) onStatus('A ler o talão: parte ' + i + ' de ' + n);
      return detect(c).then(function (t) {
        var sx = W / t.W, sy = h / t.H, mine = t.boxes.filter(function (b) { var y = y0 + b.cy * sy; return y >= top && y < end; });
        return recBoxes(c, t, mine).then(function (its) { its.forEach(function (it) { var b = it.b; all.push({ r: it.r, b: { cx: b.cx * sx, cy: y0 + b.cy * sy, w: b.w * sx, h: b.h * sy, th: b.th } }); }); return next(); });
      });
    }
    return next();
  }

  /** Lê uma fotografia de um talão. Roda a imagem se estiver de lado ou ao contrário. */
  function read(file, onStatus) {
    var bmp;
    return ready().then(function () { return bitmapOf(file); }).then(function (b) {
      bmp = b;
      if (onStatus) onStatus('A procurar o texto…');
      var z = dims(bmp);
      if (z.h > z.w * 2.6 && z.h > 1500) return readTall(bmp, onStatus).then(function (items) { var l = toLines(items); return { lines: l, text: l.map(function (x) { return x.text; }).join('\n'), rot: 0 }; });
      var s0 = work(bmp, 0);
      return detect(s0).then(function (d0) {
        var ang = d0.boxes.map(function (b) { return Math.abs(b.th); });
        var sideways = ang.length > 3 && median(ang) > Math.PI / 4;
        var cands = sideways ? [90, 270] : [0], out = [];
        function trial(rot) {
          var src = rot === 0 ? s0 : work(bmp, rot);
          return (rot === 0 ? Promise.resolve(d0) : detect(src)).then(function (d) {
            var big = d.boxes.slice().sort(function (a, b) { return b.w - a.w; }).slice(0, 8);
            return recBoxes(src, d, big).then(function (it) { var t = { rot: rot, src: src, d: d, sc: meanScore(it) }; out.push(t); return t; });
          });
        }
        function seq(list) { return list.reduce(function (p, r) { return p.then(function () { if (onStatus && r) onStatus('A rodar a imagem…'); return trial(r); }); }, Promise.resolve()); }
        return seq(cands).then(function () {
          if (!sideways && out[0].sc < 0.8) return seq([180]);   // talvez esteja ao contrário
        }).then(function () {
          var best = out.reduce(function (a, b) { return b.sc > a.sc ? b : a; });
          return recBoxes(best.src, best.d, best.d.boxes, onStatus, 'A ler o texto…').then(function (items) {
            var lines = toLines(items);
            return { lines: lines, text: lines.map(function (l) { return l.text; }).join('\n'), rot: best.rot };
          });
        });
      });
    }).then(function (r) { if (bmp && bmp.close) bmp.close(); return r; }, function (e) { if (bmp && bmp.close) bmp.close(); throw e; });
  }

  root.Ocr = { ready: ready, read: read, _s: S };
})(window);
