// Prova de equivalência: o sistema da Larissa (index.html publicado, com os dados exportados do banco dela)
// contra o nosso motor (src/motor/index.js), mesma loja, semana e semente.
// Uso: node scripts/prova-equivalencia.mjs <pasta do banco exportado> <pasta publicado/ do zip do sistema>
// Os dados ficam fora do repositório (têm dados pessoais).
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');
const M = await import('../src/motor/index.js');

const [argB, argP] = process.argv.slice(2);
if (!argB || !argP) { console.log('Uso: node scripts/prova-equivalencia.mjs <pasta do banco> <pasta publicado>'); process.exit(1); }
const B = argB.replace(/\/?$/, '/'), P = argP.replace(/\/?$/, '/');
const html = fs.readFileSync(P + 'index.html', 'utf8');
const base = JSON.parse(fs.readFileSync(P + 'vendas-base.json', 'utf8'));
const col = (f) => JSON.parse(fs.readFileSync(B + f + '.json', 'utf8')).documentos;

const store = new Map(), listeners = [];
const put = (p, d) => { store.set(p, JSON.parse(JSON.stringify(d))); };
for (const c of ['unidades', 'colaboradores', 'jornadas', 'funcoes', 'cargos', 'feriados', 'ocorrencias', 'historico'])
  for (const x of col(c)) put(c + '/' + x.id, x.data);
for (const x of col('escalas')) { put('escalas/' + x.id, x.data); for (const v of x.versoes || []) put('escalas/' + x.id + '/versoes/' + v.id, v.data); }
put('config/regras', JSON.parse(fs.readFileSync(B + 'config_regras.json', 'utf8')).data);

let n = 0;
const snapDoc = (p) => ({ id: p.split('/').pop(), exists: store.has(p), data: () => store.get(p), metadata: { fromCache: false, hasPendingWrites: false } });
const colDocs = (c) => [...store.keys()].filter((k) => k.startsWith(c + '/') && k.split('/').length === c.split('/').length + 1).map(snapDoc);
const mkQuery = (c, ord) => ({ orderBy: (f, d) => mkQuery(c, [f, d]), limit: () => mkQuery(c, ord), get: async () => ({ docs: colDocs(c) }),
  onSnapshot: (nx) => { const f = () => { const docs = colDocs(c); nx({ docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false } }); }; listeners.push(f); setTimeout(f, 5); return () => {}; } });
const db = { collection: (c) => ({ ...mkQuery(c), doc: (id) => db.doc(c + '/' + (id || 'x' + ++n)), add: async (d) => put(c + '/a' + ++n, d) }),
  doc: (p) => ({ set: async (d) => put(p, d), update: async (d) => put(p, { ...store.get(p), ...d }), delete: async () => store.delete(p), get: async () => snapDoc(p),
    onSnapshot: (nx) => { const f = () => nx(snapDoc(p)); listeners.push(f); setTimeout(f, 5); return () => {}; } }) };

const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/#painel', beforeParse(w) {
  w.claude = { use: async (name) => name === 'db' ? db : name === 'user' ? { id: async () => 'u1', can: async () => true, profiles: async (ids) => Object.fromEntries(ids.map((i) => [i, { name: 'Teste' }])) } : null };
  w.fetch = async () => ({ json: async () => base });
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  w.scrollTo = () => {}; w.onerror = (m) => console.log('WINDOW ERROR', m);
} });
const w = dom.window, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 100 && !(typeof w.contexto === 'function' && w.contexto('07', '2026-12-14')); i++) await sleep(100);
if (typeof w.contexto !== 'function') { console.log('contexto() da tela não ficou acessível'); process.exit(1); }

// Nosso lado: os mesmos dados, como virão do banco
const arr = (c) => col(c).map((x) => ({ id: x.id, ...x.data }));
const unidades = Object.fromEntries(arr('unidades').map((u) => [u.id, u]));
const jornadas = Object.fromEntries(arr('jornadas').map((j) => [j.id, j]));
const escalas = Object.fromEntries(col('escalas').map((x) => [x.id, x.data]));
const lotes = M.mesclarLotes(base.lotes, []);
const regrasRede = JSON.parse(fs.readFileSync(B + 'config_regras.json', 'utf8')).data;
const dadosDe = (cod, semana) => ({ unidade: unidades[cod], semana, colaboradores: arr('colaboradores'), jornadas, funcoes: arr('funcoes'), feriados: arr('feriados'),
  ocorrencias: arr('ocorrencias'), lotes, regrasRede, escalasAnteriores: [1, 2, 3].map((k) => escalas[cod + '_' + M.core.addDays(semana, -7 * k)] || null) });

const C = w.Core;
let falhas = 0;
for (const [cod, semana] of [['07', '2026-12-14'], ['02', '2026-12-21'], ['09', '2026-12-07'], ['12', '2026-12-28']]) {
  const ctxL = w.contexto(cod, semana), ctxN = M.montarContexto(dadosDe(cod, semana));
  const est = (v) => Array.isArray(v) ? v.map(est) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, est(v[k])])) : v;
  const sCtx = (c) => JSON.stringify(est({ dias: c.dias, pessoas: c.pessoas, regras: c.regras, qualif: c.qualif }));
  const ctxIgual = sCtx(ctxL) === sCtx(ctxN);
  const gL = C.criarGerador(ctxL, { semente: 42 }); let r; do r = gL.passo(2500); while (!r.feito);
  const estL = gL.melhorEstado(), itL = C.itensDeEstado(ctxL, estL), relL = C.relatorio(ctxL, estL);
  const t0 = Date.now(); const N = M.gerar(ctxN, { semente: 42 }); const ms = Date.now() - t0;
  const igual = JSON.stringify(itL) === JSON.stringify(N.itens) && relL.resumo.custo === N.relatorio.resumo.custo;
  if (!ctxIgual || !igual) falhas++;
  console.log(`loja ${cod} semana ${semana}: ${ctxN.pessoas.length} pessoas | contexto ${ctxIgual ? 'igual' : 'DIFERENTE'} | escala ${igual ? 'igual' : 'DIFERENTE'} | custo ${relL.resumo.custo.toFixed(2)} x ${N.relatorio.resumo.custo.toFixed(2)} | bloqueios ${N.relatorio.resumo.bloqueios} | ${ms} ms`);
}
console.log(falhas ? `FALHOU em ${falhas} caso(s)` : 'EQUIVALENTE em todos os casos');
process.exit(falhas ? 1 : 0);
