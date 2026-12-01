/**
 * Vocabulário das regras SE/ENTÃO — a fonte única que o assistente usa para
 * (1) explicar ao modelo o que existe e (2) validar a regra antes de virar proposta.
 * Precisa bater com regrasEngine.js (TIPO_ATRIBUTO) e com o motor (escalaGenerator.js).
 */
import { tipoAtributo } from '../regrasEngine.js';

const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

/** Atributos por assunto, com descrição e valores aceitos (quando fechados). */
export const ATRIBUTOS = {
  funcionario: {
    identidade: { desc: 'é esta pessoa (value = id do funcionário)' },
    cargo: { desc: 'cargo', valores: ['Balconista', 'Farmacêutico', 'Gerente', 'Auxiliar', 'Caixa', 'Estagiário'] },
    perfil_venda: { desc: 'perfil de venda (nome em minúsculas e sem acento, ex.: forte, medio)' },
    turno_principal: { desc: 'turno principal', valores: ['manha', 'tarde', 'noite'] },
    folga_fixa: { desc: 'folga fixa da semana', valores: DIAS },
    carga_horaria: { desc: 'carga horária semanal em horas (número)' },
    regime_jornada: { desc: 'regime', valores: ['6x1', '5x2'] },
    loja: { desc: 'loja onde trabalha (value = id da loja)' },
    pode_cobrir_outras_lojas: { desc: 'pode cobrir outras lojas', valores: ['true', 'false'] },
  },
  loja: {
    identidade: { desc: 'é esta loja (value = id da loja)' },
    fecha_feriado: { desc: 'a loja fecha neste feriado', valores: ['true', 'false'] },
    horario_funcionamento: { desc: 'horário de funcionamento, ex.: 07:00:00-22:00:00' },
  },
  dia: {
    eh_feriado: { desc: 'o dia é feriado', valores: ['true', 'false'] },
    eh_domingo: { desc: 'o dia é domingo', valores: ['true', 'false'] },
    dia_da_semana: { desc: 'dia da semana', valores: DIAS },
    semana_par_ou_impar: { desc: 'semana do mês (dias 1-7 = 1ª, 8-14 = 2ª...) par ou ímpar', valores: ['par', 'impar'] },
    dia_do_mes: { desc: 'dia do mês (número 1-31)' },
  },
  periodo: {
    mes_especifico: { desc: 'mês do ano', valores: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'] },
    intervalo_datas: { desc: 'está entre duas datas; value = "AAAA-MM-DD..AAAA-MM-DD"' },
  },
  turno: {
    turno_manha: { desc: 'o turno é manhã', valores: ['manha'] },
    turno_tarde: { desc: 'o turno é tarde', valores: ['tarde'] },
    turno_noite: { desc: 'o turno é noite', valores: ['noite'] },
  },
  feriado: { eh_feriado: { desc: 'é feriado', valores: ['true', 'false'] } },
  mes: { mes_contem_feriado: { desc: 'o mês tem feriado', valores: ['true', 'false'] } },
};

const OPERADORES = {
  text: ['e', 'nao_e', 'contem'],
  number: ['maior_que', 'menor_que', 'igual_a'],
  boolean: ['e', 'nao_e'],
};

/** Ações e alvos que o motor realmente executa. */
export const ACOES = {
  bloquear_combinacao: {
    desc: 'impede alguém de trabalhar',
    alvos: {
      nao_trabalhar: 'quem atende a condição NÃO trabalha nesse dia (vira folga). Ex.: "estagiário não trabalha domingo".',
      mesmo_dia: 'duas pessoas que atendem a condição não trabalham no mesmo dia. Ex.: Ana e Bruno nunca juntos (identidade=Ana OU identidade=Bruno).',
      mesmo_turno: 'duas pessoas que atendem a condição não trabalham no mesmo turno do mesmo dia.',
      outro_funcionario_mesmo_atributo: 'no máximo uma pessoa que atende a condição por turno.',
    },
  },
  limitar_quantidade: {
    desc: 'impede passar de um limite (quantity obrigatória); quem passaria vira folga',
    alvos: {
      domingos_trabalhados: 'máximo de domingos trabalhados no mês por pessoa',
      dias_consecutivos: 'máximo de dias seguidos trabalhando por pessoa (o sistema já trava em 6)',
      horas_extras: 'máximo de horas acima da carga semanal, por semana (0 = sem hora extra)',
      funcionarios_por_dia: 'máximo de pessoas trabalhando no dia',
      funcionarios_por_cargo_por_turno: 'máximo de pessoas de um cargo no mesmo turno (a condição PRECISA ter funcionario.cargo = X)',
      funcionarios_por_perfil_por_turno: 'máximo de pessoas de um perfil no mesmo turno (a condição PRECISA ter funcionario.perfil_venda = X)',
    },
  },
  exigir: {
    desc: 'garante um mínimo (quantity); o motor chama quem estiver disponível e, se não conseguir, gera alerta',
    alvos: {
      min_funcionarios: 'mínimo de pessoas por turno',
      presenca_farmaceutico: 'mínimo de farmacêuticos por turno (padrão 1)',
      min_perfil_forte_por_turno: 'mínimo de pessoas de perfil "forte" por turno',
      cargo_especifico: 'mínimo de pessoas de um cargo por dia (a condição deve ter funcionario.cargo = X)',
      folga_semanal: 'só VERIFICA e alerta se alguém tiver menos folgas na semana que quantity',
    },
  },
  gerar_alerta: {
    desc: 'não muda a escala, só registra um aviso (detail = texto do aviso)',
    alvos: { funcionario: 'aviso sobre a pessoa', turno: 'aviso sobre o turno', loja: 'aviso sobre a loja' },
  },
};

const PRECISA_QUANTIDADE = new Set(['limitar_quantidade', 'exigir']);

/** Texto do vocabulário para o prompt do modelo. */
export function vocabularioEmTexto() {
  const linhas = ['CONDIÇÕES (subject.attribute — descrição [valores aceitos]):'];
  for (const [subject, attrs] of Object.entries(ATRIBUTOS)) {
    for (const [attr, info] of Object.entries(attrs)) {
      const tipo = tipoAtributo(subject, attr);
      const vals = info.valores ? ` [${info.valores.join(', ')}]` : '';
      linhas.push(`- ${subject}.${attr} (${tipo}) — ${info.desc}${vals}`);
    }
  }
  linhas.push('');
  linhas.push(`OPERADORES: texto ${OPERADORES.text.join('/')}; número ${OPERADORES.number.join('/')}; booleano ${OPERADORES.boolean.join('/')}.`);
  linhas.push('Da 2ª condição em diante, use connector "E" ou "OU". Sem nenhuma condição = vale sempre, para todos.');
  linhas.push('');
  linhas.push('AÇÕES (type → target):');
  for (const [tipo, info] of Object.entries(ACOES)) {
    linhas.push(`- ${tipo}: ${info.desc}`);
    for (const [alvo, d] of Object.entries(info.alvos)) linhas.push(`    · ${alvo}: ${d}`);
  }
  return linhas.join('\n');
}

/**
 * Valida a regra proposta pelo modelo. Retorna { ok, erros, regra } com a regra normalizada
 * no formato salvo em escala.regras (condicao.conditions[], acao{}).
 */
export function validarRegra(entrada) {
  const erros = [];
  const condicoes = Array.isArray(entrada?.condicoes) ? entrada.condicoes : [];

  const conditions = condicoes.map((c, i) => {
    const subject = String(c?.subject ?? '');
    const attribute = String(c?.attribute ?? '');
    const operator = String(c?.operator ?? '');
    const value = c?.value == null ? '' : String(c.value);
    const info = ATRIBUTOS[subject]?.[attribute];
    const tipo = tipoAtributo(subject, attribute);
    if (!info || !tipo) {
      erros.push(`Condição ${i + 1}: "${subject}.${attribute}" não existe.`);
    } else {
      if (!OPERADORES[tipo].includes(operator)) {
        erros.push(`Condição ${i + 1}: operador "${operator}" não serve para ${subject}.${attribute} (use ${OPERADORES[tipo].join('/')}).`);
      }
      if (info.valores && !info.valores.includes(value)) {
        erros.push(`Condição ${i + 1}: valor "${value}" inválido para ${subject}.${attribute} (aceitos: ${info.valores.join(', ')}).`);
      }
      if (tipo === 'number' && Number.isNaN(Number(value))) {
        erros.push(`Condição ${i + 1}: ${subject}.${attribute} precisa de um número.`);
      }
      if (attribute === 'intervalo_datas' && !/^\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2}$/.test(value)) {
        erros.push(`Condição ${i + 1}: intervalo de datas deve ser "AAAA-MM-DD..AAAA-MM-DD".`);
      }
    }
    const item = { id: `ia-${Date.now().toString(36)}-${i}`, subject, attribute, operator, value };
    if (i > 0) item.connector = c?.connector === 'OU' ? 'OU' : 'E';
    return item;
  });

  const tipoAcao = String(entrada?.acao?.type ?? '');
  const alvo = String(entrada?.acao?.target ?? '');
  const acaoInfo = ACOES[tipoAcao];
  if (!acaoInfo) erros.push(`Ação "${tipoAcao}" não existe.`);
  else if (!acaoInfo.alvos[alvo]) erros.push(`Alvo "${alvo}" não existe para a ação ${tipoAcao}.`);

  let quantity;
  if (entrada?.acao?.quantity != null && entrada.acao.quantity !== '') {
    quantity = Number(entrada.acao.quantity);
    if (Number.isNaN(quantity) || quantity < 0) erros.push('A quantidade precisa ser um número ≥ 0.');
  } else if (PRECISA_QUANTIDADE.has(tipoAcao) && !['presenca_farmaceutico', 'folga_semanal'].includes(alvo)) {
    erros.push(`A ação ${tipoAcao} precisa de quantidade.`);
  }

  const temCond = (s, a) => conditions.some((c) => c.subject === s && c.attribute === a && ['e', 'igual_a'].includes(c.operator));
  if (alvo === 'funcionarios_por_cargo_por_turno' && !temCond('funcionario', 'cargo')) {
    erros.push('Para limitar por cargo, a condição precisa ter funcionario.cargo = <cargo>.');
  }
  if (alvo === 'funcionarios_por_perfil_por_turno' && !temCond('funcionario', 'perfil_venda')) {
    erros.push('Para limitar por perfil, a condição precisa ter funcionario.perfil_venda = <perfil>.');
  }
  if (['mesmo_dia', 'mesmo_turno', 'outro_funcionario_mesmo_atributo'].includes(alvo) && conditions.length === 0) {
    erros.push('Bloqueio de combinação precisa de condição dizendo QUEM não pode ficar junto.');
  }

  const nome = String(entrada?.nome ?? '').trim();
  if (!nome) erros.push('A regra precisa de um nome curto.');
  const tipo = entrada?.tipo === 'variavel' ? 'variavel' : 'fixa';

  return {
    ok: erros.length === 0,
    erros,
    regra: {
      nome,
      tipo,
      loja_id: entrada?.loja_id ? Number(entrada.loja_id) : null,
      condicao: { conditions },
      acao: {
        type: tipoAcao,
        target: alvo,
        detail: String(entrada?.acao?.detail ?? nome),
        ...(quantity != null && !Number.isNaN(quantity) ? { quantity } : {}),
      },
      prioridade: 0,
      ativo: true,
    },
  };
}
