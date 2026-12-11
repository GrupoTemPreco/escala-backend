// Cliente "imitação" do supabase-js para testes: traduz o pedaço do construtor de consultas
// que as rotas usam (select/eq/in/gte/lte/order/limit/single/maybeSingle/insert/upsert/update/delete)
// em SQL e roda num Postgres local, no schema "escala". Não é usado em produção.
import pg from 'pg';

export function criarBancoLocal(connectionString) {
  const pool = new pg.Pool({ connectionString });
  // datas como texto AAAA-MM-DD (igual ao que o supabase-js devolve)
  pg.types.setTypeParser(1082, (v) => v);
  pg.types.setTypeParser(1184, (v) => new Date(v).toISOString());
  pg.types.setTypeParser(20, (v) => Number(v));

  class Consulta {
    constructor(tabela) {
      this.tabela = tabela; this.filtros = []; this.ordem = []; this.op = 'select'; this.colunas = '*';
      this.lim = null; this.modo = null; this.valores = null; this.onConflict = null; this.retornar = false;
    }
    select(c = '*') { if (this.op === 'select') this.colunas = c; else this.retornar = c; return this; }
    eq(c, v) { this.filtros.push([c, '=', v]); return this; }
    neq(c, v) { this.filtros.push([c, '<>', v]); return this; }
    gte(c, v) { this.filtros.push([c, '>=', v]); return this; }
    lte(c, v) { this.filtros.push([c, '<=', v]); return this; }
    lt(c, v) { this.filtros.push([c, '<', v]); return this; }
    in(c, v) { this.filtros.push([c, 'in', v]); return this; }
    is(c, v) { this.filtros.push([c, 'is', v]); return this; }
    order(c, o = {}) { this.ordem.push(`${c} ${o.ascending === false ? 'desc' : 'asc'}`); return this; }
    limit(n) { this.lim = n; return this; }
    range(a, b) { this.offset = a; this.lim = b - a + 1; return this; }
    single() { this.modo = 'single'; return this; }
    maybeSingle() { this.modo = 'maybe'; return this; }
    insert(v) { this.op = 'insert'; this.valores = Array.isArray(v) ? v : [v]; return this; }
    upsert(v, o = {}) { this.op = 'upsert'; this.valores = Array.isArray(v) ? v : [v]; this.onConflict = o.onConflict; return this; }
    update(v) { this.op = 'update'; this.valores = [v]; return this; }
    delete() { this.op = 'delete'; return this; }

    montarWhere(params) {
      if (!this.filtros.length) return '';
      return ' where ' + this.filtros.map(([c, op, v]) => {
        if (op === 'in') { params.push(v); return `"${c}" = any($${params.length})`; }
        if (op === 'is') return `"${c}" is ${v === null ? 'null' : v ? 'true' : 'false'}`;
        params.push(v); return `"${c}" ${op} $${params.length}`;
      }).join(' and ');
    }
    valor(v) { return v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v; }
    async executar() {
      const params = [], T = `escala."${this.tabela}"`;
      let sql;
      if (this.op === 'select') {
        sql = `select ${this.colunas === '*' ? '*' : this.colunas.split(',').map((c) => `"${c.trim()}"`).join(', ')} from ${T}` + this.montarWhere(params);
        if (this.ordem.length) sql += ' order by ' + this.ordem.join(', ');
        if (this.lim) sql += ` limit ${this.lim}`;
        if (this.offset) sql += ` offset ${this.offset}`;
      } else if (this.op === 'insert' || this.op === 'upsert') {
        const cols = [...new Set(this.valores.flatMap((l) => Object.keys(l)))];
        const linhas = this.valores.map((l) => '(' + cols.map((c) => { if (!(c in l)) return 'default'; params.push(this.valor(l[c])); return `$${params.length}`; }).join(', ') + ')');
        sql = `insert into ${T} (${cols.map((c) => `"${c}"`).join(', ')}) values ${linhas.join(', ')}`;
        if (this.op === 'upsert') {
          const ks = (this.onConflict || 'id').split(',').map((s) => s.trim());
          sql += ` on conflict (${ks.join(', ')}) do update set ` + cols.filter((c) => !ks.includes(c)).map((c) => `"${c}" = excluded."${c}"`).join(', ');
        }
        sql += ' returning *';
      } else if (this.op === 'update') {
        const sets = Object.entries(this.valores[0]).map(([c, v]) => { params.push(this.valor(v)); return `"${c}" = $${params.length}`; });
        sql = `update ${T} set ${sets.join(', ')}` + this.montarWhere(params) + ' returning *';
      } else {
        sql = `delete from ${T}` + this.montarWhere(params) + ' returning *';
      }
      try {
        const r = await pool.query(sql, params);
        let data = r.rows;
        if (this.op !== 'select' && !this.retornar && this.modo == null) data = null;
        if (this.modo === 'single') {
          if (r.rows.length !== 1) return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } };
          data = r.rows[0];
        }
        if (this.modo === 'maybe') data = r.rows[0] ?? null;
        return { data, error: null };
      } catch (e) {
        return { data: null, error: { message: e.message, code: e.code } };
      }
    }
    then(ok, falha) { return this.executar().then(ok, falha); }
  }

  return {
    from: (t) => new Consulta(t),
    rpc: async () => ({ data: null, error: { message: 'rpc não suportado no banco local' } }),
    sql: (s, p) => pool.query(s, p),
    fechar: () => pool.end(),
  };
}
