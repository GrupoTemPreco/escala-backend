/**
 * Motor de regras — Fase 1 + vocabulário expandido (Fase 2A)
 *
 * - avaliarCondicao: interpreta o jsonb `condicao` do construtor SE/ENTÃO
 * - verificarConflitos: heurística estrutural entre pares de regras ativas
 *
 * Formato do contexto:
 * {
 *   funcionario: {
 *     id, loja_id, cargo, perfil_venda, // slug/nome do perfil (ex: 'forte')
 *     turno_principal, folga_fixa, carga_horaria,
 *     pode_cobrir_outras_lojas,
 *   },
 *   loja: {
 *     id, fecha_feriado, horario_funcionamento,
 *   },
 *   dia: {
 *     data,        // 'YYYY-MM-DD'
 *     dia,         // 1..31
 *     mes,         // 1..12
 *     ano,
 *     eh_domingo, eh_feriado, dia_da_semana, // 'Domingo'..'Sábado'
 *     semana_par_ou_impar, // opcional; senão o resolver calcula
 *   },
 *   turno: 'manha' | 'tarde' | 'noite',
 *   feriado: { eh_feriado },
 *   mes: { mes_contem_feriado },
 * }
 *
 * Limitações da heurística de conflito:
 * - Não prova satisfatibilidade real.
 * - Não usa connectors E/OU nem prioridade na análise entre regras.
 * - gerar_alerta nunca gera conflito estrutural.
 * - Sem simulação de escala — só estrutura das regras.
 */

const TIPO_ATRIBUTO = {
  funcionario: {
    cargo: 'text',
    perfil_venda: 'text',
    turno_principal: 'text',
    folga_fixa: 'text',
    carga_horaria: 'number',
    regime_jornada: 'text',
    identidade: 'text',
    loja: 'text',
    pode_cobrir_outras_lojas: 'boolean',
  },
  loja: {
    identidade: 'text',
    fecha_feriado: 'boolean',
    horario_funcionamento: 'text',
  },
  dia: {
    eh_feriado: 'boolean',
    eh_domingo: 'boolean',
    dia_da_semana: 'text',
    semana_par_ou_impar: 'text',
    dia_do_mes: 'number',
  },
  periodo: {
    mes_especifico: 'text',
    intervalo_datas: 'text',
  },
  turno: {
    turno_manha: 'text',
    turno_tarde: 'text',
    turno_noite: 'text',
  },
  feriado: {
    eh_feriado: 'boolean',
  },
  mes: {
    mes_contem_feriado: 'boolean',
  },
};

const TURNO_ATRIBUTO_VALOR = {
  turno_manha: 'manha',
  turno_tarde: 'tarde',
  turno_noite: 'noite',
};

/** Pares de acao.type considerados opostos nesta fase. */
const ACOES_OPOSTAS = new Set([
  'bloquear_combinacao|exigir',
  'exigir|bloquear_combinacao',
  'limitar_quantidade|exigir',
  'exigir|limitar_quantidade',
]);

export function tipoAtributo(subject, attribute) {
  return TIPO_ATRIBUTO[subject]?.[attribute] ?? null;
}

/** Semana do mês: 1 = dias 1–7, 2 = 8–14, ... → 'par' | 'impar' */
export function semanaParOuImpar(dataStr) {
  if (!dataStr || typeof dataStr !== 'string') return undefined;
  const dia = Number(dataStr.slice(8, 10));
  if (!dia || Number.isNaN(dia)) return undefined;
  const semana = Math.ceil(dia / 7);
  return semana % 2 === 0 ? 'par' : 'impar';
}

/** Intervalo inclusivo "YYYY-MM-DD..YYYY-MM-DD". Incompleto → false. */
export function dataNoIntervalo(dataStr, intervalo) {
  if (!dataStr || !intervalo || typeof intervalo !== 'string') return false;
  const [ini, fim] = intervalo.split('..');
  if (!ini || !fim) return false;
  return dataStr >= ini && dataStr <= fim;
}

function mapFuncionarioAttr(func, attribute) {
  if (!func || typeof func !== 'object') return undefined;
  if (attribute === 'identidade') return func.id != null ? String(func.id) : undefined;
  if (attribute === 'loja') return func.loja_id != null ? String(func.loja_id) : undefined;
  if (!(attribute in func)) return undefined;
  return func[attribute];
}

function mapLojaAttr(loja, attribute) {
  if (!loja || typeof loja !== 'object') return undefined;
  if (attribute === 'identidade') return loja.id != null ? String(loja.id) : undefined;
  if (!(attribute in loja)) return undefined;
  return loja[attribute];
}

function mapDiaAttr(dia, attribute) {
  if (!dia || typeof dia !== 'object') return undefined;
  if (attribute === 'dia_do_mes') return dia.dia;
  if (attribute === 'semana_par_ou_impar') {
    if (dia.semana_par_ou_impar != null) return dia.semana_par_ou_impar;
    return semanaParOuImpar(dia.data);
  }
  if (!(attribute in dia)) return undefined;
  return dia[attribute];
}

function mapPeriodoAttr(contexto, attribute) {
  const dia = contexto?.dia;
  if (!dia || typeof dia !== 'object') return undefined;
  if (attribute === 'mes_especifico') {
    return dia.mes != null ? String(dia.mes) : undefined;
  }
  if (attribute === 'intervalo_datas') {
    // Valor efetivo = data do dia; a checagem de range ocorre em avaliarUmaCondicao
    return dia.data;
  }
  return undefined;
}

function mapTurnoAttr(contexto, attribute) {
  if (!TURNO_ATRIBUTO_VALOR[attribute]) return undefined;
  const esperado = TURNO_ATRIBUTO_VALOR[attribute];
  return contexto.turno === esperado ? esperado : null;
}

function mapBlocoDireto(bloco, attribute) {
  if (bloco == null || typeof bloco !== 'object') return undefined;
  if (!(attribute in bloco)) return undefined;
  return bloco[attribute];
}

const RESOLVERS = {
  funcionario: (ctx, attr) => mapFuncionarioAttr(ctx.funcionario, attr),
  loja: (ctx, attr) => mapLojaAttr(ctx.loja, attr),
  dia: (ctx, attr) => mapDiaAttr(ctx.dia, attr),
  periodo: (ctx, attr) => mapPeriodoAttr(ctx, attr),
  turno: (ctx, attr) => mapTurnoAttr(ctx, attr),
  feriado: (ctx, attr) => mapBlocoDireto(ctx.feriado, attr),
  mes: (ctx, attr) => mapBlocoDireto(ctx.mes, attr),
};

/**
 * Resolve o valor de subject.attribute dentro do contexto.
 * Ausente/desconhecido → undefined.
 */
function resolverValor(contexto, subject, attribute) {
  if (!contexto || !subject || !attribute) return undefined;
  const resolver = RESOLVERS[subject];
  if (!resolver) return undefined;
  return resolver(contexto, attribute);
}

function normalizarBoolean(valor) {
  if (typeof valor === 'boolean') return valor;
  if (valor === 'true' || valor === true) return true;
  if (valor === 'false' || valor === false) return false;
  return undefined;
}

function aplicarOperador(atual, operator, esperado, tipo) {
  if (atual === undefined) return false;

  if (tipo === 'number') {
    const a = Number(atual);
    const b = Number(esperado);
    if (Number.isNaN(a) || Number.isNaN(b)) return false;
    if (operator === 'maior_que') return a > b;
    if (operator === 'menor_que') return a < b;
    if (operator === 'igual_a') return a === b;
    return false;
  }

  if (tipo === 'boolean') {
    const a = normalizarBoolean(atual);
    const b = normalizarBoolean(esperado);
    if (a === undefined || b === undefined) return false;
    if (operator === 'e') return a === b;
    if (operator === 'nao_e') return a !== b;
    return false;
  }

  // text (default)
  const a = atual == null ? '' : String(atual);
  const b = esperado == null ? '' : String(esperado);
  if (operator === 'e') return a === b;
  if (operator === 'nao_e') return a !== b;
  if (operator === 'contem') return a.toLowerCase().includes(b.toLowerCase());
  return false;
}

function avaliarUmaCondicao(item, contexto) {
  if (!item || !item.subject || !item.attribute) return false;
  const tipo = tipoAtributo(item.subject, item.attribute);
  if (!tipo) return false;

  // periodo.intervalo_datas: value = "YYYY-MM-DD..YYYY-MM-DD"
  if (item.subject === 'periodo' && item.attribute === 'intervalo_datas') {
    const data = contexto?.dia?.data;
    const dentro = dataNoIntervalo(data, item.value);
    if (item.operator === 'e') return dentro;
    if (item.operator === 'nao_e') return !dentro;
    return false;
  }

  const atual = resolverValor(contexto, item.subject, item.attribute);
  return aplicarOperador(atual, item.operator, item.value, tipo);
}

/**
 * Avalia { conditions: [...] } com connectors E/OU sequenciais (esquerda→direita).
 * @returns {boolean}
 */
export function avaliarCondicao(condicao, contexto) {
  const lista = condicao?.conditions;
  if (!Array.isArray(lista)) return false;
  // Sem condição = vale sempre (ex.: "ninguém faz hora extra").
  if (lista.length === 0) return true;

  let resultado = avaliarUmaCondicao(lista[0], contexto);

  for (let i = 1; i < lista.length; i++) {
    const item = lista[i];
    const atual = avaliarUmaCondicao(item, contexto);
    if (item.connector === 'OU') {
      resultado = resultado || atual;
    } else {
      resultado = resultado && atual;
    }
  }

  return resultado;
}

function extrairChavesCondicao(condicao) {
  const chaves = new Set();
  const lista = condicao?.conditions;
  if (!Array.isArray(lista)) return chaves;
  for (const item of lista) {
    if (item?.subject && item?.attribute) {
      chaves.add(`${item.subject}.${item.attribute}`);
    }
  }
  return chaves;
}

function condicoesSobrepostas(condicaoA, condicaoB) {
  const a = extrairChavesCondicao(condicaoA);
  const b = extrairChavesCondicao(condicaoB);
  for (const chave of a) {
    if (b.has(chave)) return true;
  }
  return false;
}

function acoesSeOpõem(acaoA, acaoB) {
  if (!acaoA?.type || !acaoB?.type) return false;
  if (acaoA.type === 'gerar_alerta' || acaoB.type === 'gerar_alerta') return false;
  return ACOES_OPOSTAS.has(`${acaoA.type}|${acaoB.type}`);
}

function parNormalizado(idA, idB) {
  const a = String(idA);
  const b = String(idB);
  return a < b ? [a, b] : [b, a];
}

function descricaoConflito(regraA, regraB) {
  const a = regraA.acao ?? {};
  const b = regraB.acao ?? {};
  return (
    `Possível conflito estrutural entre "${regraA.nome}" ` +
    `(${a.type}/${a.target ?? '—'}) e "${regraB.nome}" ` +
    `(${b.type}/${b.target ?? '—'}): condições com sujeito/atributo sobrepostos ` +
    `e ações opostas.`
  );
}

/**
 * Detecta conflitos estruturais entre pares de regras ativas.
 * Não persiste no banco — só retorna candidatos.
 *
 * @param {Array} regras
 * @returns {Array<{ regra_a_id: string, regra_b_id: string, descricao_conflito: string }>}
 */
export function verificarConflitos(regras) {
  if (!Array.isArray(regras) || regras.length < 2) return [];

  const ativos = regras.filter((r) => r && r.ativo !== false);
  const encontrados = [];
  const vistos = new Set();

  for (let i = 0; i < ativos.length; i++) {
    for (let j = i + 1; j < ativos.length; j++) {
      const regraA = ativos[i];
      const regraB = ativos[j];
      if (!regraA.id || !regraB.id) continue;

      if (!condicoesSobrepostas(regraA.condicao, regraB.condicao)) continue;
      if (!acoesSeOpõem(regraA.acao, regraB.acao)) continue;

      const [idA, idB] = parNormalizado(regraA.id, regraB.id);
      const chave = `${idA}|${idB}`;
      if (vistos.has(chave)) continue;
      vistos.add(chave);

      encontrados.push({
        regra_a_id: idA,
        regra_b_id: idB,
        descricao_conflito: descricaoConflito(regraA, regraB),
      });
    }
  }

  return encontrados;
}
