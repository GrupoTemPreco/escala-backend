// Vendas para a demanda: volume de cada dia vindo do ERP (view escala.vendas_diarias_erp)
// distribuído pelas horas com o formato da base de outubro/2026 (por loja e tipo de dia).
// Onde existe venda por hora de verdade (base de outubro ou relatório importado), ela vale no lugar da estimada.
import { banco, q } from './banco.js';
import { core as C, mesclarLotes } from '../motor/index.js';

export const SEMANAS_ERP = 12;

const conv = (l) => ({ unidade: l.unidade_cod, periodo: l.periodo, arquivo: l.arquivo, origem: l.origem, linhas: l.linhas });

async function lerTudo(consulta) {
  const out = [];
  for (let de = 0; ; de += 1000) {
    const parte = await q(consulta().range(de, de + 999));
    out.push(...parte);
    if (parte.length < 1000) return out;
  }
}

// Formato por hora de cada tipo de dia, a partir das linhas reais (cupons e valor).
function formatoPorHora(linhas, unidade, feriados) {
  const f = {};
  for (const [d, h, v, n] of linhas) {
    const t = C.tipoDia(d, unidade, feriados);
    const g = (f[t] = f[t] || { c: new Array(24).fill(0), v: new Array(24).fill(0), tc: 0, tv: 0 });
    g.c[h] += n; g.v[h] += v; g.tc += n; g.tv += v;
  }
  if (!f.feriado && f.dom) f.feriado = f.dom;
  return f;
}

/**
 * Lotes de vendas para a demanda de uma ou de todas as unidades.
 * unidades: lista de objetos de unidade (formato do motor); feriados: lista do motor.
 */
export async function lotesDemanda(unidades, feriados, { hoje = C.iso(new Date()), semanas = SEMANAS_ERP } = {}) {
  const db = await banco();
  const cods = unidades.map((u) => u.cod);
  const desde = C.addDays(hoje, -7 * semanas);
  const [reais, diarios] = await Promise.all([
    q(db.from('vendas_lotes').select('*').in('unidade_cod', cods)),
    lerTudo(() => db.from('vendas_diarias_erp').select('unidade_cod, data, cupons, valor').in('unidade_cod', cods).gte('data', desde).lt('data', hoje).order('unidade_cod').order('data')),
  ]);
  const base = reais.filter((l) => l.origem === 'base').map(conv);
  const importados = reais.filter((l) => l.origem !== 'base').map(conv);
  const estimados = [];
  for (const un of unidades) {
    const reaisUn = [...base, ...importados].filter((l) => l.unidade === un.cod).flatMap((l) => l.linhas);
    const formato = formatoPorHora(reaisUn, un, feriados);
    const porMes = {};
    for (const d of diarios.filter((x) => x.unidade_cod === un.cod)) {
      const g = formato[C.tipoDia(d.data, un, feriados)] || formato.util;
      if (!g || !g.tc) continue;
      const linhas = (porMes[d.data.slice(0, 7)] = porMes[d.data.slice(0, 7)] || []);
      for (let h = 0; h < 24; h++) {
        if (!g.c[h] && !g.v[h]) continue;
        linhas.push([d.data, h, Math.round(Number(d.valor) * (g.tv ? g.v[h] / g.tv : 0) * 100) / 100, Math.round(Number(d.cupons) * (g.c[h] / g.tc) * 100) / 100]);
      }
    }
    for (const [periodo, linhas] of Object.entries(porMes)) estimados.push({ unidade: un.cod, periodo, origem: 'erp', arquivo: 'ERP (volume diário) × formato por hora da base', linhas });
  }
  // estimados primeiro; a venda por hora real do mesmo mês substitui a estimada
  return mesclarLotes(estimados, [...base, ...importados]);
}
