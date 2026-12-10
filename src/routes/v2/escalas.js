// Escalas (/api/v2/escalas): uma por unidade e semana, com rascunho, publicação em versões e restauração.
// O motor roda aqui no back (1 a 2 s por loja/semana).
import { Router } from 'express';
import { banco, q } from '../../dados/banco.js';
import { paraMotor, paraLinha } from '../../dados/mapa.js';
import { validar, rascunho as esqRascunho, simular as esqSimular, itensEscala } from '../../dados/validacao.js';
import { registrar } from '../../dados/historico.js';
import { idEscala, ehSegunda, lerEscala, lerBaseUnidade, dadosMotor } from '../../dados/repo.js';
import { montarContexto, gerar, avaliar, core as C } from '../../motor/index.js';

const r = Router();
const agora = () => new Date().toISOString();
const erro = (status, msg) => Object.assign(new Error(msg), { status });

function separarId(id) {
  const i = id.lastIndexOf('_');
  const cod = id.slice(0, i), semana = id.slice(i + 1);
  if (i < 1 || !ehSegunda(semana)) throw erro(400, 'Escala inválida: use <unidade>_<segunda-feira>, ex.: 07_2026-12-14.');
  return { cod, semana };
}

async function contextoDe(cod, semana, extras) {
  const base = await lerBaseUnidade(cod);
  if (!base) throw erro(404, `Unidade ${cod} não encontrada.`);
  return { base, ctx: montarContexto(await dadosMotor(base, semana), extras) };
}

const semExtras = ({ _linha, ...e }) => e;

// GET /api/v2/escalas?unidade=07&semana=2026-12-14  (ou de=&ate= para um período)
r.get('/', async (req, res, next) => {
  try {
    const { unidade, semana, de, ate } = req.query;
    if (!unidade) throw erro(400, 'Informe a unidade.');
    const db = await banco();
    let c = db.from('escalas_semana').select('*').eq('unidade_cod', String(unidade));
    if (semana) c = c.eq('semana', String(semana));
    if (de) c = c.gte('semana', String(de));
    if (ate) c = c.lte('semana', String(ate));
    res.json((await q(c.order('semana'))).map((l) => paraMotor('escalas', l)));
  } catch (e) { next(e); }
});

r.get('/:id', async (req, res, next) => {
  try {
    separarId(req.params.id);
    const e = await lerEscala(req.params.id);
    if (!e) return res.status(404).json({ error: 'Esta semana ainda não tem escala.' });
    res.json(semExtras(e));
  } catch (err) { next(err); }
});

// Salva o rascunho (salvamento automático da tela). Cria a escala da semana se ainda não existir.
r.put('/:id/rascunho', async (req, res, next) => {
  try {
    const { cod, semana } = separarId(req.params.id);
    const corpo = validar(esqRascunho, req.body);
    const db = await banco();
    const atual = await lerEscala(req.params.id);
    const novo = { ...corpo, origem: req.body.origem || 'edição', em: agora(), por: req.usuario?.nome ?? null };
    try { const { ctx } = await contextoDe(cod, semana); novo.resumo = avaliar(ctx, corpo.itens).resumo; } catch (e) { if (e.status === 404) throw e; }
    if (atual) {
      await q(db.from('escalas_semana').update({ rascunho: novo, atualizado_em: agora(), atualizado_por: req.usuario?.nome ?? null }).eq('id', req.params.id));
    } else {
      await q(db.from('escalas_semana').insert({ id: req.params.id, unidade_cod: cod, semana, rascunho: novo, versoes: 0, atualizado_por: req.usuario?.nome ?? null }));
    }
    await registrar(req, { entidade: 'escalas', registro: req.params.id, acao: 'escala salva (rascunho)', resumo: novo.resumo });
    res.json({ id: req.params.id, rascunho: novo });
  } catch (e) { next(e); }
});

// Descarta o rascunho (volta para a publicada).
r.delete('/:id/rascunho', async (req, res, next) => {
  try {
    separarId(req.params.id);
    const atual = await lerEscala(req.params.id);
    if (!atual?.rascunho) return res.status(404).json({ error: 'Não há rascunho nesta semana.' });
    const db = await banco();
    await q(db.from('escalas_semana').update({ rascunho: null, atualizado_em: agora(), atualizado_por: req.usuario?.nome ?? null }).eq('id', req.params.id));
    await registrar(req, { entidade: 'escalas', registro: req.params.id, acao: 'rascunho descartado' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Avalia uma escala (a enviada, ou o rascunho/publicada da semana): bloqueios, alertas e resumo.
r.post('/:id/validar', async (req, res, next) => {
  try {
    const { cod, semana } = separarId(req.params.id);
    let itens = req.body?.itens ? validar(itensEscala, req.body.itens) : null;
    if (!itens) {
      const e = await lerEscala(req.params.id);
      itens = e?.rascunho?.itens || e?.publicada?.itens;
      if (!itens) throw erro(404, 'Esta semana ainda não tem escala.');
    }
    const { ctx } = await contextoDe(cod, semana);
    const rel = avaliar(ctx, itens);
    res.json({ alertas: rel.alertas, resumo: rel.resumo, faltando: ctx.pessoas.filter((p) => !itens[p.id]).map((p) => ({ id: p.id, nome: p.nome })) });
  } catch (e) { next(e); }
});

// Publica o rascunho como nova versão.
r.post('/:id/publicar', async (req, res, next) => {
  try {
    const { cod, semana } = separarId(req.params.id);
    const e = await lerEscala(req.params.id);
    if (!e?.rascunho?.itens) throw erro(422, 'Não há rascunho para publicar nesta semana.');
    const itens = validar(itensEscala, e.rascunho.itens);
    const { ctx } = await contextoDe(cod, semana);
    // Incidente de 02/12 (loja 07): escala publicada sem colaboradores ativos. Aqui isso não passa.
    const faltando = ctx.pessoas.filter((p) => !itens[p.id]);
    if (faltando.length) {
      return res.status(422).json({ error: `Há colaboradores ativos fora da escala: ${faltando.map((p) => p.nome).join(', ')}. Inclua todos antes de publicar.`, faltando: faltando.map((p) => p.id) });
    }
    const rel = avaliar(ctx, itens);
    const justificativa = String(req.body?.justificativa || '').trim();
    if (rel.resumo.bloqueios > 0 && !justificativa) {
      return res.status(422).json({ error: `A escala tem ${rel.resumo.bloqueios} bloqueio(s). Para publicar assim, informe a justificativa.`, precisaJustificativa: true, resumo: rel.resumo });
    }
    const versao = (e.versoes || 0) + 1;
    const status = rel.resumo.bloqueios > 0 ? 'publicada com pendências' : 'publicada';
    const pub = {
      versao, itens, status, em: agora(), por: req.usuario?.nome ?? null, justificativa, resumo: rel.resumo,
      origem: e.rascunho.origem || 'edição', cores: e.rascunho.cores || {}, folgas: e.rascunho.folgas ?? null, travas: e.rascunho.travas || [],
    };
    const db = await banco();
    // só publica se ninguém publicou outra versão no meio tempo
    const ok = await q(db.from('escalas_semana').update({ publicada: pub, rascunho: null, versoes: versao, atualizado_em: agora(), atualizado_por: req.usuario?.nome ?? null })
      .eq('id', req.params.id).eq('versoes', e.versoes || 0).select('id'));
    if (!ok?.length) throw erro(409, 'Outra pessoa publicou esta semana agora há pouco. Recarregue e confira antes de publicar.');
    await q(db.from('escalas_semana_versoes').insert(paraLinha('versoes', { ...pub, escalaId: req.params.id })));
    await registrar(req, { entidade: 'escalas', registro: req.params.id, acao: `escala publicada — versão ${versao}${status !== 'publicada' ? ' (com pendências)' : ''}`, justificativa, resumo: rel.resumo });
    res.json({ id: req.params.id, publicada: pub, alertas: rel.alertas });
  } catch (err) { next(err); }
});

r.get('/:id/versoes', async (req, res, next) => {
  try {
    separarId(req.params.id);
    const db = await banco();
    const vs = await q(db.from('escalas_semana_versoes').select('*').eq('escala_id', req.params.id).order('versao', { ascending: false }));
    res.json(vs.map((v) => paraMotor('versoes', v)));
  } catch (e) { next(e); }
});

// Restaurar uma versão: ela volta como rascunho (para revisar e publicar de novo).
r.post('/:id/versoes/:n/restaurar', async (req, res, next) => {
  try {
    separarId(req.params.id);
    const n = Number(req.params.n);
    const db = await banco();
    const v = await q(db.from('escalas_semana_versoes').select('*').eq('escala_id', req.params.id).eq('versao', n).maybeSingle());
    if (!v) return res.status(404).json({ error: `Versão ${n} não encontrada.` });
    const rasc = { itens: v.itens, cores: v.cores || {}, travas: v.travas || [], folgas: v.folgas ?? null, origem: `restaurada da versão ${n}`, em: agora(), por: req.usuario?.nome ?? null, resumo: v.resumo };
    await q(db.from('escalas_semana').update({ rascunho: rasc, atualizado_em: agora(), atualizado_por: req.usuario?.nome ?? null }).eq('id', req.params.id));
    await registrar(req, { entidade: 'escalas', registro: req.params.id, acao: `versão ${n} restaurada como rascunho`, justificativa: req.body?.justificativa });
    res.json({ id: req.params.id, rascunho: rasc });
  } catch (e) { next(e); }
});

// Simular: gera as semanas marcadas e grava como rascunho. As semanas seguintes usam o resultado das anteriores.
r.post('/simular', async (req, res, next) => {
  try {
    const o = validar(esqSimular, req.body);
    const semanas = [...new Set(o.semanas)].sort();
    const ruim = semanas.find((s) => !ehSegunda(s));
    if (ruim) throw erro(400, `${ruim} não é segunda-feira.`);
    const base = await lerBaseUnidade(o.unidade);
    if (!base) throw erro(404, `Unidade ${o.unidade} não encontrada.`);
    const db = await banco();
    const anteriores = {}, resultado = [];
    const semente0 = o.semente ?? Math.floor(Math.random() * 1e9);
    for (let i = 0; i < semanas.length; i++) {
      const s = semanas[i], id = idEscala(o.unidade, s);
      const ctx = montarContexto(await dadosMotor(base, s), { anteriores });
      const atual = await lerEscala(id);
      const w = atual?.rascunho || atual?.publicada || null;
      const travadas = new Set((atual?.rascunho?.travas) || []);
      const travas = {};
      if (w?.itens) {
        const est0 = C.estadoDeEscala(ctx, w.itens);
        ctx.pessoas.forEach((p, pi) => {
          const fixa = o.pessoas && !o.pessoas.includes(p.id) && w.itens[p.id];
          for (let k = 0; k < 7; k++) if (fixa || (o.manter && travadas.has(p.id + '|' + k) && w.itens[p.id])) (travas[p.id] = travas[p.id] || {})[k] = est0[pi][k];
        });
      }
      const semente = semente0 + i;
      const g = gerar(ctx, { semente, travas });
      const rasc = {
        itens: g.itens, travas: o.manter ? [...travadas] : [], cores: atual?.rascunho?.cores || {}, folgas: null,
        origem: 'simulação', semente, em: agora(), por: req.usuario?.nome ?? null, resumo: g.relatorio.resumo,
      };
      if (atual) await q(db.from('escalas_semana').update({ rascunho: rasc, atualizado_em: agora(), atualizado_por: req.usuario?.nome ?? null }).eq('id', id));
      else await q(db.from('escalas_semana').insert({ id, unidade_cod: o.unidade, semana: s, rascunho: rasc, versoes: 0, atualizado_por: req.usuario?.nome ?? null }));
      await registrar(req, { entidade: 'escalas', registro: id, acao: 'escala simulada (rascunho)', resumo: g.relatorio.resumo });
      anteriores[s] = g.itens;
      resultado.push({ id, semana: s, rascunho: rasc, alertas: g.relatorio.alertas });
    }
    res.json({ semente: semente0, semanas: resultado });
  } catch (e) { next(e); }
});

export default r;
