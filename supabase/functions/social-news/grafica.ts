// Grafiche dei post di @news.gdmadonie e della pagina Facebook news.gdmadonie
// (stile approvato da Simone il 10/12/2026, ispirato a Politicare): fondo blu
// notte, barre gialle sopra e sotto, marchio "GD MADONIE NEWS", titolo grande
// con i soggetti in giallo (**cosi'** nel testo). Cinque modelli: testo
// (anche con la fascia ULTIM'ORA), numero, sondaggio, termometro, legge ARS.
// Il testo diventa forme vettoriali (opentype.js), l'SVG diventa immagine con
// resvg e poi JPEG con jpeg-js, perche' Instagram accetta solo JPEG.
import opentype from 'npm:opentype.js@1.3.4';
import { initWasm, Resvg } from 'npm:@resvg/resvg-wasm@2.6.2';
import jpeg from 'npm:jpeg-js@0.4.4';

const W = 1080, H = 1350, L = 72, MAXW = W - L * 2;
export const ACC = '#F1CD54';
const NOTTE = '#0A1128', GIU = '#FF7A7A', CHIARO = '#E8ECF7', GRIGIO = '#C9D3EE';
const CSS = 'https://fonts.googleapis.com/css2?family=Rubik:wght@800;900&family=Figtree:wght@400;500;600;700;800;900&display=swap';
const WASM = 'https://cdn.jsdelivr.net/npm/@resvg/resvg-wasm@2.6.2/index_bg.wasm';

type Font = opentype.Font;
let pronti: Promise<Record<string, Font>> | null = null;
async function caricaFont() {
  const css = await (await fetch(CSS)).text();
  const out: Record<string, Font> = {};
  for (const b of css.split('@font-face').slice(1)) {
    const fam = b.match(/font-family:\s*'([^']+)'/)?.[1];
    const w = b.match(/font-weight:\s*(\d+)/)?.[1];
    const url = b.match(/url\(([^)]+\.ttf)\)/)?.[1];
    if (fam && w && url) out[`${fam} ${w}`] = opentype.parse(await (await fetch(url)).arrayBuffer());
  }
  for (const k of ['Rubik 900', 'Rubik 800', 'Figtree 400', 'Figtree 500', 'Figtree 600', 'Figtree 700', 'Figtree 800', 'Figtree 900']) if (!out[k]) throw new Error('Font mancante: ' + k);
  return out;
}
function prepara() {
  if (!pronti) pronti = (async () => { await initWasm(fetch(WASM)); return await caricaFont(); })().catch((e) => { pronti = null; throw e; });
  return pronti;
}

// caratteri che il font non ha diventano qualcosa di simile, o spariscono
function sicuro(f: Font, t: string) {
  return [...t.replace(/[“”]/g, '"').replace(/[‘’]/g, "'")].map((c) => (c === ' ' || f.charToGlyphIndex(c) ? c : c === '–' || c === '—' ? '-' : '')).join('');
}
function larg(f: Font, t: string, size: number, sp = 0) {
  let w = 0;
  for (const c of t) w += f.getAdvanceWidth(c, size) + sp;
  return w - (t.length ? sp : 0);
}
function path(f: Font, t: string, x: number, y: number, size: number, col: string, sp = 0, op = 1) {
  let d = '', cx = x;
  for (const c of t) { d += f.getPath(c, cx, y, size).toPathData(1); cx += f.getAdvanceWidth(c, size) + sp; }
  return d ? `<path fill="${col}"${op < 1 ? ` fill-opacity="${op}"` : ''} d="${d}"/>` : '';
}

// --- testo a capo con le parole evidenziate (**soggetto**) ---
type Parola = { t: string; g: boolean };
function parole(testo: string): Parola[] {
  const out: Parola[] = [];
  String(testo || '').split(/(\*\*[^*]+\*\*)/).forEach((pezzo) => {
    const g = /^\*\*.*\*\*$/.test(pezzo);
    const s = g ? pezzo.slice(2, -2) : pezzo;
    // la punteggiatura attaccata a una parola evidenziata resta sulla stessa riga
    s.split(/(\s+)/).forEach((w) => {
      if (!w) return;
      if (/^\s+$/.test(w)) { out.push({ t: ' ', g }); return; }
      out.push({ t: w, g });
    });
  });
  return out;
}
type Riga = Parola[];
function aCapo(f: Font, testo: string, size: number, sp: number, maxW = MAXW): Riga[] {
  const ps = parole(testo).map((p) => (p.t === ' ' ? p : { ...p, t: sicuro(f, p.t) })).filter((p) => p.t);
  const righe: Riga[] = [];
  let riga: Riga = [], w = 0;
  // raggruppa parole senza spazio in mezzo (es. "**Gangi**?")
  const blocchi: Parola[][] = [];
  let cur: Parola[] = [];
  for (const p of ps) { if (p.t === ' ') { if (cur.length) blocchi.push(cur); cur = []; } else cur.push(p); }
  if (cur.length) blocchi.push(cur);
  const spazio = f.getAdvanceWidth(' ', size) + sp;
  for (const b of blocchi) {
    const bw = b.reduce((a, p) => a + larg(f, p.t, size, sp) + sp, -sp);
    if (riga.length && w + spazio + bw > maxW) { righe.push(riga); riga = []; w = 0; }
    if (riga.length) { riga.push({ t: ' ', g: false }); w += spazio; }
    riga.push(...b); w += bw;
  }
  if (riga.length) righe.push(riga);
  return righe;
}
function disegnaRighe(f: Font, righe: Riga[], x: number, y0: number, size: number, lh: number, col: string, colG: string, sp: number) {
  let out = '';
  righe.forEach((r, i) => {
    let cx = x;
    const y = y0 + size * 0.8 + i * lh;
    for (const p of r) {
      if (p.t === ' ') { cx += f.getAdvanceWidth(' ', size) + sp; continue; }
      out += path(f, p.t, cx, y, size, p.g ? colG : col, sp);
      cx += larg(f, p.t, size, sp) + sp;
    }
  });
  return out;
}
const piuLarga = (f: Font, righe: Riga[], size: number, sp: number) => Math.max(0, ...righe.map((r) => r.reduce((a, p) => a + (p.t === ' ' ? f.getAdvanceWidth(' ', size) : larg(f, p.t, size, sp)) + sp, -sp)));

// --- pezzi comuni ---
function fondo() {
  return `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#14234A"/><stop offset="0.45" stop-color="#0F1B3A"/><stop offset="1" stop-color="${NOTTE}"/></linearGradient></defs>
  <rect width="${W}" height="${H}" fill="url(#g)"/><rect width="${W}" height="10" fill="${ACC}"/><rect y="${H - 10}" width="${W}" height="10" fill="${ACC}"/>`;
}
function testata(F: Record<string, Font>) {
  const fr = F['Rubik 900'];
  const y = 92;
  let s = path(fr, 'GD MADONIE', L, y, 34, '#FFFFFF', 0.5);
  const bx = L + larg(fr, 'GD MADONIE', 34, 0.5) + 10;
  const bw = larg(fr, 'NEWS', 26, 3) + 20;
  s += `<rect x="${bx.toFixed(1)}" y="${y - 28}" width="${bw.toFixed(1)}" height="36" rx="7" fill="${ACC}"/>`;
  s += path(fr, 'NEWS', bx + 10, y - 1, 26, NOTTE, 3);
  const fh = F['Figtree 500'], h = '@news.gdmadonie';
  s += path(fh, h, W - L - larg(fh, h, 32), y, 32, '#FFFFFF', 0, 0.9);
  return s;
}
const etichetta = (F: Record<string, Font>, tag: string, x: number, y: number) => path(F['Rubik 800'], sicuro(F['Rubik 800'], tag.toUpperCase()), x, y + 20, 24, ACC, 3);
function piede(F: Record<string, Font>, testo: string, bottom = 60, size = 24, op = 0.7) {
  const f = F['Figtree 400'];
  const righe = aCapo(f, testo, size, 0);
  const lh = size * 1.35;
  const y0 = H - bottom - righe.length * lh;
  return disegnaRighe(f, righe, L, y0, size, lh, '#FFFFFF', '#FFFFFF', 0).replace(/<path /g, `<path fill-opacity="${op}" `);
}
function triangolo(x: number, yBase: number, s: number, su: boolean, col: string) {
  const h = s * 0.85;
  return su ? `<polygon fill="${col}" points="${x},${yBase} ${x + s},${yBase} ${x + s / 2},${yBase - h}"/>`
    : `<polygon fill="${col}" points="${x},${yBase - h} ${x + s},${yBase - h} ${x + s / 2},${yBase}"/>`;
}
const num = (v: number) => String(v).replace('.', ',');

// blocco titolo + sottotitolo: sceglie la dimensione piu' grande che ci sta
function bloccoTitolo(F: Record<string, Font>, titolo: string, sotto: string, maxH: number, grande: number, piccolo: number, subSize: number) {
  const ft = F['Figtree 900'], fs = F['Figtree 400'];
  const subSp = -0.5, subLh = subSize * 1.22;
  const sr = sotto ? aCapo(fs, sotto, subSize, subSp) : [];
  for (let n = grande; n >= piccolo; n -= 2) {
    const sp = -n * 0.027, lh = n * 1.04;
    const tr = aCapo(ft, titolo, n, sp);
    const h = tr.length * lh + (sr.length ? 26 + sr.length * subLh : 0);
    if (h <= maxH && tr.length <= 6 && piuLarga(ft, tr, n, sp) <= MAXW) return { n, sp, lh, tr, sr, h, subSize, subSp, subLh };
  }
  const n = piccolo, sp = -n * 0.027, lh = n * 1.04;
  const tr = aCapo(ft, titolo, n, sp);
  return { n, sp, lh, tr, sr, h: tr.length * lh + (sr.length ? 26 + sr.length * subLh : 0), subSize, subSp, subLh };
}
function scriviBlocco(F: Record<string, Font>, b: ReturnType<typeof bloccoTitolo>, y: number) {
  let s = disegnaRighe(F['Figtree 900'], b.tr, L, y, b.n, b.lh, '#FFFFFF', ACC, b.sp);
  if (b.sr.length) s += disegnaRighe(F['Figtree 400'], b.sr, L, y + b.tr.length * b.lh + 26, b.subSize, b.subLh, CHIARO, ACC, b.subSp);
  return s;
}

// --------------------------------- modelli ---------------------------------
export type Grafica =
  | { tipo: 'testo'; tag: string; titolo: string; sotto: string; fonte: string; ultimora?: boolean }
  | { tipo: 'numero'; tag: string; dato: string; etichetta: string; titolo: string; sotto: string; fonte: string }
  | { tipo: 'sondaggio'; tag: string; titolo: string; righe: [string, number, number | null][]; nota: string }
  | { tipo: 'termometro'; tag: string; titolo: string; coalizioni: [string, number, number, number][]; liste: [string, number, string][]; nota: string }
  | { tipo: 'ars'; tag: string; titolo: string; sotto: string; fav: number; con: number; ast: number; data: string }
  | { tipo: 'foto'; tag: string; titolo: string; sotto: string; fonte: string; foto?: string };

export async function grafica(g: Grafica) {
  const F = await prepara();
  let corpo = fondo();
  if (g.tipo === 'foto' && g.foto) {
    // foto della notizia sopra (dal sito), sfumata nel blu; testo sotto
    corpo += `<image href="${g.foto}" x="0" y="10" width="${W}" height="720" preserveAspectRatio="xMidYMid slice"/>`;
    corpo += `<defs><linearGradient id="v" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${NOTTE}" stop-opacity="0.6"/><stop offset="0.25" stop-color="${NOTTE}" stop-opacity="0"/><stop offset="0.55" stop-color="#0F1B3A" stop-opacity="0"/><stop offset="1" stop-color="#0F1B3A" stop-opacity="1"/></linearGradient></defs>`;
    corpo += `<rect x="0" y="10" width="${W}" height="721" fill="url(#v)"/><rect width="${W}" height="10" fill="${ACC}"/>`;
  }
  corpo += testata(F);
  if (g.tipo === 'foto') {
    const b = bloccoTitolo(F, g.titolo, g.sotto, 560, 80, 54, 36);
    const y = Math.min(640, H - 120 - (44 + b.h));
    corpo += etichetta(F, g.tag, L, y) + scriviBlocco(F, b, y + 44);
    corpo += piede(F, 'Fonte: ' + g.fonte, 46, 22, 0.75);
  } else if (g.tipo === 'testo') {
    const basso = g.ultimora ? 300 : 140, alto = 170;
    const b = bloccoTitolo(F, g.titolo, g.sotto, H - basso - alto - 50, 94, 62, 40);
    const tot = 44 + b.h;
    const y = alto + (H - basso - alto - tot) / 2;
    corpo += etichetta(F, g.tag, L, y) + scriviBlocco(F, b, y + 44);
    if (g.ultimora) {
      const fr = F['Rubik 900'];
      const pezzo = "ULTIM'ORA  ·  ";
      let fascia = '', x = -40;
      while (x < W) { fascia += path(fr, pezzo, x, 1090 + 43, 30, NOTTE, 2); x += larg(fr, pezzo, 30, 2) + 2; }
      corpo += `<rect y="1090" width="${W}" height="64" fill="${ACC}"/>` + fascia;
    }
    corpo += piede(F, 'Fonte: ' + g.fonte, g.ultimora ? 70 : 60);
  } else if (g.tipo === 'numero') {
    const fd = F['Figtree 900'];
    let ds = 190;
    while (ds > 110 && larg(fd, sicuro(fd, g.dato), ds, -ds * 0.042) > MAXW) ds -= 10;
    const b = bloccoTitolo(F, g.titolo, g.sotto, 560, 74, 56, 36);
    const tot = ds * 0.95 + 10 + 46 + 88 + b.h;
    const y = 230 + (H - 140 - 230 - tot) / 2;
    corpo += etichetta(F, g.tag, L, 150);
    corpo += path(fd, sicuro(fd, g.dato), L, y + ds * 0.78, ds, ACC, -ds * 0.042);
    const ly = y + ds * 0.95 + 10;
    corpo += path(F['Figtree 700'], sicuro(F['Figtree 700'], g.etichetta), L, ly + 34, 38, CHIARO);
    corpo += `<rect x="${L}" y="${ly + 46 + 44}" width="140" height="4" fill="${ACC}"/>`;
    corpo += scriviBlocco(F, b, ly + 46 + 88);
    corpo += piede(F, 'Fonte: ' + g.fonte, 60);
  } else if (g.tipo === 'sondaggio') {
    const b = bloccoTitolo(F, g.titolo, '', 300, 72, 54, 36);
    const rh = 76, tot = b.h + 40 + g.righe.length * rh;
    const y = 200 + (H - 150 - 200 - tot) / 2;
    corpo += etichetta(F, g.tag, L, 150) + scriviBlocco(F, b, y);
    const max = Math.max(...g.righe.map((r) => r[1]));
    const fn = F['Figtree 800'], fv = F['Figtree 900'], fa = F['Figtree 800'];
    const tx = L + 270, tw = MAXW - 270 - 140 - 120;
    g.righe.forEach(([nome, v, d], i) => {
      const ry = y + b.h + 40 + i * rh;
      let ns = 33;
      while (ns > 22 && larg(fn, sicuro(fn, nome), ns, -0.5) > 255) ns--;
      corpo += path(fn, sicuro(fn, nome), L, ry + 34, ns, '#FFFFFF', -0.5);
      corpo += `<rect x="${tx}" y="${ry + 8}" width="${tw}" height="46" rx="6" fill="#FFFFFF" fill-opacity="0.07"/>`;
      corpo += `<rect x="${tx}" y="${ry + 8}" width="${(tw * v / max).toFixed(1)}" height="46" rx="6" fill="#FFFFFF"/>`;
      const vt = v.toFixed(1).replace('.', ',') + '%';
      corpo += path(fv, vt, tx + tw + 20 + 120 - larg(fv, vt, 40, -1), ry + 46, 40, '#FFFFFF', -1);
      const ax = W - L - 100 + 14;
      if (d === null || d === undefined) { /* niente */ } else if (Math.abs(d) < 0.05) corpo += path(fa, '=', ax, ry + 42, 28, GRIGIO);
      else {
        const col = d > 0 ? ACC : GIU;
        corpo += triangolo(ax, ry + 41, 20, d > 0, col) + path(fa, num(Math.abs(d)), ax + 28, ry + 42, 28, col);
      }
    });
    corpo += piede(F, g.nota, 56, 23, 0.72);
  } else if (g.tipo === 'termometro') {
    const b = bloccoTitolo(F, g.titolo, '', 260, 64, 50, 36);
    const boxH = 250, rh = 56, tot = b.h + 36 + boxH + 30 + g.liste.length * rh;
    const y = 200 + (H - 150 - 200 - tot) / 2;
    corpo += etichetta(F, g.tag, L, 150) + scriviBlocco(F, b, y);
    const bw = (MAXW - 24) / 2, by = y + b.h + 36;
    g.coalizioni.slice(0, 2).forEach(([nome, v, mn, mx], i) => {
      const bx = L + i * (bw + 24);
      corpo += `<rect x="${bx}" y="${by}" width="${bw}" height="${boxH}" rx="22" fill="#FFFFFF" fill-opacity="0.06" stroke="${ACC}" stroke-opacity="0.35" stroke-width="2"/>`;
      corpo += path(F['Figtree 800'], sicuro(F['Figtree 800'], nome), bx + 28, by + 26 + 28, 28, CHIARO, -0.3);
      corpo += path(F['Figtree 900'], num(v) + '%', bx + 28, by + 70 + 92, 110, ACC, -4);
      corpo += path(F['Figtree 500'], `forbice ${num(mn)}-${num(mx)}`, bx + 28, by + 210, 24, GRIGIO);
    });
    let ly = by + boxH + 30;
    for (const [nome, v, t] of g.liste) {
      const fl = F['Figtree 700'], fv = F['Figtree 900'];
      corpo += path(fl, sicuro(fl, nome), L, ly + 36, 32, '#FFFFFF');
      const vt = num(v) + '%';
      const ix = W - L - 26;
      corpo += path(fv, vt, ix - 22 - larg(fv, vt, 32), ly + 36, 32, '#FFFFFF');
      if (t === 'su') corpo += triangolo(ix, ly + 34, 24, true, ACC);
      else if (t === 'giu') corpo += triangolo(ix, ly + 34, 24, false, GIU);
      else corpo += path(F['Figtree 800'], '=', ix + 2, ly + 36, 32, GRIGIO);
      corpo += `<rect x="${L}" y="${ly + rh - 1}" width="${MAXW}" height="1" fill="#FFFFFF" fill-opacity="0.1"/>`;
      ly += rh;
    }
    corpo += piede(F, g.nota, 56, 23, 0.72);
  } else if (g.tipo === 'ars') {
    const b = bloccoTitolo(F, g.titolo, g.sotto, 460, 78, 56, 36);
    const tot = b.h + 70 + 130 + 34 + 34 + 50;
    const y = 200 + (H - 150 - 200 - tot) / 2;
    corpo += etichetta(F, g.tag, L, 150) + scriviBlocco(F, b, y);
    const ny = y + b.h + 70, fv = F['Figtree 900'], fl = F['Figtree 700'];
    const col: [number, string, string][] = [[g.fav, 'favorevoli', ACC], [g.con, 'contrari', GIU], [g.ast, 'astenuti', GRIGIO]];
    col.forEach(([v, l, c], i) => {
      const x = L + i * (MAXW / 3);
      corpo += path(fv, String(v), x, ny + 80, 96, c, -3) + path(fl, l, x, ny + 122, 28, CHIARO);
    });
    const tot2 = Math.max(1, g.fav + g.con + g.ast);
    let bx = L;
    const by = ny + 150;
    corpo += `<clipPath id="bar"><rect x="${L}" y="${by}" width="${MAXW}" height="34" rx="17"/></clipPath><g clip-path="url(#bar)">`;
    for (const [v, c] of [[g.fav, ACC], [g.ast, GRIGIO], [g.con, GIU]] as [number, string][]) {
      if (!v) continue;
      const w = MAXW * v / tot2;
      corpo += `<rect x="${bx.toFixed(1)}" y="${by}" width="${w.toFixed(1)}" height="34" fill="${c}"/>`;
      bx += w;
    }
    corpo += '</g>' + path(F['Figtree 600'], 'Voto finale in aula · ' + g.data, L, by + 34 + 40, 26, GRIGIO);
    corpo += piede(F, 'Fonte: Assemblea Regionale Siciliana', 56, 23, 0.72);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${corpo}</svg>`;
  const r = new Resvg(svg, { fitTo: { mode: 'original' }, background: NOTTE });
  const img = r.render();
  const data = jpeg.encode({ data: img.pixels, width: img.width, height: img.height }, 88).data as Uint8Array;
  img.free(); r.free();
  return new Uint8Array(data);
}
