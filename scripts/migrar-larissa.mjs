// Migração dos dados do sistema da Larissa para o schema "escala".
// Lê a pasta do banco exportado (zip de exportação descompactado) e o vendas-base.json,
// confere tudo e gera um arquivo SQL (upsert pelo id: pode rodar quantas vezes precisar).
//
// Uso:
//   node scripts/migrar-larissa.mjs <pasta do banco> <vendas-base.json> <saida.sql> [--com-teste]
//
// --com-teste inclui a unidade 003 (loja de teste com colaboradores fictícios). Sem ele, fica de fora.
// Os dados ficam fora do repositório (têm dados pessoais).
import fs from 'node:fs';
import path from 'node:path';
import { paraLinha, TABELAS } from '../src/dados/mapa.js';

const [pastaBanco, arqVendas, saida, ...flags] = process.argv.slice(2);
if (!pastaBanco || !arqVendas || !saida) {
  console.log('Uso: node scripts/migrar-larissa.mjs <pasta do banco> <vendas-base.json> <saida.sql> [--com-teste]');
  process.exit(1);
}
const comTeste = flags.includes('--com-teste');
const UNIDADES_TESTE = new Set(['003']);

const ler = (f) => JSON.parse(fs.readFileSync(path.join(pastaBanco, f + '.json'), 'utf8'));
const docs = (f) => ler(f).documentos.map((x) => ({ id: x.id, ...x.data, _versoes: x.versoes }));
const manifesto = ler('manifesto');
const problemas = [];

// ---------- conferência com o manifesto ----------
const contagemArq = {};
for (const c of Object.keys(manifesto.contagem)) {
  if (c === 'config/regras') contagemArq[c] = ler('config_regras').existe ? 1 : 0;
  else if (c === 'escalas/*/versoes') contagemArq[c] = ler('escalas').documentos.reduce((s, e) => s + (e.versoes || []).length, 0);
  else contagemArq[c] = ler(c).documentos.length;
  if (contagemArq[c] !== manifesto.contagem[c]) problemas.push(`${c}: manifesto ${manifesto.contagem[c]}, arquivo ${contagemArq[c]}`);
}

// ---------- dados ----------
const fora = (cod) => !comTeste && UNIDADES_TESTE.has(cod);
const jornadas = docs('jornadas');
const funcoes = docs('funcoes');
const cargos = docs('cargos');
const unidades = docs('unidades').filter((u) => !fora(u.id)).map((u) => ({ ...u, cod: u.cod || u.id }));
const codsUn = new Set(unidades.map((u) => u.cod));
const colaboradores = docs('colaboradores').filter((c) => !fora(c.unidade));
const idsCol = new Set(colaboradores.map((c) => c.id));
const feriados = docs('feriados').filter((f) => !f.unidade || codsUn.has(f.unidade));
const ocorrencias = docs('ocorrencias').filter((o) => idsCol.has(o.colaborador));
const escalas = docs('escalas').filter((e) => codsUn.has(e.unidade));
const historico = docs('historico');
const regras = ler('config_regras').data;
const vendas = JSON.parse(fs.readFileSync(arqVendas, 'utf8'));
const lotes = (vendas.lotes || []).filter((l) => codsUn.has(l.unidade));

// ---------- conferência de referências ----------
const idsJor = new Set(jornadas.map((j) => j.id)), idsCargo = new Set(cargos.map((c) => c.id));
for (const c of colaboradores) {
  if (!codsUn.has(c.unidade)) problemas.push(`colaborador ${c.id}: unidade ${c.unidade} não existe`);
  if (c.jornadaId && !idsJor.has(c.jornadaId)) problemas.push(`colaborador ${c.id}: jornada ${c.jornadaId} não existe`);
  if (c.cargo && !idsCargo.has(c.cargo)) problemas.push(`colaborador ${c.id}: cargo ${c.cargo} não existe`);
}
for (const e of escalas) if (e.id !== `${e.unidade}_${e.semana}`) problemas.push(`escala ${e.id}: id não bate com unidade/semana`);

// ---------- SQL ----------
const lit = (v) => {
  if (v === undefined) return 'default'; // coluna ausente nesta linha: usa o padrão da tabela
  if (v === null) return 'null';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'object') return `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
  return `'${String(v).replace(/'/g, "''")}'`;
};
const out = [];
function upsert(tabela, chave, linhas) {
  if (!linhas.length) return;
  const cols = [...new Set(linhas.flatMap((l) => Object.keys(l)))];
  const ks = Array.isArray(chave) ? chave : [chave];
  const atualiza = cols.filter((c) => !ks.includes(c)).map((c) => `${c} = excluded.${c}`).join(', ');
  const tam = tabela === 'historico' ? 50 : 200;
  for (let i = 0; i < linhas.length; i += tam) {
    const bloco = linhas.slice(i, i + tam);
    out.push(`insert into escala.${tabela} (${cols.join(', ')}) values\n` +
      bloco.map((l) => '(' + cols.map((c) => lit(l[c])).join(', ') + ')').join(',\n') +
      `\non conflict (${ks.join(', ')}) do update set ${atualiza};`);
  }
}
const comAutor = (nome, obj) => ({ ...paraLinha(nome, obj), atualizado_em: obj.atualizadoEm || null, atualizado_por: obj.atualizadoPor || null });
const semNulo = (l) => Object.fromEntries(Object.entries(l).filter(([k, v]) => !(k === 'atualizado_em' && v === null)));

out.push('begin;');
upsert('jornadas', 'id', jornadas.map((x) => semNulo(comAutor('jornadas', x))));
upsert('funcoes', 'id', funcoes.map((x) => semNulo(comAutor('funcoes', x))));
upsert('cargos', 'id', cargos.map((x) => semNulo(comAutor('cargos', x))));
// a unidade é ligada a public.empresas pelo código, dentro do próprio banco
upsert('unidades', 'cod', unidades.map((x) => semNulo(comAutor('unidades', x))));
out.push(`update escala.unidades u set empresa_id = e.id from public.empresas e where e.company_code = u.cod and u.empresa_id is distinct from e.id;`);
// nome da loja: vale o do cadastro central (public.empresas); só quem não está lá fica com o nome do sistema dela
out.push(`update escala.unidades u set nome = e.name from public.empresas e where u.empresa_id = e.id and u.nome is distinct from e.name;`);
upsert('colaboradores', 'id', colaboradores.map((x) => semNulo(comAutor('colaboradores', x))));
upsert('calendario_feriados', 'id', feriados.map((x) => semNulo(comAutor('feriados', x))));
upsert('ocorrencias', 'id', ocorrencias.map((x) => semNulo(comAutor('ocorrencias', x))));
upsert('escalas_semana', 'id', escalas.map((x) => semNulo(comAutor('escalas', x))));
upsert('escalas_semana_versoes', TABELAS.versoes.chave,
  escalas.flatMap((e) => (e._versoes || []).map((v) => paraLinha('versoes', { ...v.data, escalaId: e.id }))));
upsert('vendas_lotes', ['unidade_cod', 'periodo', 'origem'], lotes.map((l) => ({
  unidade_cod: l.unidade, periodo: l.periodo, origem: 'base', arquivo: l.arquivo || null, linhas: l.linhas, importado_por: 'migração sistema da Larissa',
})));
const { atualizadoEm, atualizadoPor, ...valorRegras } = regras;
upsert('config', 'chave', [{ chave: 'regras', valor: valorRegras, atualizado_em: atualizadoEm || null, atualizado_por: atualizadoPor || null }].map(semNulo));
upsert('historico', 'id', historico.map((h) => ({
  id: h.id, quando: h.quando, entidade: h.entidade, registro: h.registro ?? null, acao: h.acao,
  antes: h.antes == null ? null : String(h.antes), depois: h.depois == null ? null : String(h.depois),
  justificativa: h.justificativa || null, resumo: h.resumo == null ? null : typeof h.resumo === 'string' ? h.resumo : JSON.stringify(h.resumo),
  usuario_nome: h.quem || 'Sistema da Larissa', uid_antigo: h.uid || null,
})));
// rascunhos vão para escala.rascunhos (um por pessoa; os do sistema dela ficam com o dono 'sistema-antigo')
out.push(`insert into escala.rascunhos (escala_id, dono, dono_nome, itens, travas, cores, folgas, cfg, origem, resumo, base_versao, atualizado_em)
select id, 'sistema-antigo', 'Sistema da Larissa', rascunho->'itens', coalesce(rascunho->'travas', '[]'), coalesce(rascunho->'cores', '{}'),
       (rascunho->>'folgas')::integer, rascunho->'cfg', coalesce(rascunho->>'origem', 'sistema antigo'), rascunho->'resumo', versoes,
       coalesce((rascunho->>'em')::timestamptz, now())
from escala.escalas_semana where rascunho is not null and rascunho ? 'itens'
on conflict (escala_id, dono) do update set itens = excluded.itens, travas = excluded.travas, cores = excluded.cores, folgas = excluded.folgas,
  cfg = excluded.cfg, origem = excluded.origem, resumo = excluded.resumo, base_versao = excluded.base_versao, atualizado_em = excluded.atualizado_em;`);
out.push(`update escala.escalas_semana set rascunho = null where rascunho is not null;`);
out.push('commit;');
fs.writeFileSync(saida, out.join('\n\n') + '\n');

// ---------- resumo ----------
const esperado = {
  jornadas: jornadas.length, funcoes: funcoes.length, cargos: cargos.length, unidades: unidades.length,
  colaboradores: colaboradores.length, calendario_feriados: feriados.length, ocorrencias: ocorrencias.length,
  escalas_semana: escalas.length, escalas_semana_versoes: escalas.reduce((s, e) => s + (e._versoes || []).length, 0),
  vendas_lotes: lotes.length, config: 1, historico: historico.length,
};
fs.writeFileSync(saida.replace(/\.sql$/, '') + '.esperado.json', JSON.stringify(esperado, null, 2));
console.log(`Manifesto (${manifesto.exportadoEm}): ${manifesto.totalDocumentos} documentos.`);
console.log(comTeste ? 'Unidade de teste 003 INCLUÍDA.' : 'Unidade de teste 003 fora (use --com-teste para incluir).');
console.log('Linhas por tabela:', esperado);
console.log(problemas.length ? 'PROBLEMAS:\n- ' + problemas.join('\n- ') : 'Nenhum problema de referência encontrado.');
console.log(`SQL gravado em ${saida} (${(fs.statSync(saida).size / 1024).toFixed(0)} KB).`);
