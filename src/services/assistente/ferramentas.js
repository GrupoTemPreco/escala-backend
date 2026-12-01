/**
 * Ferramentas do assistente.
 * - consultar_*: só leitura, devolvem dados compactos (texto curto = menos tokens).
 * - propor_*: validam e gravam uma PROPOSTA em escala.ia_propostas. Nada muda até o usuário confirmar.
 */
import { supabase } from '../../db.js';
import { validarRegra } from './vocabulario.js';
import { PARAMETROS_PADRAO } from '../folgaPlanner.js';

const SIGLA = { trabalho: 'T', folga: 'F', ferias: 'V', compensatoria: 'C', atestado: 'A', falta: 'X' };
const DIAS_CURTOS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

function pad2(n) {
  return String(n).padStart(2, '0');
}
function intervaloMes(mes, ano) {
  const ultimo = new Date(Number(ano), Number(mes), 0).getDate();
  return { inicio: `${ano}-${pad2(mes)}-01`, fim: `${ano}-${pad2(mes)}-${pad2(ultimo)}`, ultimo };
}
function exigir(valor, nome) {
  if (valor == null || valor === '') throw new Error(`Informe ${nome}.`);
  return valor;
}

// ---------------------------------------------------------------------------
// Definições (formato da API da Anthropic: name, description, input_schema)
// ---------------------------------------------------------------------------
export const DEFINICOES = [
  {
    name: 'consultar_lojas',
    description: 'Lista as lojas (id, número/código, nome, horário, se está ativa na escala). O RH chama as lojas pelo número ("loja 13").',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'consultar_funcionarios',
    description: 'Lista os funcionários de uma loja (ou de todas) com cargo, perfil, turno, regime, carga, folga fixa e status.',
    input_schema: {
      type: 'object',
      properties: {
        loja_id: { type: 'integer', description: 'id da loja; omita para todas' },
        incluir_inativos: { type: 'boolean' },
      },
    },
  },
  {
    name: 'consultar_escala',
    description:
      'Mostra a escala de uma loja num mês como grade (T trabalho, F folga, V férias, C compensatória, A atestado, X falta, . vazio), quantas pessoas trabalham por dia, se há rascunho não confirmado e os alertas.',
    input_schema: {
      type: 'object',
      properties: {
        loja_id: { type: 'integer' },
        mes: { type: 'integer', minimum: 1, maximum: 12 },
        ano: { type: 'integer' },
      },
      required: ['loja_id', 'mes', 'ano'],
    },
  },
  {
    name: 'consultar_regras',
    description: 'Lista as regras ativas e inativas que valem para a loja (as da loja e as gerais), e os conflitos pendentes.',
    input_schema: { type: 'object', properties: { loja_id: { type: 'integer', description: 'omita para todas' } } },
  },
  {
    name: 'consultar_parametros',
    description: 'Mostra os parâmetros de folga em vigor (geral da rede e, se houver, os da loja).',
    input_schema: { type: 'object', properties: { loja_id: { type: 'integer' } } },
  },
  {
    name: 'consultar_ferias',
    description: 'Lista férias cadastradas (de uma loja ou de um funcionário).',
    input_schema: { type: 'object', properties: { loja_id: { type: 'integer' }, funcionario_id: { type: 'integer' } } },
  },
  {
    name: 'consultar_feriados',
    description: 'Lista os feriados de um ano (ou de um mês) e em quais lojas a loja fecha.',
    input_schema: {
      type: 'object',
      properties: { ano: { type: 'integer' }, mes: { type: 'integer', minimum: 1, maximum: 12 } },
      required: ['ano'],
    },
  },
  {
    name: 'consultar_edicoes',
    description: 'Mostra as trocas feitas à mão na escala (antes → depois) nos últimos dias. Útil para entender padrões do RH.',
    input_schema: {
      type: 'object',
      properties: { loja_id: { type: 'integer' }, dias: { type: 'integer', description: 'padrão 60' } },
    },
  },
  {
    name: 'propor_regra',
    description:
      'Propõe uma regra nova (vira um cartão para o usuário confirmar). Use o vocabulário das instruções. Se voltar com erros, corrija e proponha de novo.',
    input_schema: {
      type: 'object',
      properties: {
        nome: { type: 'string', description: 'nome curto da regra' },
        tipo: { type: 'string', enum: ['fixa', 'variavel'] },
        loja_id: { type: ['integer', 'null'], description: 'null = vale para todas as lojas' },
        condicoes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              subject: { type: 'string' },
              attribute: { type: 'string' },
              operator: { type: 'string' },
              value: { type: 'string' },
              connector: { type: 'string', enum: ['E', 'OU'] },
            },
            required: ['subject', 'attribute', 'operator', 'value'],
          },
        },
        acao: {
          type: 'object',
          properties: {
            type: { type: 'string' },
            target: { type: 'string' },
            quantity: { type: 'number' },
            detail: { type: 'string', description: 'descrição curta (texto do alerta, se for gerar_alerta)' },
          },
          required: ['type', 'target'],
        },
        resumo: { type: 'string', description: 'a regra em uma frase simples, para o cartão' },
        texto_original: { type: 'string', description: 'o pedido do usuário, com as palavras dele' },
      },
      required: ['nome', 'condicoes', 'acao', 'resumo'],
    },
  },
  {
    name: 'propor_parametros',
    description: 'Propõe mudar parâmetros de folga, da rede (loja_id null) ou de uma loja.',
    input_schema: {
      type: 'object',
      properties: {
        loja_id: { type: ['integer', 'null'] },
        domingo_substitui_folga: { type: 'boolean' },
        domingo_folga_intervalo_semanas: { type: 'integer', minimum: 1, maximum: 8 },
        modo_folgas_5x2: { type: 'string', enum: ['fixa_mais_variavel', 'duas_variaveis'] },
        max_dias_consecutivos: { type: 'integer', minimum: 1, maximum: 6 },
        resumo: { type: 'string' },
      },
      required: ['resumo'],
    },
  },
  {
    name: 'propor_gerar_escala',
    description:
      'Propõe gerar a escala de uma loja num mês. Antes, confira funcionários, férias e regras. A escala gerada fica como rascunho.',
    input_schema: {
      type: 'object',
      properties: {
        loja_id: { type: 'integer' },
        mes: { type: 'integer', minimum: 1, maximum: 12 },
        ano: { type: 'integer' },
        modo: { type: 'string', enum: ['preencher_tudo', 'completar_vazios'] },
        resumo: { type: 'string' },
      },
      required: ['loja_id', 'mes', 'ano', 'resumo'],
    },
  },
  {
    name: 'propor_alterar_celulas',
    description: 'Propõe trocar dias específicos na escala (ex.: trocar folga de alguém). Cada alteração vira marcação manual.',
    input_schema: {
      type: 'object',
      properties: {
        loja_id: { type: 'integer' },
        alteracoes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              funcionario_id: { type: 'integer' },
              data: { type: 'string', description: 'AAAA-MM-DD' },
              tipo: { type: 'string', enum: ['trabalho', 'folga', 'ferias', 'compensatoria', 'atestado', 'falta'] },
              horario: { type: 'string', description: 'HH:MM, só para trabalho (opcional)' },
            },
            required: ['funcionario_id', 'data', 'tipo'],
          },
        },
        resumo: { type: 'string' },
      },
      required: ['loja_id', 'alteracoes', 'resumo'],
    },
  },
];

// ---------------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------------
async function q(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return data ?? [];
}

async function criarProposta(conversaId, tipo, resumo, payload) {
  const [p] = await q(
    supabase.from('ia_propostas').insert([{ conversa_id: conversaId, tipo, resumo, payload, status: 'pendente' }]).select()
  );
  return { proposta_id: p.id, status: 'aguardando o usuário confirmar no cartão' };
}

const EXECUTORES = {
  async consultar_lojas() {
    const lojas = await q(supabase.from('lojas').select('*').order('nome'));
    return lojas.map((l) => ({
      id: l.id,
      numero: /^\d+$/.test(l.codigo ?? '') ? `Loja ${Number(l.codigo)}` : l.codigo,
      nome: l.nome,
      horario: l.horario_abertura && l.horario_fechamento ? `${l.horario_abertura.slice(0, 5)}-${l.horario_fechamento.slice(0, 5)}` : 'não cadastrado',
      ativa: l.ativo,
    }));
  },

  async consultar_funcionarios({ loja_id, incluir_inativos }) {
    let query = supabase.from('funcionarios').select('*, perfil_venda:perfil_venda_id(nome)').order('nome');
    if (loja_id) query = query.eq('loja_id', loja_id);
    if (!incluir_inativos) query = query.eq('status', 'ativo');
    const lista = await q(query);
    return lista.map((f) => ({
      id: f.id,
      nome: f.nome,
      loja_id: f.loja_id,
      cargo: f.cargo,
      perfil: f.perfil_venda?.nome ?? null,
      turno: f.turno_principal,
      horario_padrao: f.horario_padrao,
      regime: f.regime_jornada,
      carga_semanal: f.carga_horaria_semanal,
      folga_fixa: f.folga_fixa_semana || null,
      cobre_outras_lojas: !!f.pode_cobrir_outras_lojas,
      status: f.status,
    }));
  },

  async consultar_escala({ loja_id, mes, ano }) {
    exigir(loja_id, 'a loja');
    const { inicio, fim, ultimo } = intervaloMes(mes, ano);
    const [funcs, celulas, alertas] = await Promise.all([
      q(supabase.from('funcionarios').select('id, nome, cargo').eq('loja_id', loja_id).order('nome')),
      q(supabase.from('escalas').select('funcionario_id, data, tipo, horario, origem, confirmada').eq('loja_id', loja_id).gte('data', inicio).lte('data', fim)),
      q(supabase.from('alertas').select('data, mensagem, status').eq('loja_id', loja_id).gte('data', inicio).lte('data', fim).eq('status', 'pendente')),
    ]);
    const dias = Array.from({ length: ultimo }, (_, i) => `${ano}-${pad2(mes)}-${pad2(i + 1)}`);
    const mapa = new Map(celulas.map((c) => [`${c.funcionario_id}|${String(c.data).slice(0, 10)}`, c]));
    const cabecalho = 'dias: ' + dias.map((d) => d.slice(8)).join(' ');
    const semana = 'sem.: ' + dias.map((d) => ` ${DIAS_CURTOS[new Date(d + 'T00:00:00').getDay()]}`).join(' ');
    const linhas = funcs.map((f) => {
      const grade = dias.map((d) => ` ${SIGLA[mapa.get(`${f.id}|${d}`)?.tipo] ?? '.'}`).join(' ');
      return `${f.nome} (id ${f.id}, ${f.cargo ?? 's/ cargo'}): ${grade}`;
    });
    const porDia = dias.map((d) => celulas.filter((c) => String(c.data).slice(0, 10) === d && c.tipo === 'trabalho').length);
    const rascunho = celulas.filter((c) => c.origem === 'gerada' && !c.confirmada).length;
    return {
      grade: [cabecalho, semana, ...linhas].join('\n'),
      trabalhando_por_dia: dias.map((d, i) => `${d.slice(8)}:${porDia[i]}`).join(' '),
      celulas_em_rascunho: rascunho,
      vazio: celulas.length === 0,
      alertas_pendentes: alertas.slice(0, 30).map((a) => `${String(a.data ?? '').slice(5)} ${a.mensagem}`),
    };
  },

  async consultar_regras({ loja_id }) {
    let query = supabase.from('regras').select('*').order('prioridade', { ascending: false });
    if (loja_id) query = query.or(`loja_id.eq.${loja_id},loja_id.is.null`);
    const [regras, conflitos] = await Promise.all([
      q(query),
      q(supabase.from('regras_conflitos').select('regra_a_id, regra_b_id, descricao_conflito').eq('status', 'pendente')),
    ]);
    return {
      regras: regras.map((r) => ({
        id: r.id,
        nome: r.nome,
        loja_id: r.loja_id ?? 'todas',
        ativa: r.ativo,
        se: (r.condicao?.conditions ?? [])
          .map((c, i) => `${i ? `${c.connector ?? 'E'} ` : ''}${c.subject}.${c.attribute} ${c.operator} ${c.value}`)
          .join(' ') || '(sempre)',
        entao: `${r.acao?.type}/${r.acao?.target}${r.acao?.quantity != null ? ` qtd ${r.acao.quantity}` : ''}`,
        origem: r.origem,
      })),
      conflitos_pendentes: conflitos,
    };
  },

  async consultar_parametros({ loja_id }) {
    let query = supabase.from('parametros_escala').select('*');
    query = loja_id ? query.or(`loja_id.eq.${loja_id},loja_id.is.null`) : query.is('loja_id', null);
    const linhas = await q(query);
    const geral = linhas.find((p) => p.loja_id == null);
    const daLoja = linhas.find((p) => p.loja_id != null);
    const limpar = (p) => (p ? Object.fromEntries(Object.keys(PARAMETROS_PADRAO).map((k) => [k, p[k]])) : null);
    return {
      padrao_do_sistema: PARAMETROS_PADRAO,
      geral_da_rede: limpar(geral),
      especifico_da_loja: limpar(daLoja),
      em_vigor: { ...PARAMETROS_PADRAO, ...(limpar(geral) ?? {}), ...(limpar(daLoja) ?? {}) },
    };
  },

  async consultar_ferias({ loja_id, funcionario_id }) {
    let query = supabase.from('ferias').select('*, funcionario:funcionario_id!inner(id, nome, loja_id)').order('data_inicio');
    if (funcionario_id) query = query.eq('funcionario_id', funcionario_id);
    if (loja_id) query = query.eq('funcionario.loja_id', loja_id);
    const lista = await q(query);
    return lista.map((f) => ({
      funcionario: f.funcionario?.nome,
      funcionario_id: f.funcionario_id,
      de: f.data_inicio,
      ate: f.data_fim,
      obs: f.observacao,
    }));
  },

  async consultar_feriados({ ano, mes }) {
    const ini = mes ? `${ano}-${pad2(mes)}-01` : `${ano}-01-01`;
    const fim = mes ? intervaloMes(mes, ano).fim : `${ano}-12-31`;
    const lista = await q(
      supabase.from('feriados').select('*, configuracoes:feriados_configuracao_loja(*)').gte('data', ini).lte('data', fim).order('data')
    );
    return lista.map((f) => ({
      data: f.data,
      nome: f.nome,
      tipo: f.tipo,
      lojas_que_fecham: (f.configuracoes ?? []).filter((c) => c.loja_fecha).map((c) => c.loja_id),
    }));
  },

  async consultar_edicoes({ loja_id, dias = 60 }) {
    const desde = new Date(Date.now() - dias * 86400000).toISOString();
    let query = supabase.from('edicoes').select('*, funcionario:funcionario_id(nome)').gte('criado_em', desde).order('criado_em', { ascending: false }).limit(100);
    if (loja_id) query = query.eq('loja_id', loja_id);
    const lista = await q(query);
    return lista.map((e) => ({
      quando: String(e.criado_em).slice(0, 10),
      funcionario: e.funcionario?.nome ?? e.funcionario_id,
      dia: e.data,
      antes: e.antes ? `${e.antes.tipo}${e.antes.origem === 'gerada' ? ' (gerado)' : ''}` : 'vazio',
      depois: e.depois?.tipo ?? 'apagado',
    }));
  },

  async propor_regra(entrada, { conversaId }) {
    const { ok, erros, regra } = validarRegra(entrada);
    if (!ok) return { erro: 'Regra inválida, corrija e proponha de novo.', erros };
    regra.origem = 'ia';
    regra.texto_original = entrada.texto_original ?? null;
    return criarProposta(conversaId, 'regra', entrada.resumo, regra);
  },

  async propor_parametros(entrada, { conversaId }) {
    const mudancas = {};
    for (const k of Object.keys(PARAMETROS_PADRAO)) if (entrada[k] !== undefined) mudancas[k] = entrada[k];
    if (Object.keys(mudancas).length === 0) return { erro: 'Nenhum parâmetro informado.' };
    return criarProposta(conversaId, 'parametros', entrada.resumo, { loja_id: entrada.loja_id ?? null, ...mudancas });
  },

  async propor_gerar_escala(entrada, { conversaId }) {
    const [loja] = await q(supabase.from('lojas').select('id, nome, ativo').eq('id', entrada.loja_id));
    if (!loja) return { erro: 'Loja não encontrada.' };
    if (!loja.ativo) return { erro: `A loja ${loja.nome} está inativa na escala.` };
    return criarProposta(conversaId, 'gerar_escala', entrada.resumo, {
      loja_id: entrada.loja_id,
      mes: entrada.mes,
      ano: entrada.ano,
      modo: entrada.modo ?? 'preencher_tudo',
    });
  },

  async propor_alterar_celulas(entrada, { conversaId }) {
    const alteracoes = entrada.alteracoes ?? [];
    if (alteracoes.length === 0) return { erro: 'Nenhuma alteração informada.' };
    if (alteracoes.some((a) => !/^\d{4}-\d{2}-\d{2}$/.test(a.data))) return { erro: 'Datas devem ser AAAA-MM-DD.' };
    const ids = [...new Set(alteracoes.map((a) => a.funcionario_id))];
    const funcs = await q(supabase.from('funcionarios').select('id, loja_id').in('id', ids));
    const desconhecidos = ids.filter((id) => !funcs.some((f) => String(f.id) === String(id)));
    if (desconhecidos.length) return { erro: `Funcionário(s) não encontrado(s): ${desconhecidos.join(', ')}` };
    return criarProposta(conversaId, 'alterar_celulas', entrada.resumo, { loja_id: entrada.loja_id, alteracoes });
  },
};

/** Executa uma ferramenta pelo nome. Erros viram resultado (o modelo lê e se corrige). */
export async function executarFerramenta(nome, entrada, contexto) {
  const fn = EXECUTORES[nome];
  if (!fn) return { erro: `Ferramenta desconhecida: ${nome}` };
  try {
    return await fn(entrada ?? {}, contexto);
  } catch (err) {
    return { erro: err.message ?? String(err) };
  }
}
