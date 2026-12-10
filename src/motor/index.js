// Motor de escalas (vindo do sistema da Larissa, 03/12/2026).
// core.cjs é o núcleo dela, copiado sem nenhuma alteração. Este arquivo só monta
// a entrada do núcleo a partir dos dados do banco, do mesmo jeito que a tela dela
// montava (ui-base.js: regras(), regrasUnidade(), lotes(), perfil(), contexto()).
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('./core.cjs');

export const core = C;

// Regras padrão da rede, usadas só se não houver config cadastrada (mesmo valor da tela dela).
export const REGRAS_PADRAO = {
  maxDiariaMin: 480,
  interjornadaMin: 660,
  repousosSemana: 2,
  maxDiasSeguidos: 6,
  domingoJanelaSemanas: 3,
  intervaloMinAposEntrada: 180,
  intervaloMaxAposEntrada: 300,
  pesos: { desejavel: 10, excesso: 1, variacao: 4, domingo: 15 },
};

// Regras da rede com as exceções da unidade (só os itens personalizados substituem os da rede).
export function regrasUnidade(regrasRede, unidade) {
  const g = regrasRede || REGRAS_PADRAO;
  const u = (unidade && unidade.regras) || {};
  return { ...g, ...u, pesos: { ...(g.pesos || {}), ...(u.pesos || {}) } };
}

// Lotes de vendas: os importados substituem a base no mesmo período (unidade + mês).
export function mesclarLotes(base, importados) {
  const imp = (importados || []).map((v) => ({
    ...v,
    linhas: typeof v.linhas === 'string' ? JSON.parse(v.linhas) : v.linhas,
  }));
  return C.mesclarLotes(base || [], imp);
}

export function perfilUnidade(lotes, unidade, feriados) {
  const p = (unidade.parametros || {}).percentil || 80;
  return C.perfilDemanda(C.linhasUnidade(lotes || [], unidade.cod), unidade, feriados || [], p);
}

export function ordenarFuncoes(funcoes) {
  return [...(funcoes || [])].sort(
    (a, b) => (a.ordem ?? 99) - (b.ordem ?? 99) || String(a.nome).localeCompare(String(b.nome))
  );
}

// Escala vigente de uma semana: a publicada, senão o rascunho (aceita o formato antigo com status).
export function itensVigentes(escala) {
  if (!escala) return null;
  if ('publicada' in escala || 'rascunho' in escala) {
    const v = escala.publicada || escala.rascunho;
    return v ? { itens: v.itens } : null;
  }
  return escala.itens ? { itens: escala.itens } : null;
}

/**
 * Monta o contexto do núcleo para uma unidade e semana.
 * dados = {
 *   unidade, semana (segunda-feira, AAAA-MM-DD), colaboradores[], jornadas{id: jornada},
 *   funcoes[], feriados[], ocorrencias[], lotes[] (vendas já mescladas), regrasRede,
 *   escalasAnteriores: [semana-7, semana-14, semana-21] (documento de escala ou null)
 * }
 * extras = { ocorrencias, remover, adicionar, anteriores, folgasSemana, folgasPor } (simulações)
 */
export function montarContexto(dados, extras = {}) {
  const un = dados.unidade;
  if (!un) return null;
  const semana = dados.semana;
  const sim = extras.anteriores || {};
  const ant = (dados.escalasAnteriores || [null, null, null]).map((esc, i) => {
    const d = C.addDays(semana, -7 * (i + 1));
    return sim[d] ? { itens: sim[d] } : itensVigentes(esc);
  });
  const ocorrencias = (dados.ocorrencias || [])
    .filter((o) => o.tipo !== 'transferencia')
    .concat(extras.ocorrencias || []);
  // A ordem das pessoas muda o resultado do gerador (mesma semente, ordem diferente = escala diferente).
  // No sistema dela a lista vinha ordenada pelo id do documento; aqui garantimos a mesma ordem.
  const colaboradores = [...(dados.colaboradores || [])]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .filter((c) => !(extras.remover || []).includes(c.id))
    .concat((extras.adicionar || []).map((c) => ({ ...c, unidade: un.cod })));
  const feriados = dados.feriados || [];
  return C.contexto({
    un,
    semana,
    colaboradores,
    jornadas: dados.jornadas || {},
    funcoes: ordenarFuncoes(dados.funcoes),
    feriados,
    ocorrencias,
    perfil: dados.perfil || perfilUnidade(dados.lotes, un, feriados),
    regras: regrasUnidade(dados.regrasRede, un),
    escalasAnteriores: ant,
    padrao: null, // escala padrão desativada no sistema dela em 02/12/2026
    regrasFolga: un.regrasFolga || [],
    folgasSemana: extras.folgasSemana ?? null,
    folgasPor: extras.folgasPor || null,
  });
}

// Roda o gerador até o fim. opcoes = { semente, travas, iteracoes }.
export function gerar(ctx, opcoes = {}) {
  const g = C.criarGerador(ctx, opcoes);
  let r;
  do r = g.passo(opcoes.lote || 2500);
  while (!r.feito);
  const est = g.melhorEstado();
  return { itens: C.itensDeEstado(ctx, est), relatorio: C.relatorio(ctx, est) };
}

// Avalia uma escala pronta (itens por colaborador): bloqueios, alertas e resumo.
export function avaliar(ctx, itens) {
  return C.relatorio(ctx, C.estadoDeEscala(ctx, itens || {}));
}
