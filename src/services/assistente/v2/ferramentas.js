/**
 * Ferramentas do assistente no modelo novo (tabelas do schema escala vindas do sistema da Larissa).
 * Consultas devolvem só o necessário para a escala. Mudanças viram PROPOSTAS (cartão Confirmar/Descartar).
 */
import { banco, q } from '../../../dados/banco.js';
import { paraMotor } from '../../../dados/mapa.js';
import { lerUnidade, lerEscala, lerBaseUnidade, dadosMotor, idEscala, ehSegunda } from '../../../dados/repo.js';
import { montarContexto, avaliar, itensVigentes, core as C } from '../../../motor/index.js';

const DOW = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const TIPOS_RF = { naoJuntos: 'não folgar no mesmo dia', minPresentes: 'pelo menos N trabalhando', diaFixo: 'folga fixa nestes dias', diaProibido: 'não folgar nestes dias' };
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

async function db() { return banco(); }
async function listar(entidade, filtro) {
  const d = await db();
  let qq = d.from(entidade === 'feriados' ? 'calendario_feriados' : entidade).select('*');
  if (filtro) qq = filtro(qq);
  return (await q(qq)).map((r) => paraMotor(entidade, r));
}
async function unidadeOuErro(cod) {
  if (!cod) throw new Error('Informe a loja (código, ex.: 07).');
  const c = String(cod).trim().toUpperCase().replace(/^LOJA\s*/, '');
  const u = (await lerUnidade(c)) || (/^\d$/.test(c) ? await lerUnidade('0' + c) : null);
  if (!u) throw new Error(`Loja ${cod} não encontrada. Use consultar_lojas para ver os códigos.`);
  return u;
}
function segundaDe(data) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) throw new Error('Data inválida (use AAAA-MM-DD).');
  return C.monday(data);
}

export const DEFINICOES_V2 = [
  { name: 'consultar_lojas', description: 'Lista as lojas: código, nome, município, horário, nº de colaboradores ativos e de regras de folga.', input_schema: { type: 'object', properties: {} } },
  {
    name: 'consultar_colaboradores',
    description: 'Colaboradores de uma loja: código interno, nome, cargo, competências, jornada, folga fixa, rodízio de domingos, situação.',
    input_schema: { type: 'object', properties: { unidade: { type: 'string', description: 'código da loja, ex.: 07' }, incluir_inativos: { type: 'boolean' } }, required: ['unidade'] },
  },
  {
    name: 'consultar_regras_folga',
    description: 'Regras de folga atuais de uma loja (tipo, pessoas, dias, força, motivo, ativa).',
    input_schema: { type: 'object', properties: { unidade: { type: 'string' } }, required: ['unidade'] },
  },
  { name: 'consultar_regras_trabalhistas', description: 'Regras trabalhistas da rede usadas pelo gerador e as lojas com regras próprias.', input_schema: { type: 'object', properties: {} } },
  {
    name: 'consultar_escala',
    description: 'Escala de uma loja numa semana: versão publicada e o rascunho de quem está falando, com turnos por dia, bloqueios e alertas.',
    input_schema: { type: 'object', properties: { unidade: { type: 'string' }, semana: { type: 'string', description: 'qualquer data da semana, AAAA-MM-DD' }, qual: { type: 'string', enum: ['publicada', 'rascunho'], description: 'padrão: publicada; se não houver, o rascunho' } }, required: ['unidade', 'semana'] },
  },
  {
    name: 'consultar_ocorrencias',
    description: 'Férias, atestados, faltas, licenças e folgas compensatórias de uma loja num período (sem diagnóstico).',
    input_schema: { type: 'object', properties: { unidade: { type: 'string' }, de: { type: 'string' }, ate: { type: 'string' } }, required: ['unidade'] },
  },
  {
    name: 'consultar_feriados',
    description: 'Feriados e datas comerciais num período.',
    input_schema: { type: 'object', properties: { de: { type: 'string' }, ate: { type: 'string' } }, required: ['de', 'ate'] },
  },
  {
    name: 'propor_regras_folga',
    description: 'Cria um cartão para o usuário confirmar novas regras de folga de UMA loja. Use os códigos de colaborador de consultar_colaboradores.',
    input_schema: {
      type: 'object',
      properties: {
        unidade: { type: 'string' },
        modo: { type: 'string', enum: ['adicionar', 'substituir'], description: 'adicionar (padrão) às regras atuais, ou substituir todas' },
        regras: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              tipo: { type: 'string', enum: Object.keys(TIPOS_RF) },
              pessoas: { type: 'array', items: { type: 'string' }, description: 'códigos dos colaboradores' },
              dias: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: '0=domingo ... 6=sábado' },
              min: { type: 'integer', minimum: 1, description: 'só para minPresentes' },
              forca: { type: 'string', enum: ['obrigatoria', 'preferencia'] },
              motivo: { type: 'string' },
            },
            required: ['tipo', 'pessoas', 'forca'],
          },
        },
        resumo: { type: 'string', description: 'uma frase para o cartão, ex.: "Loja 07: Ana e Bruno não folgam no mesmo dia"' },
      },
      required: ['unidade', 'regras', 'resumo'],
    },
  },
  {
    name: 'propor_simulacao',
    description: 'Cria um cartão para gerar a escala de uma loja em 1 a 6 semanas seguidas, no RASCUNHO de quem está falando. Nunca publica.',
    input_schema: {
      type: 'object',
      properties: {
        unidade: { type: 'string' },
        semanas: { type: 'array', items: { type: 'string' }, description: 'segundas-feiras AAAA-MM-DD (outras datas viram a segunda da semana)' },
        manter_travados: { type: 'boolean', description: 'manter os dias travados no rascunho (padrão: sim)' },
        resumo: { type: 'string' },
      },
      required: ['unidade', 'semanas', 'resumo'],
    },
  },
];

async function criarProposta(conversaId, tipo, resumo, payload) {
  const d = await db();
  const p = await q(d.from('ia_propostas').insert({ conversa_id: conversaId, tipo, resumo: String(resumo).slice(0, 300), payload, status: 'pendente' }).select().single());
  return { proposta_id: p.id, status: 'aguardando o usuário confirmar no cartão' };
}

/** Confere e normaliza regras de folga (mesmas validações da tela). Devolve { regras } ou { erro }. */
export function validarRegrasFolga(regras, ativos) {
  const ids = new Set(ativos.map((c) => c.id));
  const porNome = new Map(ativos.map((c) => [c.nome.trim().toLowerCase(), c.id]));
  const erros = [], saida = [];
  (regras || []).forEach((r, n) => {
    const pessoas = [...new Set((r.pessoas || []).map((p) => (ids.has(p) ? p : porNome.get(String(p).trim().toLowerCase()) || p)))];
    const fora = pessoas.filter((p) => !ids.has(p));
    if (!TIPOS_RF[r.tipo]) erros.push(`Regra ${n + 1}: tipo inválido.`);
    if (fora.length) erros.push(`Regra ${n + 1}: não são colaboradores ativos desta loja: ${fora.join(', ')}.`);
    const minP = r.tipo === 'naoJuntos' || r.tipo === 'minPresentes' ? 2 : 1;
    if (pessoas.length < minP) erros.push(`Regra ${n + 1}: precisa de pelo menos ${minP} colaborador(es).`);
    const dias = [...new Set((r.dias || []).map(Number).filter((k) => k >= 0 && k <= 6))];
    if ((r.tipo === 'diaFixo' || r.tipo === 'diaProibido') && !dias.length) erros.push(`Regra ${n + 1}: informe os dias.`);
    const reg = { id: `rf-ia-${Date.now().toString(36)}${n}`, tipo: r.tipo, forca: r.forca === 'preferencia' ? 'preferencia' : 'obrigatoria', pessoas, dias, motivo: String(r.motivo || '').trim().slice(0, 200), ativo: true };
    if (r.tipo === 'minPresentes') {
      reg.min = Math.max(1, Number(r.min) || 1);
      if (reg.min > pessoas.length) erros.push(`Regra ${n + 1}: o mínimo (${reg.min}) é maior que o número de pessoas.`);
    }
    saida.push(reg);
  });
  if (!saida.length) erros.push('Nenhuma regra informada.');
  return erros.length ? { erro: erros.join(' ') } : { regras: saida };
}

export function descreverRegra(r, nomes) {
  const ps = (r.pessoas || []).map((id) => nomes[id] || id).join(', ');
  const ds = (r.dias || []).length ? ` (${r.dias.map((k) => DOW[k]).join(', ')})` : '';
  const t = r.tipo === 'minPresentes' ? `pelo menos ${r.min} trabalhando entre` : TIPOS_RF[r.tipo] + ':';
  return `${t} ${ps}${ds} · ${r.forca === 'preferencia' ? 'preferência' : 'obrigatória'}${r.ativo === false ? ' · inativa' : ''}`;
}

function turnoTexto(x, jor) {
  if (!x) return '—';
  if (x.t === 'F') return 'folga';
  if (x.t === 'A') return x.motivo ? `ausente (${x.motivo})` : 'ausente';
  const fim = C.fimTurno ? C.fimTurno(x, jor) : null;
  return `${hhmm(x.e)}${fim != null ? '-' + hhmm(fim) : ''}`;
}

const EXECUTORES = {
  async consultar_lojas() {
    const [us, cols] = await Promise.all([listar('unidades'), listar('colaboradores')]);
    return us.filter((u) => u.ativa !== false).sort((a, b) => a.cod.localeCompare(b.cod)).map((u) => {
      const f = u.funcionamento || {};
      const h = (t) => (f[t] && f[t].aberto !== false && f[t].abre ? `${f[t].abre}-${f[t].fecha}` : 'fechada');
      return { codigo: u.cod, nome: u.nome, municipio: u.municipio || 'não informado', horario: `seg-sex ${h('util')}, sáb ${h('sab')}, dom ${h('dom')}`, colaboradores_ativos: cols.filter((c) => c.unidade === u.cod && c.situacao !== 'inativo').length, regras_de_folga: (u.regrasFolga || []).length };
    });
  },

  async consultar_colaboradores({ unidade, incluir_inativos }) {
    const u = await unidadeOuErro(unidade);
    const [cols, cargos, funcoes, jornadas] = await Promise.all([listar('colaboradores', (x) => x.eq('unidade_cod', u.cod)), listar('cargos'), listar('funcoes'), listar('jornadas')]);
    const nm = (l, id) => (l.find((x) => x.id === id) || {}).nome || id;
    return {
      loja: `${u.cod} (${u.nome})`,
      colaboradores: cols.filter((c) => incluir_inativos || c.situacao !== 'inativo').sort((a, b) => a.nome.localeCompare(b.nome)).map((c) => ({
        codigo: c.id, nome: c.nome, cargo: nm(cargos, c.cargo), competencias: (c.funcoes || []).map((f) => nm(funcoes, f)), jornada: nm(jornadas, c.jornadaId),
        folga_fixa: (c.folgaFixa || []).map((k) => DOW[k]), domingos: c.domingos ? (c.domingos.modo === 'todos' ? 'folga todos' : `folga 1 a cada ${c.domingos.cada} semanas`) : 'sistema escolhe',
        entrada_fixa: c.entradaFixa || null, situacao: c.situacao || 'ativo',
      })),
    };
  },

  async consultar_regras_folga({ unidade }) {
    const u = await unidadeOuErro(unidade);
    const cols = await listar('colaboradores', (x) => x.eq('unidade_cod', u.cod));
    const nomes = Object.fromEntries(cols.map((c) => [c.id, c.nome]));
    return { loja: `${u.cod} (${u.nome})`, regras: (u.regrasFolga || []).map((r, i) => ({ n: i + 1, descricao: descreverRegra(r, nomes), motivo: r.motivo || '' })) };
  },

  async consultar_regras_trabalhistas() {
    const d = await db();
    const cfg = await q(d.from('config').select('valor').eq('chave', 'regras').maybeSingle());
    const us = (await listar('unidades')).filter((u) => u.regras && Object.keys(u.regras).length);
    return { rede: cfg?.valor || {}, lojas_com_regras_proprias: us.map((u) => ({ loja: u.cod, regras: u.regras })) };
  },

  async consultar_escala({ unidade, semana, qual }, { contexto }) {
    const u = await unidadeOuErro(unidade);
    const s = segundaDe(semana), id = idEscala(u.cod, s);
    const escala = await lerEscala(id);
    const d = await db();
    const dono = contexto?.usuario_id ? String(contexto.usuario_id) : null;
    const rasc = dono ? await q(d.from('rascunhos').select('itens, resumo, atualizado_em').eq('escala_id', id).eq('dono', dono).maybeSingle()) : null;
    const pub = escala?.versoes ? itensVigentes(escala) : null;
    const usar = qual === 'rascunho' ? (rasc?.itens ? 'rascunho' : null) : pub ? 'publicada' : rasc?.itens ? 'rascunho' : null;
    const info = { loja: `${u.cod} (${u.nome})`, semana: `${s} a ${C.addDays(s, 6)}`, versoes_publicadas: escala?.versoes || 0, tem_meu_rascunho: !!rasc?.itens };
    if (!usar) return { ...info, mostrando: 'nenhuma', aviso: 'Não há escala publicada nem rascunho seu nesta semana.' };
    const itens = usar === 'publicada' ? pub : rasc.itens;
    const base = await lerBaseUnidade(u.cod);
    const ctx = montarContexto(await dadosMotor(base, s));
    const rel = avaliar(ctx, itens);
    const est = C.estadoDeEscala(ctx, itens);
    return {
      ...info, mostrando: usar,
      pessoas: ctx.pessoas.map((p, pi) => ({ nome: p.nome, dias: est[pi].map((x, k) => `${C.SEMANA[k]} ${turnoTexto(x, p.jor)}`) })),
      resumo: { horas_planejadas: rel.resumo.horasPlanejadas, bloqueios: rel.alertas.filter((a) => a.nivel === 'bloqueio').length, alertas: rel.alertas.filter((a) => a.nivel === 'alerta').length, falta_minimos_h: rel.resumo.faltaIndH, falta_demanda_h: rel.resumo.faltaDesH },
      principais: rel.alertas.filter((a) => a.nivel !== 'info').slice(0, 15).map((a) => `${a.nivel}: ${a.msg}`),
    };
  },

  async consultar_ocorrencias({ unidade, de, ate }) {
    const u = await unidadeOuErro(unidade);
    const cols = await listar('colaboradores', (x) => x.eq('unidade_cod', u.cod));
    const nomes = Object.fromEntries(cols.map((c) => [c.id, c.nome]));
    const ocs = cols.length ? await listar('ocorrencias', (x) => x.in('colaborador_id', cols.map((c) => c.id))) : [];
    const ini = de || C.iso(new Date()), fim = ate || C.addDays(ini, 60);
    return ocs.filter((o) => o.ativo !== false && o.inicio <= fim && (o.fim || o.inicio) >= ini).sort((a, b) => a.inicio.localeCompare(b.inicio))
      .map((o) => ({ pessoa: nomes[o.colaborador] || o.colaborador, tipo: o.tipo, de: o.inicio, ate: o.fim || o.inicio }));
  },

  async consultar_feriados({ de, ate }) {
    const fs = await listar('feriados');
    return fs.filter((f) => f.ativo !== false && f.data >= de && f.data <= ate).sort((a, b) => a.data.localeCompare(b.data))
      .map((f) => ({ data: f.data, nome: f.nome, tipo: f.tipo, onde: f.tipo === 'municipal' ? f.municipio : f.tipo === 'estadual' ? f.uf : f.tipo === 'unidade' ? `loja ${f.unidade}` : 'todas' }));
  },

  async propor_regras_folga(e, { conversaId }) {
    const u = await unidadeOuErro(e.unidade);
    const cols = (await listar('colaboradores', (x) => x.eq('unidade_cod', u.cod))).filter((c) => c.situacao !== 'inativo');
    const v = validarRegrasFolga(e.regras, cols);
    if (v.erro) return { erro: v.erro };
    const nomes = Object.fromEntries(cols.map((c) => [c.id, c.nome]));
    const modo = e.modo === 'substituir' ? 'substituir' : 'adicionar';
    const atuais = u.regrasFolga || [];
    return criarProposta(conversaId, 'regras_folga', e.resumo, {
      unidade: u.cod, modo, regras: v.regras,
      descricao: v.regras.map((r) => descreverRegra(r, nomes)),
      substitui: modo === 'substituir' ? atuais.map((r) => descreverRegra(r, nomes)) : [],
    });
  },

  async propor_simulacao(e, { conversaId }) {
    const u = await unidadeOuErro(e.unidade);
    const semanas = [...new Set((e.semanas || []).map(segundaDe))].sort();
    if (!semanas.length) return { erro: 'Informe ao menos uma semana.' };
    if (semanas.length > 6) return { erro: 'No máximo 6 semanas por vez.' };
    if (semanas.some((s) => !ehSegunda(s))) return { erro: 'Semana inválida.' };
    for (let i = 1; i < semanas.length; i++) if (C.addDays(semanas[i - 1], 7) !== semanas[i]) return { erro: 'As semanas precisam ser seguidas (sem pular semana).' };
    return criarProposta(conversaId, 'simular', e.resumo, { unidade: u.cod, semanas, manter: e.manter_travados !== false });
  },
};

export async function executarFerramentaV2(nome, entrada, ctx) {
  const fn = EXECUTORES[nome];
  if (!fn) return { erro: `Ferramenta desconhecida: ${nome}` };
  try {
    return await fn(entrada ?? {}, ctx);
  } catch (err) {
    return { erro: err.message ?? String(err) };
  }
}
