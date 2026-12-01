/**
 * Executa uma proposta depois que o usuário clicou em Confirmar.
 * Usa as mesmas regras de gravação das rotas normais.
 */
import { supabase } from '../../db.js';
import { gerarEscala, ErroGeracao } from '../escalaGenerator.js';
import { registrarEdicao } from '../edicoes.js';
import { horarioParaTipo } from '../../utils/horario.js';

async function q(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return data;
}

const EXECUTA = {
  async regra(p, usuario) {
    const [criada] = await q(
      supabase.from('regras').insert([{ ...p, criado_por: usuario?.id ?? null, criado_por_nome: usuario?.nome ?? null }]).select()
    );
    return { regra_id: criada.id, mensagem: `Regra "${criada.nome}" criada.` };
  },

  async parametros(p) {
    const { loja_id, ...mudancas } = p;
    let existente = loja_id == null
      ? await q(supabase.from('parametros_escala').select('id').is('loja_id', null))
      : await q(supabase.from('parametros_escala').select('id').eq('loja_id', loja_id));
    const dados = { ...mudancas, atualizado_por: 'ia', atualizado_em: new Date().toISOString() };
    if (existente?.length) {
      await q(supabase.from('parametros_escala').update(dados).eq('id', existente[0].id).select());
    } else {
      await q(supabase.from('parametros_escala').insert([{ loja_id, ...dados }]).select());
    }
    return { mensagem: 'Parâmetros atualizados.' };
  },

  async gerar_escala(p) {
    try {
      const r = await gerarEscala({ lojaId: p.loja_id, mes: Number(p.mes), ano: Number(p.ano), modo: p.modo });
      return { mensagem: 'Escala gerada como rascunho.', resumo: r.resumo, alertas: r.alertas.length };
    } catch (err) {
      if (err instanceof ErroGeracao) {
        return { falhou: true, tipo: err.tipo, detalhe: err.payload };
      }
      throw err;
    }
  },

  async alterar_celulas(p, usuario) {
    const feitas = [];
    for (const a of p.alteracoes) {
      let horarioPedido = a.horario ?? null;
      if (a.tipo === 'trabalho' && !horarioPedido) {
        const [f] = await q(supabase.from('funcionarios').select('horario_padrao').eq('id', a.funcionario_id));
        horarioPedido = f?.horario_padrao ?? null;
      }
      const horario = horarioParaTipo(a.tipo, horarioPedido);
      const [anterior] = await q(
        supabase.from('escalas').select('tipo, horario, origem').eq('funcionario_id', a.funcionario_id).eq('data', a.data)
      );
      const [nova] = await q(
        supabase
          .from('escalas')
          .upsert(
            {
              funcionario_id: a.funcionario_id,
              loja_id: p.loja_id,
              data: a.data,
              tipo: a.tipo,
              horario,
              origem: 'manual',
              confirmada: true,
              atualizado_em: new Date().toISOString(),
            },
            { onConflict: 'funcionario_id,data' }
          )
          .select()
      );
      await registrarEdicao({ funcionario_id: a.funcionario_id, loja_id: p.loja_id, data: a.data, antes: anterior, depois: nova, usuario });
      feitas.push(`${a.data} → ${a.tipo}`);
    }
    return { mensagem: `${feitas.length} dia(s) alterado(s).`, feitas };
  },
};

export async function confirmarProposta(id, usuario) {
  const [prop] = await q(supabase.from('ia_propostas').select('*').eq('id', id));
  if (!prop) return { status: 404, corpo: { error: 'Proposta não encontrada' } };
  if (prop.status !== 'pendente') return { status: 409, corpo: { error: `Proposta já está ${prop.status}` } };

  let resultado;
  let status = 'confirmada';
  try {
    resultado = await EXECUTA[prop.tipo](prop.payload, usuario);
    if (resultado?.falhou) status = 'erro';
  } catch (err) {
    resultado = { erro: err.message };
    status = 'erro';
  }
  await q(
    supabase
      .from('ia_propostas')
      .update({
        status,
        resultado,
        decidido_em: new Date().toISOString(),
        decidido_por: usuario?.id ?? null,
        decidido_por_nome: usuario?.nome ?? null,
      })
      .eq('id', id)
      .select()
  );
  return { status: 200, corpo: { proposta_id: id, tipo: prop.tipo, status, resultado, conversa_id: prop.conversa_id } };
}

export async function descartarProposta(id, usuario) {
  const [prop] = await q(supabase.from('ia_propostas').select('id, status, conversa_id').eq('id', id));
  if (!prop) return { status: 404, corpo: { error: 'Proposta não encontrada' } };
  if (prop.status !== 'pendente') return { status: 409, corpo: { error: `Proposta já está ${prop.status}` } };
  await q(
    supabase
      .from('ia_propostas')
      .update({
        status: 'descartada',
        decidido_em: new Date().toISOString(),
        decidido_por: usuario?.id ?? null,
        decidido_por_nome: usuario?.nome ?? null,
      })
      .eq('id', id)
      .select()
  );
  return { status: 200, corpo: { proposta_id: id, status: 'descartada', conversa_id: prop.conversa_id } };
}
