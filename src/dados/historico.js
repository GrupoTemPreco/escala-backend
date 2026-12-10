// Histórico de alterações: toda gravação das rotas novas passa por aqui.
// Mesmo formato do sistema da Larissa (antes/depois como texto, cortado em 12 mil caracteres).
import { banco } from './banco.js';

const corta = (o) => {
  if (o == null) return null;
  if (typeof o === 'string') return o.length > 12000 ? o.slice(0, 12000) + '…' : o;
  const c = { ...o };
  delete c.atualizadoEm; delete c.atualizadoPor; delete c.atualizado_em; delete c.atualizado_por;
  const s = JSON.stringify(c);
  return s.length > 12000 ? s.slice(0, 12000) + '…' : s;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function registrar(req, { entidade, registro, acao, antes = null, depois = null, justificativa = '', resumo = null }) {
  const db = await banco();
  const { error } = await db.from('historico').insert({
    entidade,
    registro: registro == null ? null : String(registro),
    acao,
    antes: corta(antes),
    depois: corta(depois),
    justificativa: justificativa || null,
    resumo: resumo == null ? null : typeof resumo === 'string' ? resumo : JSON.stringify(resumo),
    usuario_id: UUID.test(String(req.usuario?.id ?? '')) ? req.usuario.id : null,
    usuario_nome: req.usuario?.nome ?? null,
  });
  // O histórico não derruba a gravação principal, que já aconteceu; só registra a falha.
  if (error) console.error('Falha ao gravar histórico:', error.message);
}
