/**
 * Executa uma proposta do assistente novo depois do clique em Confirmar.
 * Regras de folga: gravam na unidade (com histórico). Simulação: grava no rascunho de quem confirmou.
 */
import { banco, q } from '../../../dados/banco.js';
import { paraMotor } from '../../../dados/mapa.js';
import { registrar } from '../../../dados/historico.js';
import { lerUnidade } from '../../../dados/repo.js';
import { simularSemanas } from '../../../routes/v2/escalas.js';
import { descreverRegra } from './ferramentas.js';

const EXECUTA = {
  async regras_folga(p, req) {
    const u = await lerUnidade(p.unidade);
    if (!u) throw new Error(`Loja ${p.unidade} não encontrada.`);
    const antes = u.regrasFolga || [];
    const regrasFolga = p.modo === 'substituir' ? p.regras : [...antes, ...p.regras];
    const db = await banco();
    const linha = await q(db.from('unidades').update({ regras_folga: regrasFolga }).eq('cod', u.cod).select().single());
    const cols = await q(db.from('colaboradores').select('id, nome').eq('unidade_cod', u.cod));
    const nomes = Object.fromEntries(cols.map((c) => [c.id, c.nome]));
    await registrar(req, {
      entidade: 'unidades', registro: u.cod, acao: 'regras de folga alteradas (assistente)', antes: u, depois: paraMotor('unidades', linha),
      justificativa: 'Proposta do assistente de IA confirmada pelo usuário.',
      resumo: { antes: antes.map((r) => descreverRegra(r, nomes)).join(' | ') || 'nenhuma', depois: regrasFolga.map((r) => descreverRegra(r, nomes)).join(' | ') },
    });
    return { mensagem: `${p.regras.length} regra(s) de folga gravada(s) na loja ${u.cod}. A loja tem agora ${regrasFolga.length}.` };
  },

  async simular(p, req) {
    const r = await simularSemanas(req, { unidade: p.unidade, semanas: p.semanas, manter: p.manter !== false });
    return {
      mensagem: `Escala gerada no seu rascunho: loja ${p.unidade}, ${r.semanas.length} semana(s). Revise no Simulador; publicar é com o responsável pelo RH.`,
      semanas: r.semanas.map((s) => ({
        semana: s.semana, horas: s.meuRascunho?.resumo?.horasPlanejadas, bloqueios: s.alertas.filter((a) => a.nivel === 'bloqueio').length,
        alertas: s.alertas.filter((a) => a.nivel === 'alerta').length, falta_minimos_h: s.meuRascunho?.resumo?.faltaIndH,
        principais: s.alertas.filter((a) => a.nivel === 'bloqueio').slice(0, 3).map((a) => a.msg),
      })),
    };
  },
};

const decidir = async (id, campos) => {
  const db = await banco();
  await q(db.from('ia_propostas').update({ ...campos, decidido_em: new Date().toISOString() }).eq('id', id).select());
};

export async function confirmarPropostaV2(id, req) {
  const db = await banco();
  const prop = await q(db.from('ia_propostas').select('*').eq('id', id).maybeSingle());
  if (!prop) return { status: 404, corpo: { error: 'Proposta não encontrada' } };
  if (prop.status !== 'pendente') return { status: 409, corpo: { error: `Proposta já está ${prop.status}` } };
  if (!EXECUTA[prop.tipo]) return { status: 422, corpo: { error: 'Esta proposta é do assistente antigo.' } };
  let resultado, status = 'confirmada';
  try {
    resultado = await EXECUTA[prop.tipo](prop.payload, req);
  } catch (err) {
    resultado = { erro: err.message };
    status = 'erro';
  }
  const uid = req.usuario?.id;
  await decidir(id, { status, resultado, decidido_por: /^[0-9a-f-]{36}$/i.test(uid || '') ? uid : null, decidido_por_nome: req.usuario?.nome ?? null });
  return { status: 200, corpo: { proposta_id: prop.id, tipo: prop.tipo, status, resultado, conversa_id: prop.conversa_id } };
}

export async function descartarPropostaV2(id, req) {
  const db = await banco();
  const prop = await q(db.from('ia_propostas').select('id, status, conversa_id').eq('id', id).maybeSingle());
  if (!prop) return { status: 404, corpo: { error: 'Proposta não encontrada' } };
  if (prop.status !== 'pendente') return { status: 409, corpo: { error: `Proposta já está ${prop.status}` } };
  const uid = req.usuario?.id;
  await decidir(id, { status: 'descartada', decidido_por: /^[0-9a-f-]{36}$/i.test(uid || '') ? uid : null, decidido_por_nome: req.usuario?.nome ?? null });
  return { status: 200, corpo: { proposta_id: prop.id, status: 'descartada', conversa_id: prop.conversa_id } };
}
