// Leitura dos dados que o motor precisa, já no formato do motor.
import { banco, q } from './banco.js';
import { paraMotor } from './mapa.js';
import { core as C } from '../motor/index.js';
import { lotesDemanda } from './vendas.js';

export const idEscala = (cod, semana) => `${cod}_${semana}`;

export function ehSegunda(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && C.dow(s) === 1 && C.iso(C.parseDate(s)) === s;
}

export async function lerUnidade(cod) {
  const db = await banco();
  const r = await q(db.from('unidades').select('*').eq('cod', cod).maybeSingle());
  return r ? paraMotor('unidades', r) : null;
}

export async function lerRegrasRede() {
  const db = await banco();
  const r = await q(db.from('config').select('*').eq('chave', 'regras').maybeSingle());
  return r ? r.valor : null;
}

export async function lerEscala(id) {
  const db = await banco();
  const r = await q(db.from('escalas_semana').select('*').eq('id', id).maybeSingle());
  return r ? { ...paraMotor('escalas', r), _linha: r } : null;
}

// Tudo o que o motor precisa para uma unidade (as semanas anteriores entram à parte).
export async function lerBaseUnidade(cod) {
  const db = await banco();
  const [unidade, colabs, jornadas, funcoes, feriadosL, regrasRede] = await Promise.all([
    lerUnidade(cod),
    q(db.from('colaboradores').select('*').eq('unidade_cod', cod)),
    q(db.from('jornadas').select('*')),
    q(db.from('funcoes').select('*')),
    q(db.from('calendario_feriados').select('*')),
    lerRegrasRede(),
  ]);
  if (!unidade) return null;
  const feriados = feriadosL.map((r) => paraMotor('feriados', r));
  const colaboradores = colabs.map((r) => paraMotor('colaboradores', r));
  const ids = colaboradores.map((c) => c.id);
  const ocorrencias = ids.length
    ? (await q(db.from('ocorrencias').select('*').in('colaborador_id', ids))).map((r) => paraMotor('ocorrencias', r))
    : [];
  return {
    unidade,
    colaboradores,
    jornadas: Object.fromEntries(jornadas.map((r) => paraMotor('jornadas', r)).map((j) => [j.id, j])),
    funcoes: funcoes.map((r) => paraMotor('funcoes', r)),
    feriados,
    ocorrencias,
    regrasRede,
    // mesma fonte que a tela usa (GET /api/v2/vendas/demanda), para o back validar igual ao que a tela simulou
    lotes: await lotesDemanda([unidade], feriados),
  };
}

// As 3 semanas anteriores (semana-7, -14, -21), para rodízio de domingos e dias seguidos.
export async function lerAnteriores(cod, semana) {
  const ids = [1, 2, 3].map((k) => idEscala(cod, C.addDays(semana, -7 * k)));
  const db = await banco();
  const rs = await q(db.from('escalas_semana').select('*').in('id', ids));
  const porId = Object.fromEntries(rs.map((r) => [r.id, paraMotor('escalas', r)]));
  return ids.map((id) => porId[id] || null);
}

export async function dadosMotor(base, semana) {
  return { ...base, semana, escalasAnteriores: await lerAnteriores(base.unidade.cod, semana) };
}
