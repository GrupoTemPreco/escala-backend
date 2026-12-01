/** Valida horário no formato HH:MM (00:00–23:59). Null/undefined/'' são aceitos (sem horário). */
export const HORARIO_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function normalizarHorario(valor) {
  if (valor == null || valor === '') return null;
  if (typeof valor !== 'string' || !HORARIO_RE.test(valor.trim())) {
    const err = new Error('Horário inválido, use formato HH:MM');
    err.status = 400;
    throw err;
  }
  return valor.trim();
}

/** Horário só se aplica a trabalho; demais tipos ficam null. */
export function horarioParaTipo(tipo, horario) {
  if (tipo !== 'trabalho') return null;
  return normalizarHorario(horario);
}
