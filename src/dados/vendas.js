// Vendas para a demanda, no formato do sistema da Larissa: relatórios de venda POR HORA
// (base de outubro/2026 e relatórios importados). Um relatório importado para a mesma
// unidade e mês substitui o anterior. Relatórios antigos podem ser excluídos na tela.
import { banco, q } from './banco.js';
import { mesclarLotes } from '../motor/index.js';

const conv = (l) => ({ unidade: l.unidade_cod, periodo: l.periodo, arquivo: l.arquivo, origem: l.origem, linhas: l.linhas,
  importadoEm: l.origem === 'base' ? null : l.importado_em, importadoPor: l.importado_por });

// unidades: lista de unidades (formato do motor) — ou null para todas
export async function lotesDemanda(unidades) {
  const db = await banco();
  let c = db.from('vendas_lotes').select('*');
  if (unidades) c = c.in('unidade_cod', unidades.map((u) => u.cod));
  const ls = (await q(c)).map(conv);
  return mesclarLotes(ls.filter((l) => l.origem === 'base'), ls.filter((l) => l.origem !== 'base'));
}
