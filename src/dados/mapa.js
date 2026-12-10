// Tradução entre o formato do motor (camelCase, como no sistema da Larissa)
// e as colunas do banco (snake_case, schema "escala").
// Cada campo: [nome no motor, coluna no banco, tipo]. Tipos: texto, num, bool, json, data.
// Campos fora da lista não são gravados.

const T = 'texto', N = 'num', B = 'bool', J = 'json', D = 'data';

export const TABELAS = {
  jornadas: {
    tabela: 'jornadas',
    chave: 'id',
    campos: [['id', 'id', T], ['nome', 'nome', T], ['modelo', 'modelo', T], ['diariaMin', 'diaria_min', N],
      ['semanalMin', 'semanal_min', N], ['diasTrab', 'dias_trab', N], ['diasDesc', 'dias_desc', N],
      ['intervaloMin', 'intervalo_min', N], ['entradaRef', 'entrada_ref', T], ['saidaRef', 'saida_ref', T],
      ['obs', 'obs', T], ['ativa', 'ativa', B]],
  },
  funcoes: {
    tabela: 'funcoes',
    chave: 'id',
    campos: [['id', 'id', T], ['nome', 'nome', T], ['demanda', 'demanda', T], ['critica', 'critica', B],
      ['descricao', 'descricao', T], ['ordem', 'ordem', N]],
  },
  cargos: {
    tabela: 'cargos',
    chave: 'id',
    campos: [['id', 'id', T], ['nome', 'nome', T], ['funcoesPadrao', 'funcoes_padrao', J]],
  },
  unidades: {
    tabela: 'unidades',
    chave: 'cod',
    campos: [['cod', 'cod', T], ['empresaId', 'empresa_id', N], ['nome', 'nome', T], ['nomeERP', 'nome_erp', T],
      ['ativa', 'ativa', B], ['endereco', 'endereco', T], ['municipio', 'municipio', T], ['uf', 'uf', T],
      ['funcionamento', 'funcionamento', J], ['funcionamentoFonte', 'funcionamento_fonte', T],
      ['preparoMin', 'preparo_min', N], ['fechamentoMin', 'fechamento_min', N], ['minimos', 'minimos', J],
      ['parametros', 'parametros', J], ['regras', 'regras', J], ['regrasObs', 'regras_obs', T],
      ['regrasFolga', 'regras_folga', J], ['ordemEscala', 'ordem_escala', J], ['padrao', 'padrao', J],
      ['particularidades', 'particularidades', T], ['observacoes', 'observacoes', T], ['piloto', 'piloto', B],
      ['qtdPlanilha', 'qtd_planilha', N], ['qtdPlanilhaFonte', 'qtd_planilha_fonte', T]],
  },
  colaboradores: {
    tabela: 'colaboradores',
    chave: 'id',
    campos: [['id', 'id', T], ['unidade', 'unidade_cod', T], ['nome', 'nome', T], ['cargo', 'cargo', T],
      ['funcoes', 'funcoes', J], ['contrato', 'contrato', T], ['situacao', 'situacao', T],
      ['jornadaId', 'jornada_id', T], ['entradaFixa', 'entrada_fixa', T], ['folgaFixa', 'folga_fixa', J],
      ['folgaFixaOrigem', 'folga_fixa_origem', T], ['domingos', 'domingos', J],
      ['disponibilidade', 'disponibilidade', J], ['sexo', 'sexo', T], ['admissao', 'admissao', D],
      ['restricoes', 'restricoes', T], ['observacoes', 'observacoes', T], ['origem', 'origem', T],
      ['competenciasSugeridas', 'competencias_sugeridas', B], ['demonstrativo', 'demonstrativo', B]],
  },
  feriados: {
    tabela: 'calendario_feriados',
    chave: 'id',
    campos: [['id', 'id', T], ['data', 'data', D], ['nome', 'nome', T], ['tipo', 'tipo', T], ['uf', 'uf', T],
      ['municipio', 'municipio', T], ['unidade', 'unidade_cod', T], ['fonte', 'fonte', T], ['ativo', 'ativo', B]],
  },
  ocorrencias: {
    tabela: 'ocorrencias',
    chave: 'id',
    campos: [['id', 'id', T], ['colaborador', 'colaborador_id', T], ['tipo', 'tipo', T], ['inicio', 'inicio', D],
      ['fim', 'fim', D], ['obs', 'obs', T], ['ativo', 'ativo', B]],
  },
  escalas: {
    tabela: 'escalas_semana',
    chave: 'id',
    campos: [['id', 'id', T], ['unidade', 'unidade_cod', T], ['semana', 'semana', D], ['publicada', 'publicada', J],
      ['rascunho', 'rascunho', J], ['versoes', 'versoes', N]],
  },
  versoes: {
    tabela: 'escalas_semana_versoes',
    chave: ['escala_id', 'versao'],
    campos: [['escalaId', 'escala_id', T], ['versao', 'versao', N], ['status', 'status', T], ['origem', 'origem', T],
      ['justificativa', 'justificativa', T], ['resumo', 'resumo', J], ['itens', 'itens', J], ['cores', 'cores', J],
      ['folgas', 'folgas', J], ['travas', 'travas', J], ['em', 'em', T], ['por', 'por', T]],
  },
};

// Tabelas que guardam, em "extra" (jsonb), os campos que a tela usa e que não têm coluna própria
// (ex.: coresLinha da unidade, de/para da transferência). Assim nada do que a tela grava se perde.
const COM_EXTRA = new Set(['jornadas', 'funcoes', 'cargos', 'unidades', 'colaboradores', 'feriados', 'ocorrencias']);
const NUNCA_EXTRA = new Set(['id', 'atualizadoEm', 'atualizadoPor', 'justificativa', 'extra']);

// Campos de texto que a tela dela grava como "" e no banco ficam nulos só quando o tipo exige (data, chave estrangeira).
const VAZIO_VIRA_NULO = new Set(['admissao', 'unidade_cod', 'cargo', 'jornada_id', 'fim', 'empresa_id']);

function converter(valor, tipo, coluna) {
  if (valor === undefined) return undefined;
  if (valor === '' && (tipo === D || VAZIO_VIRA_NULO.has(coluna))) return null;
  if (valor === null) return null;
  if (tipo === N) return valor === '' ? null : Number(valor);
  if (tipo === B) return !!valor;
  return valor;
}

// Objeto do motor -> linha do banco
export function paraLinha(nome, obj) {
  const def = TABELAS[nome];
  const linha = {};
  for (const [campo, coluna, tipo] of def.campos) {
    const v = converter(obj[campo], tipo, coluna);
    if (v !== undefined) linha[coluna] = v;
  }
  if (COM_EXTRA.has(nome)) {
    const conhecidos = new Set(def.campos.map((c) => c[0]));
    const extra = {};
    for (const [k, v] of Object.entries(obj || {})) if (!conhecidos.has(k) && !NUNCA_EXTRA.has(k) && !k.startsWith('_') && v !== undefined) extra[k] = v;
    linha.extra = extra;
  }
  return linha;
}

// Linha do banco -> objeto do motor (campos nulos de texto voltam como "", como a tela dela espera)
export function paraMotor(nome, linha) {
  const def = TABELAS[nome];
  const obj = COM_EXTRA.has(nome) && linha.extra && typeof linha.extra === 'object' ? { ...linha.extra } : {};
  for (const [campo, coluna, tipo] of def.campos) {
    if (!(coluna in linha)) continue;
    let v = linha[coluna];
    if (v === null && (tipo === T || tipo === D)) v = '';
    obj[campo] = v;
  }
  return obj;
}
