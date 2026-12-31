/* Talões que chegam de fora: uma imagem ou um PDF partilhado por outra app (Lidl Plus, e-mail, galeria).
 * Corre tudo no telemóvel. Precisa de ocr.js e de extrato.js (leitor de PDF).
 *
 *   Talao.kind(file)             → Promise<'imagem' | 'pdf' | 'folha' | ''>; olha para o conteúdo, não para o nome
 *   Talao.sort(file)             → Promise<'talao' | 'extrato'>; um PDF com vários movimentos datados é um extrato do banco
 *   Talao.text(file, onStatus, onDownload) → Promise<{ text }>; de um PDF com texto lê-se o texto, sem carregar o leitor de imagens
 */
(function (root) {
  'use strict';

  function kind(file) {
    return file.slice(0, 16).arrayBuffer().then(function (b) {
      var u = new Uint8Array(b), s = String.fromCharCode.apply(null, u);
      if (s.slice(0, 4) === '%PDF') return 'pdf';
      if (s.slice(0, 2) === 'PK') return 'folha';
      if ((u[0] === 0xff && u[1] === 0xd8) || s.slice(1, 4) === 'PNG' || s.slice(0, 4) === 'GIF8' || s.slice(0, 2) === 'BM' || (s.slice(0, 4) === 'RIFF' && s.slice(8, 12) === 'WEBP') || /^ftyp(hei|hev|mif|avif)/.test(s.slice(4, 12))) return 'imagem';
      return /^image\//.test(file.type || '') ? 'imagem' : /\.(csv|txt)$/i.test(file.name || '') || /^text\//.test(file.type || '') ? 'folha' : '';
    });
  }

  function sort(file) {
    return root.Extrato.read(file).then(function (r) { return r.sections[0].rows.length > 1 ? 'extrato' : 'talao'; }, function () { return 'talao'; });
  }

  function photo(b, onStatus, onDownload) { return root.Ocr.ready(onDownload).then(function () { return root.Ocr.read(b, onStatus); }); }

  function pdfText(file, onStatus, onDownload) {
    return file.arrayBuffer().then(function (buf) {
      return root.Extrato.pdfLines(buf.slice(0)).then(function (ls) {
        var t = ls.map(function (l) { return l.s; }).join('\n');
        if ((t.match(/[A-Za-zÀ-ÿ0-9]/g) || []).length > 30) return { text: t };
        // o PDF só tem a fotografia do talão: desenha-se cada página e lê-se como imagem
        return root.Extrato.pdfPages(buf.slice(0), 1200, 4).then(function (cs) {
          var out = [], i = 0;
          function next() { if (i >= cs.length) return { text: out.join('\n') }; return new Promise(function (ok) { cs[i++].toBlob(ok, 'image/png'); }).then(function (b) { return photo(b, onStatus, onDownload); }).then(function (r) { out.push(r.text); return next(); }); }
          return next();
        });
      });
    }).catch(function (e) { throw e && e.name === 'PasswordException' ? new Error('Este PDF tem palavra-passe.') : e && e.name === 'InvalidPDFException' ? new Error('O PDF parece estar estragado.') : e; });
  }

  function text(file, onStatus, onDownload) {
    return kind(file).then(function (k) {
      if (k === 'pdf') return pdfText(file, onStatus, onDownload);
      if (k === 'imagem') return photo(file, onStatus, onDownload);
      throw new Error('Isto não é um talão em imagem nem em PDF.');
    });
  }

  root.Talao = { kind: kind, sort: sort, text: text };
})(window);
