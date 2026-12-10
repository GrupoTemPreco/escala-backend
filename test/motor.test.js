// Testes do motor com dados FICTÍCIOS (seed do sistema da Larissa, loja 02 demonstrativa).
// Rodar: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { montarContexto, gerar, avaliar, regrasUnidade, itensVigentes, core as C } from '../src/motor/index.js';

const require = createRequire(import.meta.url);
const seed = require('./fixtures/seed.cjs');

const SEMANA = '2026-12-14'; // segunda-feira
const unidade = seed.unidades.find((u) => u.cod === '02');

// Vendas sintéticas: 30 cupons por hora das 8h às 21h em todos os dias de outubro.
const linhas = [];
for (let d = 1; d <= 31; d++)
  for (let h = 8; h <= 21; h++) linhas.push([`2026-10-${String(d).padStart(2, '0')}`, h, 600, 30]);
const lotes = [{ unidade: '02', periodo: '2026-10', linhas }];

function dados(over = {}) {
  return {
    unidade,
    semana: SEMANA,
    colaboradores: seed.colaboradores,
    jornadas: seed.jornadas,
    funcoes: seed.funcoes,
    feriados: seed.feriadosLista,
    ocorrencias: [],
    lotes,
    regrasRede: seed.regras,
    escalasAnteriores: [null, null, null],
    ...over,
  };
}
const RAPIDO = { semente: 7, iteracoes: 4000 };

test('monta o contexto com 7 dias e só os colaboradores ativos da unidade', () => {
  const outro = { ...seed.colaboradores[0], id: 'x-outra-loja', unidade: '03' };
  const inativo = { ...seed.colaboradores[1], id: 'x-inativo', situacao: 'inativo' };
  const ctx = montarContexto(dados({ colaboradores: [...seed.colaboradores, outro, inativo] }));
  assert.equal(ctx.dias.length, 7);
  assert.equal(ctx.dias[0].data, SEMANA);
  assert.equal(ctx.pessoas.length, seed.colaboradores.filter((c) => c.unidade === '02').length);
  assert.ok(!ctx.pessoas.some((p) => p.id === 'x-outra-loja' || p.id === 'x-inativo'));
});

test('mesma semente gera a mesma escala', () => {
  const a = gerar(montarContexto(dados()), RAPIDO);
  const b = gerar(montarContexto(dados()), RAPIDO);
  assert.deepEqual(a.itens, b.itens);
  assert.equal(a.relatorio.resumo.custo, b.relatorio.resumo.custo);
});

test('cada colaborador recebe 7 dias, com trabalho (T), folga (F) ou ausência (A)', () => {
  const ctx = montarContexto(dados());
  const { itens } = gerar(ctx, RAPIDO);
  for (const p of ctx.pessoas) {
    assert.equal(itens[p.id].length, 7);
    for (const c of itens[p.id]) assert.ok(['T', 'F', 'A'].includes(c.t));
  }
});

test('férias viram ausência: a pessoa não trabalha nos dias da ocorrência', () => {
  const id = seed.colaboradores[0].id;
  const ferias = { id: 'oc1', colaborador: id, tipo: 'ferias', inicio: SEMANA, fim: C.addDays(SEMANA, 3), ativo: true };
  const ctx = montarContexto(dados({ ocorrencias: [ferias] }));
  const { itens } = gerar(ctx, RAPIDO);
  for (let k = 0; k <= 3; k++) assert.notEqual(itens[id][k].t, 'T');
});

test('transferência não conta como ausência', () => {
  const id = seed.colaboradores[0].id;
  const transf = { id: 'oc2', colaborador: id, tipo: 'transferencia', inicio: SEMANA, fim: C.addDays(SEMANA, 6), ativo: true };
  const ctx = montarContexto(dados({ ocorrencias: [transf] }));
  const p = ctx.pessoas.find((x) => x.id === id);
  assert.ok(p.aus.every((x) => !x));
});

test('folga fixa é respeitada', () => {
  const id = seed.colaboradores[2].id;
  const cols = seed.colaboradores.map((c) => (c.id === id ? { ...c, folgaFixa: [3] } : c)); // quarta
  const ctx = montarContexto(dados({ colaboradores: cols }));
  const { itens } = gerar(ctx, RAPIDO);
  const k = ctx.dias.findIndex((d) => C.dow(d.data) === 3);
  assert.equal(itens[id][k].t, 'F');
});

test('dias travados não são alterados pelo gerador', () => {
  const ctx = montarContexto(dados());
  const id = ctx.pessoas[0].id;
  const turno = gerar(ctx, RAPIDO).itens[id].find((c) => c.t === 'T');
  const travas = { [id]: { 0: { t: 'F' }, 1: turno } };
  const { itens } = gerar(montarContexto(dados()), { ...RAPIDO, semente: 99, travas });
  assert.equal(itens[id][0].t, 'F');
  assert.deepEqual(itens[id][1], turno);
});

test('avaliar reproduz o relatório da escala gerada', () => {
  const ctx = montarContexto(dados());
  const g = gerar(ctx, RAPIDO);
  const r = avaliar(montarContexto(dados()), g.itens);
  assert.equal(r.resumo.custo, g.relatorio.resumo.custo);
  assert.equal(r.resumo.bloqueios, g.relatorio.resumo.bloqueios);
});

test('regras da unidade sobrescrevem só o que foi personalizado', () => {
  const r = regrasUnidade({ maxDiasSeguidos: 6, interjornadaMin: 660, pesos: { domingo: 15, excesso: 1 } },
    { regras: { maxDiasSeguidos: 5, pesos: { domingo: 30 } } });
  assert.equal(r.maxDiasSeguidos, 5);
  assert.equal(r.interjornadaMin, 660);
  assert.deepEqual(r.pesos, { domingo: 30, excesso: 1 });
});

test('escala vigente: publicada antes do rascunho; aceita formato antigo', () => {
  assert.deepEqual(itensVigentes({ publicada: { itens: { a: 1 } }, rascunho: { itens: { a: 2 } } }), { itens: { a: 1 } });
  assert.deepEqual(itensVigentes({ publicada: null, rascunho: { itens: { a: 2 } } }), { itens: { a: 2 } });
  assert.deepEqual(itensVigentes({ itens: { a: 3 }, status: 'publicada' }), { itens: { a: 3 } });
  assert.equal(itensVigentes(null), null);
});

test('rodízio de domingos: escala anterior informa o histórico', () => {
  const ctx0 = montarContexto(dados());
  const ant = gerar(ctx0, RAPIDO).itens;
  const ctx = montarContexto(dados({ escalasAnteriores: [{ publicada: { itens: ant } }, null, null] }));
  assert.ok(ctx.pessoas.every((p) => p.hist && p.hist.conhecido === true));
  assert.ok(ctx0.pessoas.every((p) => !p.hist || p.hist.conhecido === false));
});

test('a ordem em que os colaboradores chegam do banco não muda a escala', () => {
  const embaralhados = [...seed.colaboradores].reverse();
  const a = gerar(montarContexto(dados()), RAPIDO);
  const b = gerar(montarContexto(dados({ colaboradores: embaralhados })), RAPIDO);
  assert.deepEqual(a.itens, b.itens);
});
