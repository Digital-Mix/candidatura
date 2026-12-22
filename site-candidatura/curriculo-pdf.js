// Modelo do currículo em PDF. Independente da interface do site.
// Todas as medidas (pt) foram extraídas do PDF original.
const PAG = { w: 595.2756, h: 841.8898 };
const X = 45.68504, LARG = 503.9055, TOPO = 807.5433, BASE = 28.3465;
const COL2 = 269.2913, COL_DATA = 401.8583;
const PRETO = 0, CINZA_TITULO = 0.2, CINZA = 0.266667;

// h = altura da linha; b = distância da base da linha até a linha de base do texto
const E = {
  nome:   { f: 'negrito', s: 25,   h: 30,   b: 5,   c: PRETO },
  titulo: { f: 'normal',  s: 13,   h: 17,   b: 4,   c: CINZA_TITULO },
  contato:{ f: 'normal',  s: 9.5,  h: 12,   b: 2.5, c: PRETO },
  secao:  { f: 'negrito', s: 11,   h: 14,   b: 3,   c: PRETO },
  obj:    { f: 'normal',  s: 10.5, h: 14,   b: 3.5, c: PRETO },
  cargo:  { f: 'negrito', s: 10.4, h: 13.5, b: 2.6, c: PRETO },
  data:   { f: 'normal',  s: 9,    h: 13.5, b: 4.5, c: CINZA },
  inst:   { f: 'italico', s: 9.2,  h: 11.5, b: 2.3, c: CINZA },
  texto:  { f: 'normal',  s: 9,    h: 11.5, b: 2.5, c: PRETO },
  sub:    { f: 'negrito', s: 9.3,  h: 11.5, b: 2.2, c: PRETO },
  item:   { f: 'normal',  s: 9,    h: 10.9, b: 1.9, c: PRETO },
};
const ANTES_SECAO = 11, APOS_BLOCO = 6;

const ativos = l => (l || []).filter(i => i.on !== false);
const textos = l => ativos(l).map(i => (i.texto || '').trim()).filter(Boolean);

/** Gera o currículo. Retorna { bytes, paginas, removidos }. */
export async function gerarCurriculo(d, cargo = '') {
  const { PDFDocument, StandardFonts, grayscale, PDFString, LineCapStyle } = globalThis.PDFLib;
  const doc = await PDFDocument.create();
  const nomeDoc = `Currículo - ${(d.nome || '').trim()}`;
  doc.setTitle(nomeDoc); doc.setAuthor(d.nome || '');
  const F = {
    normal: await doc.embedFont(StandardFonts.Helvetica),
    negrito: await doc.embedFont(StandardFonts.HelveticaBold),
    italico: await doc.embedFont(StandardFonts.HelveticaOblique),
  };
  const aceitos = new Set(F.normal.getCharacterSet());
  const removidos = new Set();
  const limpa = t => [...String(t ?? '').normalize('NFC').replace(/\s+/g, ' ')]
    .filter(ch => aceitos.has(ch.codePointAt(0)) || (removidos.add(ch), false)).join('').trim();

  // Largura sem kerning, igual ao que é desenhado e ao documento original
  const cache = {};
  const larg = (t, e) => {
    let w = 0;
    for (const ch of t) w += cache[e.f + ch] ??= F[e.f].widthOfTextAtSize(ch, 1000);
    return w * e.s / 1000;
  };
  const quebra = (t, e, max) => {
    const out = []; let l = '';
    for (let p of limpa(t).split(' ').filter(Boolean)) {
      if (l && larg(l + ' ' + p, e) <= max) { l += ' ' + p; continue; }
      if (l) out.push(l);
      while (larg(p, e) > max) {
        let n = p.length - 1;
        while (n > 1 && larg(p.slice(0, n), e) > max) n--;
        out.push(p.slice(0, n)); p = p.slice(n);
      }
      l = p;
    }
    if (l) out.push(l);
    return out;
  };

  let pg, y;
  const novaPagina = () => { pg = doc.addPage([PAG.w, PAG.h]); y = TOPO; };
  novaPagina();

  const escreve = (t, e, x, base) =>
    pg.drawText(t, { x, y: base + e.b, size: e.s, font: F[e.f], color: grayscale(e.c) });
  const link = (url, x, base, w, h) => {
    const a = doc.context.register(doc.context.obj({
      Type: 'Annot', Subtype: 'Link', Rect: [x, base, x + w, base + h], Border: [0, 0, 0],
      A: { Type: 'Action', S: 'URI', URI: PDFString.of(encodeURI(url)) },
    }));
    pg.node.addAnnot(a);
  };
  const linha = (t, e, x = X) => ({ h: e.h, des: b => escreve(t, e, x, b) });
  const linhas = (t, e, max = LARG, x = X) => quebra(t, e, max).map(l => linha(l, e, x));

  // Uma unidade é um conjunto de linhas mantido na mesma página sempre que possível
  const altura = u => u.reduce((s, l) => s + l.h, 0);
  const cabe = h => y - h >= BASE - 0.01;
  const coloca = u => {
    if (!cabe(altura(u)) && y < TOPO && altura(u) <= TOPO - BASE) novaPagina();
    for (const l of u) {
      if (!cabe(l.h)) novaPagina();
      y -= l.h; l.des(y);
    }
  };
  const cabecalho = t => [
    linha(t, E.secao),
    { h: 2.8, des: b => pg.drawLine({ start: { x: X, y: b }, end: { x: X + LARG, y: b }, thickness: 0.8, color: grayscale(0), lineCap: LineCapStyle.Round }) },
    { h: 6, des: () => {} },
  ];
  const secao = (t, unidades, apos) => {
    unidades = unidades.filter(u => u.length);
    if (!unidades.length) return;
    y -= ANTES_SECAO;
    unidades.forEach((u, i) => {
      coloca(i ? u : [...cabecalho(t), ...u]);
      if (apos === 'todos' || (apos === 'entre' && i < unidades.length - 1)) y -= APOS_BLOCO;
    });
  };

  // ---- Cabeçalho ----
  const topo = (t, e, links = [], direita = false) => quebra(t, e, LARG).forEach(l => {
    const x = X + (LARG - larg(l, e)) / (direita ? 1 : 2);
    y -= e.h; escreve(l, e, x, y);
    for (const { alvo, url } of links) {
      const i = l.indexOf(alvo);
      if (i >= 0) link(url, x + larg(l.slice(0, i), e), y + 1, larg(alvo, e), e.h - 0.6);
    }
  });
  topo((d.nome || '').toLocaleUpperCase('pt-BR'), E.nome);
  topo(d.titulo || '', E.titulo);
  y -= 7;
  const fones = textos(d.telefones), sites = textos(d.links);
  const zap = t => { const n = t.replace(/\D/g, ''); return 'https://wa.me/' + (n.length <= 11 ? '55' + n : n); };
  topo([...textos(d.enderecos), ...textos(d.registros)].join(' | '), E.contato, [], true);
  topo([...fones, ...textos(d.emails)].join(' | '), E.contato, fones.map(f => ({ alvo: f, url: zap(f) })), true);
  topo(sites.join(' | '), E.contato,
    sites.map(s => ({ alvo: s, url: /^https?:\/\//i.test(s) ? s : 'https://' + s })), true);

  // ---- Objetivo ----
  const obj = [];
  if (cargo.trim()) obj.push(...linhas(`Atuar como ${cargo.trim().replace(/\.+$/, '')}.`, E.obj));
  if (d.pretensao?.on && d.pretensao.texto?.trim()) obj.push(...linhas(`Pretensão salarial: ${d.pretensao.texto}`, E.obj));
  secao('OBJETIVO', [obj]);

  // ---- Formação e experiência ----
  const registro = (tit, per, inst, desc) => {
    const p = limpa(per), wp = larg(p, E.data);
    const ls = linhas(tit, E.cargo, p ? Math.min(COL_DATA, LARG - wp) - 8 : LARG);
    if (!ls.length) return [];
    if (p) { const d0 = ls[0].des; ls[0].des = b => { d0(b); escreve(p, E.data, X + LARG - wp, b); }; }
    return [...ls, ...linhas(inst, E.inst), ...linhas(desc, E.texto)];
  };
  secao('FORMAÇÃO ACADÊMICA', ativos(d.formacoes).map(f => registro(f.titulo, f.periodo, f.instituicao)), 'todos');
  secao('EXPERIÊNCIA PROFISSIONAL', ativos(d.experiencias).map(x => registro(x.cargo, x.periodo, x.empresa, x.descricao)), 'todos');

  // ---- Habilidades (duas colunas) ----
  const itens = (l, x, max) => l.flatMap(t => {
    const rec = larg('• ', E.item);
    return quebra(t, E.item, max - rec).map((s, i) => i ? linha(s, E.item, x + rec) : linha('• ' + s, E.item, x));
  });
  const colunas = [['Técnicas', textos(d.tecnicas)], ['Interpessoais', textos(d.interpessoais)]]
    .filter(c => c[1].length)
    .map(([t, l], i) => [linha(t, E.sub, i ? X + COL2 : X), ...itens(l, i ? X + COL2 : X, i ? LARG - COL2 : COL2 - 8)]);
  const n = Math.max(0, ...colunas.map(c => c.length));
  secao('HABILIDADES', [Array.from({ length: n }, (_, i) => ({
    h: i ? E.item.h : E.sub.h,
    des: b => colunas.forEach(c => c[i]?.des(b)),
  }))]);

  // ---- Certificados, agrupados por subtítulo ----
  const grupos = new Map();
  for (const c of ativos(d.certificados)) {
    if (!c.texto?.trim()) continue;
    const g = (c.grupo || '').trim();
    grupos.set(g, [...(grupos.get(g) || []), c.texto]);
  }
  secao('CERTIFICADOS', [...grupos].map(([g, l]) => [...(g ? [linha(limpa(g), E.sub)] : []), ...itens(l, X, LARG)]), 'entre');

  return { bytes: await doc.save(), paginas: doc.getPageCount(), removidos: [...removidos] };
}

export const nomeArquivo = d => `Currículo - ${(d.nome || '').trim()}.pdf`;
