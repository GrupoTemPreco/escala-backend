import { supabase } from '../db.js';

/**
 * Registra uma edição manual em escala.edicoes (base para a IA aprender com os ajustes do RH).
 * Nunca derruba a requisição: se falhar, só loga.
 */
export async function registrarEdicao({ funcionario_id, loja_id, data, antes, depois, usuario }) {
  const resumo = (c) => (c ? { tipo: c.tipo, horario: c.horario ?? null, origem: c.origem ?? null } : null);
  const a = resumo(antes);
  const d = resumo(depois);
  if (a && d && a.tipo === d.tipo && a.horario === d.horario) return; // nada mudou
  const { error } = await supabase.from('edicoes').insert([{
    funcionario_id,
    loja_id,
    data: String(data).slice(0, 10),
    antes: a,
    depois: d ? { tipo: d.tipo, horario: d.horario } : null,
    user_id: usuario?.id ?? null,
    user_nome: usuario?.nome ?? null,
  }]);
  if (error) console.error('Falha ao registrar edição:', error.message);
}
