/**
 * Motor de geração de escala — Fase 2A + 2B
 *
 * Fluxo por dia (funcionários ordenados por nome/id — greedy determinístico):
 *   A → bloqueios (incl. combinacionais)
 *   B → limites (domingos, consecutivos, horas_extras, por cargo/perfil/dia)
 *   C → gerar_alerta
 *   D → validar/completar `exigir` (não trava; alerta se falhar)
 *
 * Horas por dia (para horas_extras) = carga_horaria_semanal / dias do regime
 *   (6x1 → 6 dias, 5x2 → 5 dias). Sem carga cadastrada, usa 8h.
 * Férias (escala.ferias) viram células 'ferias' e o funcionário não entra no dia.
 *
 * TODOs documentados (não inventar):
 * - exigir/cargo_especifico sem cargo na condição nem detail ∈ cargos conhecidos
 * - limitar cargo/perfil sem cláusula e/igual_a na condição
 * - backtracking / swap
 * - preencher escala_id nos alertas após insert
 *
 * Folgas: antes do loop por dia, o planejador (folgaPlanner.js) decide as folgas de cada
 * semana — rodízio de domingo, folga fixa e folgas que faltam no dia com mais gente sobrando.
 * Os parâmetros vêm de escala.parametros_escala (da loja, senão o geral, senão o padrão).
 * Quem uma regra barrar num dia vira folga (não fica célula vazia).
 *
 * Persistência: monta em memória; depois delete seletivo + insert.
 */

import { supabase } from '../db.js';
import {
  avaliarCondicao,
  verificarConflitos,
  semanaParOuImpar,
} from './regrasEngine.js';
import { planejarFolgas, PARAMETROS_PADRAO } from './folgaPlanner.js';

const SEMANAS_HISTORICO = 8; // quanto olhar para trás para o rodízio de domingo

const DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const HORAS_POR_DIA_TRABALHO = 8; // fallback quando não há carga horária
const DIAS_POR_REGIME = { '6x1': 6, '5x2': 5 };

function horasPorDia(funcionario) {
  const carga = Number(funcionario?.carga_horaria_semanal ?? 0);
  const dias = DIAS_POR_REGIME[funcionario?.regime_jornada] ?? 6;
  if (!carga || Number.isNaN(carga)) return HORAS_POR_DIA_TRABALHO;
  return carga / dias;
}

function emFerias(periodos, dataStr) {
  return (periodos ?? []).some((p) => p.data_inicio <= dataStr && p.data_fim >= dataStr);
}
const CARGOS_CONHECIDOS = new Set([
  'Balconista',
  'Farmacêutico',
  'Gerente',
  'Auxiliar',
  'Caixa',
  'Estagiário',
]);

export class ErroGeracao extends Error {
  constructor(tipo, payload = {}) {
    super(tipo);
    this.name = 'ErroGeracao';
    this.tipo = tipo;
    this.payload = payload;
  }
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatData(ano, mes, dia) {
  return `${ano}-${pad2(mes)}-${pad2(dia)}`;
}

function somarDiasISO(dataStr, n) {
  const d = new Date(dataStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return formatData(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function ultimoDiaDoMes(ano, mes) {
  return new Date(ano, mes, 0).getDate();
}

function chaveFuncDia(funcionarioId, data) {
  return `${funcionarioId}|${data}`;
}

function ordenarFuncionarios(lista) {
  return [...lista].sort((a, b) => {
    const na = (a.nome ?? '').localeCompare(b.nome ?? '', 'pt-BR');
    if (na !== 0) return na;
    return String(a.id).localeCompare(String(b.id));
  });
}

function criarAlerta({ lojaId, regraId, funcionarioId, data, tipoAlerta, mensagem }) {
  return {
    loja_id: lojaId,
    regra_id: regraId ?? null,
    funcionario_id: funcionarioId ?? null,
    data: data ?? null,
    tipo_alerta: tipoAlerta,
    mensagem,
    status: 'pendente',
  };
}

async function carregarDados(lojaId, mes, ano) {
  const inicio = formatData(ano, mes, 1);
  const fim = formatData(ano, mes, ultimoDiaDoMes(ano, mes));

  const [
    { data: loja, error: errLoja },
    { data: funcionarios, error: errFuncs },
    { data: feriados, error: errFer },
    { data: regras, error: errRegras },
    { data: escalasExistentes, error: errEsc },
    { data: conflitosPendentes, error: errConf },
    { data: ferias, error: errFerias },
    { data: historico, error: errHist },
    { data: parametrosLista, error: errParams },
  ] = await Promise.all([
    supabase.from('lojas').select('*').eq('id', lojaId).single(),
    supabase
      .from('funcionarios')
      .select('*, perfil_venda:perfil_venda_id(id, nome)')
      .eq('loja_id', lojaId)
      .eq('status', 'ativo'),
    supabase
      .from('feriados')
      .select('*, configuracoes:feriados_configuracao_loja(*)')
      .gte('data', inicio)
      .lte('data', fim),
    supabase
      .from('regras')
      .select('*')
      .eq('ativo', true)
      .or(`loja_id.eq.${lojaId},loja_id.is.null`),
    supabase
      .from('escalas')
      .select('*')
      .eq('loja_id', lojaId)
      .gte('data', inicio)
      .lte('data', fim),
    supabase
      .from('regras_conflitos')
      .select('*')
      .eq('status', 'pendente'),
    supabase
      .from('ferias')
      .select('funcionario_id, data_inicio, data_fim, funcionario:funcionario_id!inner(loja_id)')
      .eq('funcionario.loja_id', lojaId)
      .lte('data_inicio', fim)
      .gte('data_fim', inicio),
    supabase
      .from('escalas')
      .select('funcionario_id, data, tipo')
      .eq('loja_id', lojaId)
      .gte('data', somarDiasISO(inicio, -7 * SEMANAS_HISTORICO))
      .lte('data', somarDiasISO(inicio, -1)),
    supabase
      .from('parametros_escala')
      .select('*')
      .or(`loja_id.eq.${lojaId},loja_id.is.null`),
  ]);

  if (errLoja) throw new Error(errLoja.message);
  if (errFuncs) throw new Error(errFuncs.message);
  if (errFer) throw new Error(errFer.message);
  if (errRegras) throw new Error(errRegras.message);
  if (errEsc) throw new Error(errEsc.message);
  if (errConf) throw new Error(errConf.message);
  if (errFerias) throw new Error(errFerias.message);
  if (errHist) throw new Error(errHist.message);
  if (errParams) throw new Error(errParams.message);

  // Parâmetros: os da loja têm prioridade sobre o geral (loja_id null)
  const paramGeral = (parametrosLista ?? []).find((p) => p.loja_id == null);
  const paramLoja = (parametrosLista ?? []).find((p) => p.loja_id != null);
  const limpar = (p) =>
    Object.fromEntries(
      Object.entries(p ?? {}).filter(([k, v]) => k in PARAMETROS_PADRAO && v != null)
    );
  const parametros = { ...PARAMETROS_PADRAO, ...limpar(paramGeral), ...limpar(paramLoja) };
  if (!loja) throw new Error('Loja não encontrada');

  return {
    loja,
    funcionarios: ordenarFuncionarios(funcionarios ?? []),
    feriados: feriados ?? [],
    regras: regras ?? [],
    escalasExistentes: escalasExistentes ?? [],
    conflitosPendentes: conflitosPendentes ?? [],
    feriasPorFunc: agruparFerias(ferias ?? []),
    historico: historico ?? [],
    parametros,
    inicio,
    fim,
  };
}

function agruparFerias(lista) {
  const mapa = new Map();
  for (const f of lista) {
    const fid = String(f.funcionario_id);
    if (!mapa.has(fid)) mapa.set(fid, []);
    mapa.get(fid).push({
      data_inicio: String(f.data_inicio).slice(0, 10),
      data_fim: String(f.data_fim).slice(0, 10),
    });
  }
  return mapa;
}

function perfilSlug(func) {
  const nome = func.perfil_venda?.nome ?? '';
  return String(nome)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function montarContextoDia({ ano, mes, dia, feriadosDoMes, loja }) {
  const data = formatData(ano, mes, dia);
  const dateObj = new Date(ano, mes - 1, dia);
  const dow = dateObj.getDay();
  const diaDaSemana = DIAS_SEMANA[dow];
  const ehDomingo = dow === 0;

  const feriado = feriadosDoMes.find((f) => {
    const fd = typeof f.data === 'string' ? f.data.slice(0, 10) : f.data;
    return fd === data;
  });

  let ehFeriado = !!feriado;
  let lojaFecha = false;
  if (feriado) {
    const cfg = (feriado.configuracoes ?? []).find((c) => String(c.loja_id) === String(loja.id));
    lojaFecha = cfg?.loja_fecha === true;
  }

  return {
    data,
    dia,
    mes,
    ano,
    eh_domingo: ehDomingo,
    eh_feriado: ehFeriado,
    dia_da_semana: diaDaSemana,
    semana_par_ou_impar: semanaParOuImpar(data),
    lojaFechaNoFeriado: lojaFecha && ehFeriado,
    mes_contem_feriado: feriadosDoMes.length > 0,
  };
}

function montarContexto({ funcionario, loja, diaCtx, turno }) {
  const horario =
    loja.horario_abertura && loja.horario_fechamento
      ? `${loja.horario_abertura}-${loja.horario_fechamento}`
      : loja.horario_funcionamento ?? '';

  return {
    funcionario: {
      id: String(funcionario.id),
      loja_id: String(funcionario.loja_id),
      cargo: funcionario.cargo ?? '',
      perfil_venda: perfilSlug(funcionario),
      turno_principal: funcionario.turno_principal ?? 'manha',
      folga_fixa: funcionario.folga_fixa_semana ?? '',
      carga_horaria: funcionario.carga_horaria_semanal ?? 0,
      regime_jornada: funcionario.regime_jornada ?? '6x1',
      pode_cobrir_outras_lojas: !!funcionario.pode_cobrir_outras_lojas,
    },
    loja: {
      id: String(loja.id),
      fecha_feriado: !!diaCtx.lojaFechaNoFeriado,
      horario_funcionamento: horario,
    },
    dia: {
      data: diaCtx.data,
      dia: diaCtx.dia,
      mes: diaCtx.mes,
      ano: diaCtx.ano,
      eh_domingo: diaCtx.eh_domingo,
      eh_feriado: diaCtx.eh_feriado,
      dia_da_semana: diaCtx.dia_da_semana,
      semana_par_ou_impar: diaCtx.semana_par_ou_impar,
    },
    turno: turno ?? funcionario.turno_principal ?? 'manha',
    feriado: { eh_feriado: diaCtx.eh_feriado },
    mes: { mes_contem_feriado: diaCtx.mes_contem_feriado },
  };
}

function avaliarCondicaoParaFuncionario(condicao, funcionario, loja, diaCtx) {
  const turno = funcionario.turno_principal ?? 'manha';
  const ctx = montarContexto({ funcionario, loja, diaCtx, turno });
  return { ok: avaliarCondicao(condicao, ctx), ctx, turno };
}

/** Primeira cláusula subject.attribute com operator e|igual_a. */
function extrairValorCondicao(condicao, subject, attribute) {
  const lista = condicao?.conditions;
  if (!Array.isArray(lista)) return null;
  for (const c of lista) {
    if (c?.subject !== subject || c?.attribute !== attribute) continue;
    if (c.operator === 'e' || c.operator === 'igual_a') {
      return c.value != null ? String(c.value) : null;
    }
  }
  return null;
}

function inicioSemanaSegunda(dataStr) {
  const d = new Date(dataStr + 'T00:00:00');
  const dow = d.getDay(); // 0=dom
  const diff = dow === 0 ? -6 : 1 - dow;
  d.setDate(d.getDate() + diff);
  return formatData(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function horasTrabalhoNaSemana(estadoMes, funcionarioId, dataStr, horasDia = HORAS_POR_DIA_TRABALHO) {
  const ini = inicioSemanaSegunda(dataStr);
  const dias = estadoMes.diasTrabalhoPorFunc.get(funcionarioId) ?? [];
  let horas = 0;
  for (const dia of dias) {
    if (dia >= ini && dia <= dataStr) horas += horasDia;
  }
  return horas;
}

/**
 * Passo A — bloqueios, incl. combinacionais (greedy: quem já está em escaladosHoje "reservou").
 */
function avaliarBloqueios(regras, ctx, { escaladosHoje, funcionariosById, loja, diaCtx, candidatoId }) {
  for (const regra of regras) {
    if (regra.acao?.type !== 'bloquear_combinacao') continue;
    if (!avaliarCondicao(regra.condicao, ctx)) continue;

    const target = regra.acao.target;
    const combinacional = [
      'outro_funcionario_mesmo_atributo',
      'mesmo_turno',
      'mesmo_dia',
    ].includes(target);

    if (!combinacional) {
      // 2A: qualquer outro target = não trabalha neste dia
      return {
        bloqueado: true,
        alerta: criarAlerta({
          lojaId: loja.id,
          regraId: regra.id,
          funcionarioId: candidatoId,
          data: diaCtx.data,
          tipoAlerta: 'bloqueio_combinacional',
          mensagem: `Bloqueado pela regra "${regra.nome}" (${target ?? '—'})`,
        }),
      };
    }

    const turnoCand = ctx.turno;
    const peers = escaladosHoje.filter((e) => e.tipo === 'trabalho' && e.funcionarioId !== candidatoId);

    for (const peer of peers) {
      if (target === 'mesmo_turno' && peer.turno !== turnoCand) continue;
      // mesmo_dia / outro_funcionario_mesmo_atributo: qualquer peer no dia (turno filtrado abaixo se preciso)

      if (target === 'mesmo_turno' || target === 'mesmo_dia') {
        const peerFunc = funcionariosById.get(peer.funcionarioId);
        if (!peerFunc) continue;
        const { ok } = avaliarCondicaoParaFuncionario(regra.condicao, peerFunc, loja, diaCtx);
        if (ok) {
          return {
            bloqueado: true,
            alerta: criarAlerta({
              lojaId: loja.id,
              regraId: regra.id,
              funcionarioId: candidatoId,
              data: diaCtx.data,
              tipoAlerta: 'bloqueio_combinacional',
              mensagem: `Bloqueado (${target}): conflito com funcionário já escalado — regra "${regra.nome}"`,
            }),
          };
        }
      }

      if (target === 'outro_funcionario_mesmo_atributo') {
        if (peer.turno !== turnoCand) continue;
        const peerFunc = funcionariosById.get(peer.funcionarioId);
        if (!peerFunc) continue;
        const { ok } = avaliarCondicaoParaFuncionario(regra.condicao, peerFunc, loja, diaCtx);
        if (ok) {
          return {
            bloqueado: true,
            alerta: criarAlerta({
              lojaId: loja.id,
              regraId: regra.id,
              funcionarioId: candidatoId,
              data: diaCtx.data,
              tipoAlerta: 'bloqueio_combinacional',
              mensagem: `Bloqueado (outro com mesmo atributo) pela regra "${regra.nome}"`,
            }),
          };
        }
      }
    }
  }
  return { bloqueado: false };
}

/**
 * Passo B — limites.
 */
function avaliarLimites(regras, ctx, estadoMes, funcionarioId, { escaladosHoje, funcionario }) {
  for (const regra of regras) {
    if (regra.acao?.type !== 'limitar_quantidade') continue;
    if (!avaliarCondicao(regra.condicao, ctx)) continue;

    const quantity = Number(regra.acao.quantity);
    if (Number.isNaN(quantity)) continue;

    const target = regra.acao.target;
    let atingiu = false;
    let msg = '';

    if (target === 'domingos_trabalhados') {
      if (!ctx.dia.eh_domingo) continue;
      const ja = estadoMes.domingosTrabalhados.get(funcionarioId) ?? 0;
      if (ja + 1 > quantity) {
        atingiu = true;
        msg = `Limite de domingos trabalhados (${quantity})`;
      }
    } else if (target === 'dias_consecutivos') {
      const streak = estadoMes.streakAteOntem.get(funcionarioId) ?? 0;
      if (streak + 1 > quantity) {
        atingiu = true;
        msg = `Limite de dias consecutivos (${quantity})`;
      }
    } else if (target === 'horas_extras') {
      // 1 dia trabalho = HORAS_POR_DIA_TRABALHO; extras = horasSemana - carga_horaria
      const carga = Number(funcionario.carga_horaria_semanal ?? ctx.funcionario.carga_horaria ?? 0);
      const hDia = horasPorDia(funcionario);
      const horasAteOntem = horasTrabalhoNaSemana(estadoMes, funcionarioId, ctx.dia.data, hDia);
      // ainda não conta hoje; se trabalhar hoje (com folga de arredondamento):
      const horasComHoje = horasAteOntem + hDia;
      const extras = Math.max(0, horasComHoje - carga);
      if (extras > quantity + 0.01) {
        atingiu = true;
        msg = `Limite de horas extras (${quantity}h; 1 dia=${hDia.toFixed(2).replace(/\.00$/, '')}h)`;
      }
    } else if (target === 'funcionarios_por_dia') {
      const n = escaladosHoje.filter((e) => e.tipo === 'trabalho').length;
      if (n + 1 > quantity) {
        atingiu = true;
        msg = `Limite de funcionários por dia (${quantity})`;
      }
    } else if (target === 'funcionarios_por_cargo_por_turno') {
      const cargo = extrairValorCondicao(regra.condicao, 'funcionario', 'cargo');
      if (!cargo) {
        // TODO: sem cláusula cargo e/igual_a — não aplicar
        continue;
      }
      if (ctx.funcionario.cargo !== cargo) continue;
      const n = escaladosHoje.filter((e) => {
        if (e.tipo !== 'trabalho' || e.turno !== ctx.turno) return false;
        return e.cargo === cargo;
      }).length;
      if (n + 1 > quantity) {
        atingiu = true;
        msg = `Limite de cargo ${cargo} por turno (${quantity})`;
      }
    } else if (target === 'funcionarios_por_perfil_por_turno') {
      const perfil = extrairValorCondicao(regra.condicao, 'funcionario', 'perfil_venda');
      if (!perfil) {
        // TODO: sem cláusula perfil — não aplicar
        continue;
      }
      const perfilNorm = perfil.toLowerCase();
      if (ctx.funcionario.perfil_venda !== perfilNorm) continue;
      const n = escaladosHoje.filter((e) => {
        if (e.tipo !== 'trabalho' || e.turno !== ctx.turno) return false;
        return e.perfil === perfilNorm;
      }).length;
      if (n + 1 > quantity) {
        atingiu = true;
        msg = `Limite de perfil ${perfil} por turno (${quantity})`;
      }
    } else {
      continue;
    }

    if (atingiu) {
      return {
        bloqueado: true,
        alerta: criarAlerta({
          lojaId: ctx.loja.id,
          regraId: regra.id,
          funcionarioId,
          data: ctx.dia.data,
          tipoAlerta: 'limite_atingido',
          mensagem: `${msg} — regra "${regra.nome}"`,
        }),
      };
    }
  }
  return { bloqueado: false };
}

function coletarAlertasRegra(regras, ctx, lojaId, funcionarioId, data) {
  const alertas = [];
  for (const regra of regras) {
    if (regra.acao?.type !== 'gerar_alerta') continue;
    if (!avaliarCondicao(regra.condicao, ctx)) continue;
    alertas.push(
      criarAlerta({
        lojaId,
        regraId: regra.id,
        funcionarioId,
        data,
        tipoAlerta: 'regra',
        mensagem: regra.acao.detail || regra.nome || 'Alerta de regra',
      })
    );
  }
  return alertas;
}

function atualizarEstadoAposMarcacao(estadoMes, funcionarioId, data, tipo, ehDomingo) {
  if (tipo === 'trabalho') {
    if (ehDomingo) {
      estadoMes.domingosTrabalhados.set(
        funcionarioId,
        (estadoMes.domingosTrabalhados.get(funcionarioId) ?? 0) + 1
      );
    }
    const dias = estadoMes.diasTrabalhoPorFunc.get(funcionarioId) ?? [];
    dias.push(data);
    estadoMes.diasTrabalhoPorFunc.set(funcionarioId, dias);

    const prev = estadoMes.ultimoTipo.get(funcionarioId);
    const prevData = estadoMes.ultimaData.get(funcionarioId);
    let streak = 1;
    if (prev === 'trabalho' && prevData) {
      const dPrev = new Date(prevData + 'T00:00:00');
      const dCur = new Date(data + 'T00:00:00');
      const diff = (dCur - dPrev) / (1000 * 60 * 60 * 24);
      if (diff === 1) {
        streak = (estadoMes.streakAteOntem.get(funcionarioId) ?? 0) + 1;
      }
    }
    estadoMes.streakAteOntem.set(funcionarioId, streak);
    estadoMes.ultimoTipo.set(funcionarioId, 'trabalho');
    estadoMes.ultimaData.set(funcionarioId, data);
  } else {
    const chaveSemana = inicioSemanaSegunda(data);
    const mapa = estadoMes.folgasNaSemana.get(funcionarioId) ?? new Map();
    mapa.set(chaveSemana, (mapa.get(chaveSemana) ?? 0) + 1);
    estadoMes.folgasNaSemana.set(funcionarioId, mapa);

    estadoMes.streakAteOntem.set(funcionarioId, 0);
    estadoMes.ultimoTipo.set(funcionarioId, tipo);
    estadoMes.ultimaData.set(funcionarioId, data);
  }
}

function regraExigirAplicavel(regra, loja, diaCtx, funcionarios, escaladosHoje, funcionariosById) {
  // Preferir ctx de um escalado; senão primeiro funcionário
  const refId = escaladosHoje.find((e) => e.tipo === 'trabalho')?.funcionarioId
    ?? (funcionarios[0] && String(funcionarios[0].id));
  if (!refId) return false;
  const ref = funcionariosById.get(refId) ?? funcionarios[0];
  const { ok } = avaliarCondicaoParaFuncionario(regra.condicao, ref, loja, diaCtx);
  // Se a condição é só de dia/loja/periodo, ok reflete o dia; se exige funcionario.* específico, ok só se ref casa
  // Também: se nenhuma condição de funcionario, avaliar com qualquer ref funciona
  const temFunc = (regra.condicao?.conditions ?? []).some((c) => c.subject === 'funcionario');
  if (!temFunc) return ok;
  // Com funcionario.*: aplicável se qualquer escalado (ou qualquer ativo) satisfaz
  for (const e of escaladosHoje) {
    if (e.tipo !== 'trabalho') continue;
    const f = funcionariosById.get(e.funcionarioId);
    if (!f) continue;
    if (avaliarCondicaoParaFuncionario(regra.condicao, f, loja, diaCtx).ok) return true;
  }
  for (const f of funcionarios) {
    if (avaliarCondicaoParaFuncionario(regra.condicao, f, loja, diaCtx).ok) return true;
  }
  return false;
}

function contarNoTurno(escaladosHoje, pred) {
  return escaladosHoje.filter((e) => e.tipo === 'trabalho' && pred(e)).length;
}

/**
 * Passo D — exigir: validar composição; tentar completar; senão alerta.
 */
function aplicarExigir({
  regras,
  loja,
  diaCtx,
  lojaId,
  funcionarios,
  funcionariosById,
  escaladosHoje,
  decisoes, // Map fid -> { tipo, turno, bloqueado }
  estadoMes,
}) {
  const alertas = [];
  const novasLinhas = [];

  for (const regra of regras) {
    if (regra.acao?.type !== 'exigir') continue;
    if (!regraExigirAplicavel(regra, loja, diaCtx, funcionarios, escaladosHoje, funcionariosById)) {
      continue;
    }

    const target = regra.acao.target;
    let quantity = Number(regra.acao.quantity);
    if (target === 'presenca_farmaceutico') quantity = Number.isNaN(quantity) ? 1 : Math.max(1, quantity);
    if (target === 'folga_semanal') quantity = Number.isNaN(quantity) ? 1 : quantity;
    if (Number.isNaN(quantity) && target !== 'folga_semanal') quantity = 1;

    if (target === 'cargo_especifico') {
      const cargoCond = extrairValorCondicao(regra.condicao, 'funcionario', 'cargo');
      const detail = (regra.acao.detail ?? '').trim();
      const cargo = cargoCond || (CARGOS_CONHECIDOS.has(detail) ? detail : null);
      if (!cargo) {
        // TODO: cargo_especifico sem cargo extraível — ignorar
        continue;
      }
      const n = contarNoTurno(escaladosHoje, (e) => e.cargo === cargo);
      if (n >= quantity) continue;
      const faltam = quantity - n;
      const adicionados = completarCandidatos({
        faltam,
        pred: (f) => (f.cargo ?? '') === cargo,
        turnoFiltro: null,
        funcionarios,
        decisoes,
        escaladosHoje,
        lojaId,
        diaCtx,
        estadoMes,
        loja,
        regrasBloqueio: regras,
        funcionariosById,
      });
      novasLinhas.push(...adicionados.linhas);
      if (contarNoTurno(escaladosHoje, (e) => e.cargo === cargo) < quantity) {
        alertas.push(
          criarAlerta({
            lojaId,
            regraId: regra.id,
            data: diaCtx.data,
            tipoAlerta: 'requisito_nao_atendido',
            mensagem: `Exigir cargo ${cargo}: não atingiu mínimo ${quantity} — regra "${regra.nome}"`,
          })
        );
      }
      continue;
    }

    if (target === 'folga_semanal') {
      // Verifica no domingo (fim da semana) ou último dia do mês se for a última chance
      const dow = new Date(diaCtx.data + 'T00:00:00').getDay();
      const ultimoDia = ultimoDiaDoMes(diaCtx.ano, diaCtx.mes);
      const fimSemanaNoMes = dow === 0 || diaCtx.dia === ultimoDia;
      if (!fimSemanaNoMes) continue;
      const chaveSemana = inicioSemanaSegunda(diaCtx.data);
      for (const f of funcionarios) {
        const fid = String(f.id);
        const mapa = estadoMes.folgasNaSemana.get(fid) ?? new Map();
        const n = mapa.get(chaveSemana) ?? 0;
        if (n < quantity) {
          alertas.push(
            criarAlerta({
              lojaId,
              regraId: regra.id,
              funcionarioId: fid,
              data: diaCtx.data,
              tipoAlerta: 'requisito_nao_atendido',
              mensagem: `Folga semanal: ${f.nome ?? fid} tem ${n} folga(s), mínimo ${quantity} — regra "${regra.nome}"`,
            })
          );
        }
      }
      continue;
    }

    // Targets por turno: agrupar por turno presente
    const turnos = new Set(escaladosHoje.filter((e) => e.tipo === 'trabalho').map((e) => e.turno));
    if (turnos.size === 0) {
      // ninguém trabalhando — ainda assim tentar completar no turno dos candidatos
      for (const f of funcionarios) turnos.add(f.turno_principal ?? 'manha');
    }

    for (const turno of turnos) {
      let atual = 0;
      let predCand = () => true;
      let label = target;

      if (target === 'min_funcionarios') {
        atual = contarNoTurno(escaladosHoje, (e) => e.turno === turno);
        predCand = (f) => (f.turno_principal ?? 'manha') === turno;
        label = `mín. funcionários no turno ${turno}`;
      } else if (target === 'min_perfil_forte_por_turno') {
        atual = contarNoTurno(escaladosHoje, (e) => e.turno === turno && e.perfil === 'forte');
        predCand = (f) => (f.turno_principal ?? 'manha') === turno && perfilSlug(f) === 'forte';
        label = `mín. perfil forte no turno ${turno}`;
      } else if (target === 'presenca_farmaceutico') {
        atual = contarNoTurno(escaladosHoje, (e) => e.turno === turno && e.cargo === 'Farmacêutico');
        predCand = (f) => (f.turno_principal ?? 'manha') === turno && f.cargo === 'Farmacêutico';
        label = `farmacêutico no turno ${turno}`;
      } else {
        continue;
      }

      if (atual >= quantity) continue;

      const faltam = quantity - atual;
      const add = completarCandidatos({
        faltam,
        pred: predCand,
        turnoFiltro: turno,
        funcionarios,
        decisoes,
        escaladosHoje,
        lojaId,
        diaCtx,
        estadoMes,
        loja,
        regrasBloqueio: regras,
        funcionariosById,
      });
      novasLinhas.push(...add.linhas);

      let depois = atual;
      if (target === 'min_funcionarios') {
        depois = contarNoTurno(escaladosHoje, (e) => e.turno === turno);
      } else if (target === 'min_perfil_forte_por_turno') {
        depois = contarNoTurno(escaladosHoje, (e) => e.turno === turno && e.perfil === 'forte');
      } else if (target === 'presenca_farmaceutico') {
        depois = contarNoTurno(escaladosHoje, (e) => e.turno === turno && e.cargo === 'Farmacêutico');
      }

      if (depois < quantity) {
        alertas.push(
          criarAlerta({
            lojaId,
            regraId: regra.id,
            data: diaCtx.data,
            tipoAlerta: 'requisito_nao_atendido',
            mensagem: `Exigir ${label}: ${depois}/${quantity} — regra "${regra.nome}"`,
          })
        );
      }
    }
  }

  return { alertas, novasLinhas };
}

function completarCandidatos({
  faltam,
  pred,
  turnoFiltro,
  funcionarios,
  decisoes,
  escaladosHoje,
  lojaId,
  diaCtx,
  estadoMes,
  loja,
  regrasBloqueio,
  funcionariosById,
}) {
  const linhas = [];
  let added = 0;
  const ordenados = ordenarFuncionarios(funcionarios.filter(pred));

  for (const f of ordenados) {
    if (added >= faltam) break;
    const fid = String(f.id);
    const dec = decisoes.get(fid);
    // Só promove quem ficou bloqueado por regra. Férias, atestado, falta,
    // folga fixa e células já marcadas nunca viram trabalho aqui.
    if (dec && dec.tipo !== 'bloqueado') continue;

    const turno = f.turno_principal ?? 'manha';
    if (turnoFiltro && turno !== turnoFiltro) continue;

    // Reavaliar A/B com escalados atuais
    const ctx = montarContexto({ funcionario: f, loja, diaCtx, turno });
    const bloq = avaliarBloqueios(regrasBloqueio, ctx, {
      escaladosHoje,
      funcionariosById,
      loja,
      diaCtx,
      candidatoId: fid,
    });
    if (bloq.bloqueado) continue;

    const lim = avaliarLimites(regrasBloqueio, ctx, estadoMes, fid, {
      escaladosHoje,
      funcionario: f,
    });
    if (lim.bloqueado) continue;

    // Promover a trabalho
    decisoes.set(fid, { tipo: 'trabalho', turno, folgaFixa: false });
    const entry = {
      funcionarioId: fid,
      turno,
      tipo: 'trabalho',
      cargo: f.cargo ?? '',
      perfil: perfilSlug(f),
    };
    escaladosHoje.push(entry);
    atualizarEstadoAposMarcacao(estadoMes, fid, diaCtx.data, 'trabalho', diaCtx.eh_domingo);
    linhas.push({
      funcionario_id: fid,
      loja_id: lojaId,
      data: diaCtx.data,
      turno,
      tipo: 'trabalho',
      horario: f.horario_padrao ?? null,
      origem: 'gerada',
      confirmada: false,
    });
    added += 1;
  }

  return { linhas, added };
}

async function persistirResultado({
  modo,
  lojaId,
  inicio,
  fim,
  escalasParaInserir,
  alertasParaInserir,
  escalasExistentes,
}) {
  const protegidas = new Set();
  for (const e of escalasExistentes) {
    const manualOuConfirmada = e.origem === 'manual' || e.confirmada === true;
    if (manualOuConfirmada) {
      protegidas.add(chaveFuncDia(e.funcionario_id, String(e.data).slice(0, 10)));
    }
  }

  const filtradas = escalasParaInserir.filter(
    (e) => !protegidas.has(chaveFuncDia(e.funcionario_id, e.data))
  );

  // Dedup por funcionario+data (completar exigir pode colidir com linha anterior)
  const porChave = new Map();
  for (const e of filtradas) {
    porChave.set(chaveFuncDia(e.funcionario_id, e.data), e);
  }
  const unicas = [...porChave.values()];

  if (modo === 'preencher_tudo') {
    const { error: errDel } = await supabase
      .from('escalas')
      .delete()
      .eq('loja_id', lojaId)
      .eq('origem', 'gerada')
      .eq('confirmada', false)
      .gte('data', inicio)
      .lte('data', fim);

    if (errDel) throw new Error(errDel.message);
  }

  let escalasInseridas = [];
  if (unicas.length > 0) {
    const { data, error } = await supabase.from('escalas').insert(unicas).select();
    if (error) throw new Error(error.message);
    escalasInseridas = data ?? [];
  }

  let alertasInseridos = [];
  if (alertasParaInserir.length > 0) {
    const { data, error } = await supabase.from('alertas').insert(alertasParaInserir).select();
    if (error) {
      throw new Error(
        `Falha ao inserir alertas: ${error.message}. ` +
          'Se faltar a coluna tipo_alerta, rode: ALTER TABLE alertas ADD COLUMN IF NOT EXISTS tipo_alerta text;'
      );
    }
    alertasInseridos = data ?? [];
  }

  return { escalasInseridas, alertasInseridos };
}

/**
 * @param {{ lojaId: string, mes: number, ano: number, modo?: 'preencher_tudo'|'completar_vazios' }} params
 */
export async function gerarEscala({ lojaId, mes, ano, modo = 'preencher_tudo' }) {
  if (!lojaId || !mes || !ano) {
    throw new Error('lojaId, mes e ano são obrigatórios');
  }
  if (!['preencher_tudo', 'completar_vazios'].includes(modo)) {
    throw new Error("modo deve ser 'preencher_tudo' ou 'completar_vazios'");
  }

  const dados = await carregarDados(lojaId, Number(mes), Number(ano));
  const {
    loja,
    funcionarios,
    feriados,
    regras,
    escalasExistentes,
    conflitosPendentes,
    feriasPorFunc,
    historico,
    parametros,
    inicio,
    fim,
  } = dados;

  const idsRegras = new Set(regras.map((r) => String(r.id)));
  const detectados = verificarConflitos(regras);
  const pendentesRelevantes = conflitosPendentes.filter(
    (c) => idsRegras.has(String(c.regra_a_id)) && idsRegras.has(String(c.regra_b_id))
  );

  if (detectados.length > 0 || pendentesRelevantes.length > 0) {
    throw new ErroGeracao('CONFLITO_REGRAS', {
      conflitos: [
        ...pendentesRelevantes,
        ...detectados.map((d) => ({ ...d, status: 'detectado' })),
      ],
    });
  }

  const funcionariosById = new Map(funcionarios.map((f) => [String(f.id), f]));

  // ---- Planejamento de folgas da semana ----
  const celulasFixas = new Map();
  for (const h of historico) {
    celulasFixas.set(chaveFuncDia(h.funcionario_id, String(h.data).slice(0, 10)), h.tipo);
  }
  for (const e of escalasExistentes) {
    // No modo completar, tudo que existe fica. No preencher_tudo, só manual/confirmada.
    const fica = modo === 'completar_vazios' || e.origem === 'manual' || e.confirmada === true;
    if (fica) celulasFixas.set(chaveFuncDia(e.funcionario_id, String(e.data).slice(0, 10)), e.tipo);
  }
  const diasLojaFechada = new Set(
    feriados
      .filter((f) =>
        (f.configuracoes ?? []).some((c) => String(c.loja_id) === String(loja.id) && c.loja_fecha === true)
      )
      .map((f) => String(f.data).slice(0, 10))
  );
  const planoFolgas = planejarFolgas({
    funcionarios,
    inicio,
    fim,
    diasLojaFechada,
    feriasPorFunc,
    celulasFixas,
    parametros,
  });

  const existentesPorChave = new Map();
  for (const e of escalasExistentes) {
    existentesPorChave.set(
      chaveFuncDia(e.funcionario_id, String(e.data).slice(0, 10)),
      e
    );
  }

  const estadoMes = {
    domingosTrabalhados: new Map(),
    streakAteOntem: new Map(),
    ultimoTipo: new Map(),
    ultimaData: new Map(),
    diasTrabalhoPorFunc: new Map(),
    folgasNaSemana: new Map(),
  };
  for (const f of funcionarios) {
    const fid = String(f.id);
    estadoMes.domingosTrabalhados.set(fid, 0);
    estadoMes.streakAteOntem.set(fid, 0);
    estadoMes.diasTrabalhoPorFunc.set(fid, []);
    estadoMes.folgasNaSemana.set(fid, new Map());
  }

  const escalasParaInserir = [];
  const alertasParaInserir = [];
  const totalDias = ultimoDiaDoMes(Number(ano), Number(mes));

  for (let d = 1; d <= totalDias; d++) {
    const diaCtx = montarContextoDia({
      ano: Number(ano),
      mes: Number(mes),
      dia: d,
      feriadosDoMes: feriados,
      loja,
    });

    if (diaCtx.lojaFechaNoFeriado) {
      for (const func of funcionarios) {
        const fid = String(func.id);
        const chave = chaveFuncDia(fid, diaCtx.data);
        const existente = existentesPorChave.get(chave);

        if (modo === 'completar_vazios' && existente) {
          atualizarEstadoAposMarcacao(
            estadoMes,
            fid,
            diaCtx.data,
            existente.tipo,
            diaCtx.eh_domingo
          );
          continue;
        }

        const tipoFechado = emFerias(feriasPorFunc.get(fid), diaCtx.data) ? 'ferias' : 'folga';
        escalasParaInserir.push({
          funcionario_id: fid,
          loja_id: lojaId,
          data: diaCtx.data,
          turno: func.turno_principal ?? null,
          tipo: tipoFechado,
          horario: null,
          origem: 'gerada',
          confirmada: false,
        });
        atualizarEstadoAposMarcacao(estadoMes, fid, diaCtx.data, tipoFechado, diaCtx.eh_domingo);
      }
      continue;
    }

    const escaladosHoje = [];
    const decisoes = new Map();
    let candidatosPotenciais = 0;
    let trabalhosGerados = 0;

    for (const func of funcionarios) {
      const fid = String(func.id);
      const chave = chaveFuncDia(fid, diaCtx.data);
      const existente = existentesPorChave.get(chave);

      if (modo === 'completar_vazios' && existente) {
        atualizarEstadoAposMarcacao(
          estadoMes,
          fid,
          diaCtx.data,
          existente.tipo,
          diaCtx.eh_domingo
        );
        if (existente.tipo === 'trabalho') {
          trabalhosGerados += 1;
          escaladosHoje.push({
            funcionarioId: fid,
            turno: existente.turno ?? func.turno_principal ?? 'manha',
            tipo: 'trabalho',
            cargo: func.cargo ?? '',
            perfil: perfilSlug(func),
          });
          decisoes.set(fid, { tipo: 'trabalho', turno: existente.turno, folgaFixa: false });
        } else {
          decisoes.set(fid, { tipo: existente.tipo, turno: existente.turno, folgaFixa: false });
        }
        continue;
      }

      const turno = func.turno_principal ?? 'manha';
      const ctx = montarContexto({ funcionario: func, loja, diaCtx, turno });

      if (emFerias(feriasPorFunc.get(fid), diaCtx.data)) {
        decisoes.set(fid, { tipo: 'ferias', turno, folgaFixa: false });
        escalasParaInserir.push({
          funcionario_id: fid,
          loja_id: lojaId,
          data: diaCtx.data,
          turno,
          tipo: 'ferias',
          horario: null,
          origem: 'gerada',
          confirmada: false,
        });
        atualizarEstadoAposMarcacao(estadoMes, fid, diaCtx.data, 'ferias', diaCtx.eh_domingo);
        continue;
      }

      const folgaFixa = planoFolgas.has(chaveFuncDia(fid, diaCtx.data));
      if (folgaFixa) {
        decisoes.set(fid, { tipo: 'folga', turno, folgaFixa: true });
        escalasParaInserir.push({
          funcionario_id: fid,
          loja_id: lojaId,
          data: diaCtx.data,
          turno,
          tipo: 'folga',
          horario: null,
          origem: 'gerada',
          confirmada: false,
        });
        atualizarEstadoAposMarcacao(estadoMes, fid, diaCtx.data, 'folga', diaCtx.eh_domingo);
        alertasParaInserir.push(...coletarAlertasRegra(regras, ctx, lojaId, fid, diaCtx.data));
        continue;
      }

      candidatosPotenciais += 1;

      // Passo A
      const bloq = avaliarBloqueios(regras, ctx, {
        escaladosHoje,
        funcionariosById,
        loja,
        diaCtx,
        candidatoId: fid,
      });
      if (bloq.bloqueado) {
        decisoes.set(fid, { tipo: 'bloqueado', turno, folgaFixa: false });
        if (bloq.alerta) alertasParaInserir.push(bloq.alerta);
        alertasParaInserir.push(...coletarAlertasRegra(regras, ctx, lojaId, fid, diaCtx.data));
        continue;
      }

      // Passo B
      const lim = avaliarLimites(regras, ctx, estadoMes, fid, { escaladosHoje, funcionario: func });
      if (lim.bloqueado) {
        decisoes.set(fid, { tipo: 'bloqueado', turno, folgaFixa: false });
        if (lim.alerta) alertasParaInserir.push(lim.alerta);
        alertasParaInserir.push(...coletarAlertasRegra(regras, ctx, lojaId, fid, diaCtx.data));
        continue;
      }

      // Passo C
      alertasParaInserir.push(...coletarAlertasRegra(regras, ctx, lojaId, fid, diaCtx.data));

      decisoes.set(fid, { tipo: 'trabalho', turno, folgaFixa: false });
      escaladosHoje.push({
        funcionarioId: fid,
        turno,
        tipo: 'trabalho',
        cargo: func.cargo ?? '',
        perfil: perfilSlug(func),
      });
      escalasParaInserir.push({
        funcionario_id: fid,
        loja_id: lojaId,
        data: diaCtx.data,
        turno,
        tipo: 'trabalho',
        horario: func.horario_padrao ?? null,
        origem: 'gerada',
        confirmada: false,
      });
      trabalhosGerados += 1;
      atualizarEstadoAposMarcacao(estadoMes, fid, diaCtx.data, 'trabalho', diaCtx.eh_domingo);
    }

    if (candidatosPotenciais > 0 && trabalhosGerados === 0) {
      throw new ErroGeracao('SEM_CANDIDATO', {
        dia: diaCtx.data,
        motivo: 'todos filtrados por regras',
      });
    }

    // Passo D — exigir
    const exig = aplicarExigir({
      regras,
      loja,
      diaCtx,
      lojaId,
      funcionarios,
      funcionariosById,
      escaladosHoje,
      decisoes,
      estadoMes,
    });
    alertasParaInserir.push(...exig.alertas);

    // Linhas promovidas pelo completar: remover folga/bloqueado prévio e inserir trabalho
    for (const linha of exig.novasLinhas) {
      const idx = escalasParaInserir.findIndex(
        (e) => e.funcionario_id === linha.funcionario_id && e.data === linha.data
      );
      if (idx >= 0) escalasParaInserir.splice(idx, 1);
      escalasParaInserir.push(linha);
    }

    // Quem continuou barrado por regra vira folga (antes ficava célula vazia)
    for (const [fid, dec] of decisoes) {
      if (dec.tipo !== 'bloqueado') continue;
      escalasParaInserir.push({
        funcionario_id: fid,
        loja_id: lojaId,
        data: diaCtx.data,
        turno: dec.turno ?? null,
        tipo: 'folga',
        horario: null,
        origem: 'gerada',
        confirmada: false,
      });
      atualizarEstadoAposMarcacao(estadoMes, fid, diaCtx.data, 'folga', diaCtx.eh_domingo);
    }
  }

  const { escalasInseridas, alertasInseridos } = await persistirResultado({
    modo,
    lojaId,
    inicio,
    fim,
    escalasParaInserir,
    alertasParaInserir,
    escalasExistentes,
  });

  return {
    escalas: escalasInseridas,
    alertas: alertasInseridos,
    resumo: {
      total_dias: totalDias,
      total_funcionarios: funcionarios.length,
      total_escalas_geradas: escalasInseridas.length,
      total_alertas: alertasInseridos.length,
      folgas_planejadas: planoFolgas.size,
      parametros,
    },
  };
}
