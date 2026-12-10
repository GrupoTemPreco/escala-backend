// Validação de entrada das rotas novas (formato do motor, camelCase).
// Campos desconhecidos são ignorados depois, pelo mapa (mapa.js).
import { z } from 'zod';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'horário no formato HH:MM');
const hhmmOuVazio = z.union([hhmm, z.literal('')]);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD');
const dataOuVazio = z.union([data, z.literal('')]);
const texto = z.string().max(4000);
const id = z.string().min(1).max(120).regex(/^[\w.-]+$/, 'use só letras, números, ponto, hífen ou sublinhado');
const diaSemana = z.number().int().min(0).max(6);

const turnoDia = z.object({ aberto: z.boolean().optional(), abre: hhmmOuVazio.optional(), fecha: hhmmOuVazio.optional() }).passthrough();

export const ESQUEMAS = {
  jornadas: z.object({
    id: id.optional(), nome: z.string().min(1), modelo: texto.optional(),
    diariaMin: z.number().int().positive(), semanalMin: z.number().int().positive().optional(),
    diasTrab: z.number().int().min(1).max(7), diasDesc: z.number().int().min(0).max(6),
    intervaloMin: z.number().int().min(0), entradaRef: hhmmOuVazio.optional(), saidaRef: hhmmOuVazio.optional(),
    obs: texto.optional(), ativa: z.boolean().optional(),
  }),
  funcoes: z.object({
    id: id.optional(), nome: z.string().min(1), demanda: z.enum(['balcao', 'caixa', 'fixa']),
    critica: z.boolean().optional(), descricao: texto.optional(), ordem: z.number().int().optional(),
  }).passthrough(),
  cargos: z.object({ id: id.optional(), nome: z.string().min(1), funcoesPadrao: z.array(z.string()).optional() }).passthrough(),
  unidades: z.object({
    cod: id.optional(), nome: z.string().min(1), nomeERP: texto.optional(), ativa: z.boolean().optional(),
    endereco: texto.optional(), municipio: texto.optional(), uf: z.string().max(2).optional(),
    funcionamento: z.object({ util: turnoDia.optional(), sab: turnoDia.optional(), dom: turnoDia.optional(), feriado: turnoDia.optional() }).passthrough().optional(),
    funcionamentoFonte: texto.optional(), preparoMin: z.number().int().min(0).optional(), fechamentoMin: z.number().int().min(0).optional(),
    minimos: z.record(z.any()).optional(), parametros: z.record(z.any()).optional(), regras: z.record(z.any()).optional(),
    regrasObs: texto.optional(), regrasFolga: z.array(z.object({ tipo: z.string(), pessoas: z.array(z.string()).optional() }).passthrough()).optional(),
    ordemEscala: z.array(z.string()).optional(), padrao: z.any().optional(),
    particularidades: texto.optional(), observacoes: texto.optional(), piloto: z.boolean().optional(),
  }).passthrough(),
  colaboradores: z.object({
    id: id.optional(), unidade: z.string().min(1), nome: z.string().min(1), cargo: z.string().optional(),
    funcoes: z.array(z.string()).optional(), contrato: texto.optional(), situacao: z.enum(['ativo', 'inativo']).optional(),
    jornadaId: z.string().min(1), entradaFixa: hhmmOuVazio.optional(), folgaFixa: z.array(diaSemana).optional(),
    folgaFixaOrigem: texto.optional(), domingos: z.object({ modo: z.string().optional() }).passthrough().nullable().optional(),
    disponibilidade: z.object({ dias: z.array(diaSemana).optional(), ini: hhmmOuVazio.optional(), fim: hhmmOuVazio.optional() }).optional(),
    sexo: z.enum(['', 'F', 'M']).optional(), admissao: dataOuVazio.optional(), restricoes: texto.optional(),
    observacoes: texto.optional(), origem: texto.optional(), competenciasSugeridas: z.boolean().optional(), demonstrativo: z.boolean().optional(),
  }).passthrough(),
  feriados: z.object({
    id: id.optional(), data, nome: z.string().min(1), tipo: z.enum(['nacional', 'estadual', 'municipal', 'unidade', 'comercial']),
    uf: texto.optional(), municipio: texto.optional(), unidade: texto.optional(), fonte: texto.optional(), ativo: z.boolean().optional(),
  }).passthrough().refine((f) => f.tipo !== 'unidade' || !!f.unidade, { message: 'feriado de unidade precisa da unidade', path: ['unidade'] }),
  ocorrencias: z.object({
    id: id.optional(), colaborador: z.string().min(1), tipo: z.string().min(1), inicio: data, fim: dataOuVazio.optional(),
    obs: texto.optional(), ativo: z.boolean().optional(),
  }).passthrough().refine((o) => !o.fim || o.fim >= o.inicio, { message: 'o fim não pode ser antes do início', path: ['fim'] }),
};

// Uma célula da escala: trabalho (T, com entrada e intervalo em minutos), folga (F) ou ausência (A)
const celula = z.union([
  z.object({ t: z.literal('T'), e: z.number().int().min(0).max(1440) }).passthrough(),
  z.object({ t: z.literal('F') }).passthrough(),
  z.object({ t: z.literal('A'), motivo: z.string().optional() }).passthrough(),
]);
export const itensEscala = z.record(z.array(celula).length(7));

export const rascunho = z.object({
  itens: itensEscala,
  travas: z.array(z.string().regex(/^.+\|[0-6]$/)).optional(),
  cores: z.record(z.any()).optional(),
  folgas: z.number().int().nullable().optional(),
  cfg: z.any().optional(),
}).passthrough();

export const simular = z.object({
  unidade: z.string().min(1),
  semanas: z.array(data).min(1).max(6),
  semente: z.number().int().optional(),
  manter: z.boolean().optional(),        // manter os dias travados
  pessoas: z.array(z.string()).optional(), // só estas podem mudar; as demais ficam como estão
});

export function validar(esquema, corpo) {
  const r = esquema.safeParse(corpo);
  if (r.success) return r.data;
  const e = new Error('Dados inválidos: ' + r.error.issues.map((i) => `${i.path.join('.') || 'corpo'}: ${i.message}`).join('; '));
  e.status = 400;
  throw e;
}
