// Escalas (/api/v2/escalas): uma escala oficial (publicada) por unidade e semana, com versões.
// Cada pessoa tem o próprio rascunho; só admin ou responsável pelo RH publica.
// O motor roda aqui no back (1 a 2 s por loja/semana).
import { Router } from 'express';
import { banco, q } from '../../dados/banco.js';
import { paraMotor, paraLinha } from '../../dados/mapa.js';
import { validar, rascunho as esqRascunho, simular as esqSimular, itensEscala } from '../../dados/validacao.js';
import { registrar } from '../../dados/historico.js';
import { idEscala, ehSegunda, lerEscala, lerBaseUnidade, dadosMotor } from '../../dados/repo.js';
import { exigirGestor } from '../../middleware/auth.js';
import { montarContexto, gerar, avaliar, core as C } from '../../motor/index.js';

const r = Router();
const agora = () => new Date().toISOString();
const erro = (status, msg, extra) => Object.assign(new Error(msg), { status, extra });
const dono = (req) => (req.usuario?.id ? String(req.usuario.id) : 'anonimo');
const nome = (req) => req.usuario?.nome ?? null;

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

// ---------- rascunhos ----------
const rascParaMotor = (l) => l && ({
  dono: l.dono, donoNome: l.dono_nome, itens: l.itens, travas: l.travas || [], cores: l.cores || {}, folgas: l.folgas ?? null,
  cfg: l.cfg ?? null, origem: l.origem, semente: l.semente, resumo: l.resumo, baseVersao: l.base_versao, em: l.atualizado_em,
});

async function lerRascunho(escalaId, d) {
  const db = await banco();
  return rascParaMotor(await q(db.from('rascunhos').select('*').eq('escala_id', escalaId).eq('dono', d).maybeSingle()));
}

async function garantirEscala(id, cod, semana, req) {
  const atual = await lerEscala(id);
  if (atual) return atual;
  const db = await banco();
  await q(db.from('escalas_semana').upsert({ id, unidade_cod: cod, semana, versoes: 0, atualizado_por: nome(req) }, { onConflict: 'id' }));
  return lerEscala(id);
}

// Grava (cria ou substitui) o rascunho de uma pessoa. A versão-base fica a do início do rascunho.
async function gravarRascunho(req, escala, dados) {
  const db = await banco();
  const antes = await lerRascunho(escala.id, dono(req));
  const linha = {
    escala_id: escala.id, dono: dono(req), dono_nome: nome(req), itens: dados.itens, travas: dados.travas || [], cores: dados.cores || {},
    folgas: dados.folgas ?? null, cfg: dados.cfg ?? null, origem: dados.origem || 'edição', semente: dados.semente ?? null, resumo: dados.resumo ?? null,
    base_versao: dados.baseVersao ?? antes?.baseVersao ?? (escala.versoes || 0), atualizado_em: agora(),
  };
  await q(db.from('rascunhos').upsert(linha, { onConflict: 'escala_id,dono' }));
  return rascParaMotor(linha);
}

async function outrosRascunhos(escalaId, d) {
  const db = await banco();
  const ls = await q(db.from('rascunhos').select('dono, dono_nome, origem, resumo, base_versao, atualizado_em').eq('escala_id', escalaId));
  return ls.filter((l) => l.dono !== d).map((l) => ({ dono: l.dono, donoNome: l.dono_nome, origem: l.origem, resumo: l.resumo, baseVersao: l.base_versao, em: l.atualizado_em }));
}

const visao = async (e, req) => {
  const { _linha, rascunho, ...resto } = e; // eslint-disable-line no-unused-vars
  return { ...resto, meuRascunho: await lerRascunho(e.id, dono(req)), outrosRascunhos: await outrosRascunhos(e.id, dono(req)) };
};

// GET /api/v2/escalas?unidade=07&de=2026-12-01&ate=2026-12-31 (ou semana=)
r.get('/', async (req, res, next) => {
  try {
    const { unidade, semana, ate } = req.query;
    // sem unidade: todas as unidades, a partir de 26 semanas atrás (ou de "de")
    const de = req.query.de || (!unidade && !semana ? C.iso(new Date(Date.now() - 182 * 864e5)) : null);
    const db = await banco();
    let c = db.from('escalas_semana').select('*');
    if (unidade) c = c.eq('unidade_cod', String(unidade));
    if (semana) c = c.eq('semana', String(semana));
    if (de) c = c.gte('semana', String(de));
    if (ate) c = c.lte('semana', String(ate));
    const linhas = await q(c.order('semana'));
    const ids = linhas.map((l) => l.id);
    const rascs = ids.length ? await q(db.from('rascunhos').select('escala_id, dono, dono_nome, itens, travas, cores, folgas, cfg, origem, semente, resumo, base_versao, atualizado_em').in('escala_id', ids)) : [];
    res.json(linhas.map((l) => {
      const { rascunho, ...e } = paraMotor('escalas', l); // eslint-disable-line no-unused-vars
      const meus = rascs.find((x) => x.escala_id === l.id && x.dono === dono(req));
      return { ...e, meuRascunho: rascParaMotor(meus) || null,
        outrosRascunhos: rascs.filter((x) => x.escala_id === l.id && x.dono !== dono(req)).map((x) => ({ dono: x.dono, donoNome: x.dono_nome, em: x.atualizado_em, resumo: x.resumo })) };
    }));
  } catch (e) { next(e); }
});

r.get('/:id', async (req, res, next) => {
  try {
    separarId(req.params.id);
    const e = await lerEscala(req.params.id);
    if (!e) return res.status(404).json({ error: 'Esta semana ainda não tem escala.' });
    res.json(await visao(e, req));
  } catch (err) { next(err); }
});

// Salva o MEU rascunho (salvamento automático da tela).
r.put('/:id/rascunho', async (req, res, next) => {
  try {
    const { cod, semana } = separarId(req.params.id);
    const corpo = validar(esqRascunho, req.body);
    const escala = await garantirEscala(req.params.id, cod, semana, req);
    const { ctx } = await contextoDe(cod, semana);
    const rasc = await gravarRascunho(req, escala, { ...corpo, origem: req.body.origem || 'edição', resumo: avaliar(ctx, corpo.itens).resumo });
    await registrar(req, { entidade: 'escalas', registro: req.params.id, acao: 'escala salva (rascunho)', resumo: rasc.resumo });
    res.json({ id: req.params.id, meuRascunho: rasc });
  } catch (e) { next(e); }
});

// Descarta o MEU rascunho.
r.delete('/:id/rascunho', async (req, res, next) => {
  try {
    separarId(req.params.id);
    if (!(await lerRascunho(req.params.id, dono(req)))) return res.status(404).json({ error: 'Você não tem rascunho nesta semana.' });
    const db = await banco();
    await q(db.from('rascunhos').delete().eq('escala_id', req.params.id).eq('dono', dono(req)));
    await registrar(req, { entidade: 'escalas', registro: req.params.id, acao: 'rascunho descartado' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Copia o rascunho de outra pessoa (ou a publicada) para o MEU rascunho.
r.post('/:id/rascunho/copiar', async (req, res, next) => {
  try {
    const { cod, semana } = separarId(req.params.id);
    const escala = await lerEscala(req.params.id);
    if (!escala) throw erro(404, 'Esta semana ainda não tem escala.');
    const de = req.body?.de;
    const origem = de === 'publicada' ? escala.publicada : await lerRascunho(req.params.id, String(de || ''));
    if (!origem?.itens) throw erro(404, 'Não encontrei a escala de origem.');
    const { ctx } = await contextoDe(cod, semana);
    const rasc = await gravarRascunho(req, escala, {
      itens: origem.itens, travas: origem.travas, cores: origem.cores, folgas: origem.folgas, cfg: origem.cfg,
      origem: de === 'publicada' ? `cópia da versão ${escala.publicada.versao}` : `cópia do rascunho de ${origem.donoNome || 'outra pessoa'}`,
      resumo: avaliar(ctx, origem.itens).resumo, baseVersao: de === 'publicada' ? escala.versoes : origem.baseVersao,
    });
    await registrar(req, { entidade: 'escalas', registro: req.params.id, acao: 'rascunho copiado', resumo: rasc.origem });
    res.json({ id: req.params.id, meuRascunho: rasc });
  } catch (e) { next(e); }
});

// Avalia uma escala: a enviada, o meu rascunho ou a publicada.
r.post('/:id/validar', async (req, res, next) => {
  try {
    const { cod, semana } = separarId(req.params.id);
    let itens = req.body?.itens ? validar(itensEscala, req.body.itens) : null;
    if (!itens) {
      const meu = await lerRascunho(req.params.id, dono(req));
      const e = await lerEscala(req.params.id);
      itens = meu?.itens || e?.publicada?.itens;
      if (!itens) throw erro(404, 'Esta semana ainda não tem escala.');
    }
    const { ctx } = await contextoDe(cod, semana);
    const rel = avaliar(ctx, itens);
    res.json({ alertas: rel.alertas, resumo: rel.resumo, faltando: ctx.pessoas.filter((p) => !itens[p.id]).map((p) => ({ id: p.id, nome: p.nome })) });
  } catch (e) { next(e); }
});

// Publica um rascunho (o meu, ou o de outra pessoa com { de: dono }) como nova versão oficial.
r.post('/:id/publicar', exigirGestor, async (req, res, next) => {
  try {
    const { cod, semana } = separarId(req.params.id);
    const e = await lerEscala(req.params.id);
    const donoRasc = req.body?.de ? String(req.body.de) : dono(req);
    const rasc = e ? await lerRascunho(req.params.id, donoRasc) : null;
    if (!rasc?.itens) throw erro(422, 'Não há rascunho para publicar nesta semana.');
    const itens = validar(itensEscala, rasc.itens);
    // a oficial mudou depois que este rascunho começou? só publica se a pessoa confirmar
    if ((rasc.baseVersao || 0) !== (e.versoes || 0) && !req.body?.confirmarSobrescrever) {
      return res.status(409).json({
        error: `A escala oficial mudou desde que este rascunho começou (rascunho feito sobre a versão ${rasc.baseVersao || 'nenhuma'}; a oficial agora é a versão ${e.versoes}). Confira antes de publicar.`,
        precisaConfirmar: true, versaoOficial: e.versoes, baseVersao: rasc.baseVersao,
      });
    }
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
      versao, itens, status, em: agora(), por: nome(req), justificativa, resumo: rel.resumo,
      origem: rasc.origem || 'edição', autorRascunho: rasc.donoNome || null, cores: rasc.cores || {}, folgas: rasc.folgas ?? null, travas: rasc.travas || [],
    };
    const db = await banco();
    // só publica se ninguém publicou outra versão no meio tempo
    const ok = await q(db.from('escalas_semana').update({ publicada: pub, versoes: versao, atualizado_em: agora(), atualizado_por: nome(req) })
      .eq('id', req.params.id).eq('versoes', e.versoes || 0).select('id'));
    if (!ok?.length) throw erro(409, 'Outra pessoa publicou esta semana agora há pouco. Recarregue e confira antes de publicar.');
    await q(db.from('escalas_semana_versoes').insert(paraLinha('versoes', { ...pub, escalaId: req.params.id })));
    await q(db.from('rascunhos').delete().eq('escala_id', req.params.id).eq('dono', donoRasc));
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

// Restaurar uma versão: ela vira o MEU rascunho (para revisar e publicar de novo).
r.post('/:id/versoes/:n/restaurar', async (req, res, next) => {
  try {
    separarId(req.params.id);
    const n = Number(req.params.n);
    const db = await banco();
    const v = await q(db.from('escalas_semana_versoes').select('*').eq('escala_id', req.params.id).eq('versao', n).maybeSingle());
    if (!v) return res.status(404).json({ error: `Versão ${n} não encontrada.` });
    const escala = await lerEscala(req.params.id);
    const rasc = await gravarRascunho(req, escala, { itens: v.itens, cores: v.cores || {}, travas: v.travas || [], folgas: v.folgas ?? null,
      origem: `restaurada da versão ${n}`, resumo: v.resumo, baseVersao: escala.versoes });
    await registrar(req, { entidade: 'escalas', registro: req.params.id, acao: `versão ${n} restaurada como rascunho`, justificativa: req.body?.justificativa });
    res.json({ id: req.params.id, meuRascunho: rasc });
  } catch (e) { next(e); }
});

// Simular: gera as semanas marcadas no MEU rascunho. As semanas seguintes usam o resultado das anteriores.
r.post('/simular', async (req, res, next) => {
  try {
    res.json(await simularSemanas(req, validar(esqSimular, req.body)));
  } catch (e) { next(e); }
});

// Também usado pelo assistente de IA (proposta "simular" confirmada): grava no rascunho de req.usuario.
export async function simularSemanas(req, o) {
  {
    const semanas = [...new Set(o.semanas)].sort();
    const ruim = semanas.find((s) => !ehSegunda(s));
    if (ruim) throw erro(400, `${ruim} não é segunda-feira.`);
    const base = await lerBaseUnidade(o.unidade);
    if (!base) throw erro(404, `Unidade ${o.unidade} não encontrada.`);
    const anteriores = {}, resultado = [];
    const semente0 = o.semente ?? Math.floor(Math.random() * 1e9);
    for (let i = 0; i < semanas.length; i++) {
      const s = semanas[i], id = idEscala(o.unidade, s);
      const ctx = montarContexto(await dadosMotor(base, s), { anteriores });
      const escala = await garantirEscala(id, o.unidade, s, req);
      const meu = await lerRascunho(id, dono(req));
      const w = meu || escala.publicada || null;
      const travadas = new Set(meu?.travas || []);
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
      const rasc = await gravarRascunho(req, escala, {
        itens: g.itens, travas: o.manter ? [...travadas] : [], cores: meu?.cores || {}, folgas: null,
        origem: 'simulação', semente, resumo: g.relatorio.resumo,
      });
      await registrar(req, { entidade: 'escalas', registro: id, acao: 'escala simulada (rascunho)', resumo: g.relatorio.resumo });
      anteriores[s] = g.itens;
      resultado.push({ id, semana: s, meuRascunho: rasc, alertas: g.relatorio.alertas });
    }
    return { semente: semente0, semanas: resultado };
  }
}

export default r;
