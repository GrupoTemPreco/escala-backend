// Cliente do banco usado pelas rotas novas (/api/v2).
// Em produção é o supabase-js (schema "escala"). Nos testes, trocamos por um cliente
// que fala o mesmo "dialeto" e roda as consultas num Postgres local (test/apoio/banco-local.js).
let atual = null;

export async function banco() {
  if (!atual) atual = (await import('../db.js')).supabase;
  return atual;
}

export function usarBanco(cliente) {
  atual = cliente;
}

// Executa uma consulta do supabase-js e devolve os dados, ou lança erro com mensagem limpa.
export async function q(consulta) {
  const { data, error } = await consulta;
  if (error) {
    const e = new Error(error.message || 'Erro no banco');
    e.status = error.code === '23505' ? 409 : error.code === '23503' ? 422 : 500;
    e.codigo = error.code;
    throw e;
  }
  return data;
}
