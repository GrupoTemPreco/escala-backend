// Rotas novas da Escala (modelo do sistema da Larissa). Ficam em /api/v2 até a virada,
// para não mexer nas rotas que a tela atual usa.
import { Router } from 'express';
import { z } from 'zod';
import cadastros from './cadastros.js';
import escalas from './escalas.js';
import assistente from './assistente.js';
import { banco, q } from '../../dados/banco.js';
import { registrar } from '../../dados/historico.js';
import { validar } from '../../dados/validacao.js';
import { exigirGestor } from '../../middleware/auth.js';
import { REGRAS_PADRAO } from '../../motor/index.js';
import { lotesDemanda } from '../../dados/vendas.js';

const v2 = Router();
v2.use('/', cadastros);
v2.use('/escalas', escalas);
v2.use('/assistente', assistente);

// ---------- regras da rede ----------
const minutos = z.number().int().min(0).max(24 * 60 * 7);
const esqRegras = z.object({
  maxDiariaMin: minutos, interjornadaMin: minutos, repousosSemana: z.number().int().min(0).max(7),
  maxDiasSeguidos: z.number().int().min(1).max(7), domingoJanelaSemanas: z.number().int().min(1).max(8),
  intervaloMinAposEntrada: minutos, intervaloMaxAposEntrada: minutos,
  pesos: z.object({ desejavel: z.number(), excesso: z.number(), variacao: z.number(), domingo: z.number() }).passthrough(),
}).passthrough();

v2.get('/regras', async (req, res, next) => {
  try {
    const db = await banco();
    const r = await q(db.from('config').select('*').eq('chave', 'regras').maybeSingle());
    res.json(r ? { ...r.valor, atualizadoEm: r.atualizado_em, atualizadoPor: r.atualizado_por } : { ...REGRAS_PADRAO, padrao: true });
  } catch (e) { next(e); }
});

v2.put('/regras', exigirGestor, async (req, res, next) => {
  try {
    const { justificativa, atualizadoEm, atualizadoPor, padrao, ...corpo } = req.body || {};
    const valor = validar(esqRegras, corpo);
    const db = await banco();
    const antes = await q(db.from('config').select('*').eq('chave', 'regras').maybeSingle());
    await q(db.from('config').upsert({ chave: 'regras', valor, atualizado_em: new Date().toISOString(), atualizado_por: req.usuario?.nome ?? null }, { onConflict: 'chave' }));
    await registrar(req, { entidade: 'config', registro: 'regras', acao: 'alteração de regras', antes: antes?.valor ?? null, depois: valor, justificativa });
    res.json(valor);
  } catch (e) { next(e); }
});

// ---------- histórico ----------
v2.get('/historico', async (req, res, next) => {
  try {
    const db = await banco();
    let c = db.from('historico').select('*');
    if (req.query.entidade) c = c.eq('entidade', String(req.query.entidade));
    if (req.query.registro) c = c.eq('registro', String(req.query.registro));
    const lim = Math.min(Number(req.query.limite) || 200, 1000);
    res.json(await q(c.order('quando', { ascending: false }).limit(lim)));
  } catch (e) { next(e); }
});

// Registro de ações que não gravam dados (ex.: exportação de PDF/Excel), para o histórico.
const esqLog = z.object({ entidade: z.string().min(1).max(60), registro: z.string().max(120).optional(), acao: z.string().min(1).max(300), resumo: z.any().optional(), justificativa: z.string().max(500).optional() });
v2.post('/historico', async (req, res, next) => {
  try {
    const l = validar(esqLog, req.body);
    if (!/^exporta|^impress|^download/i.test(l.acao)) return res.status(400).json({ error: 'Este registro é feito automaticamente pelo sistema.' });
    await registrar(req, l);
    res.status(201).json({ ok: true });
  } catch (e) { next(e); }
});

// ---------- vendas (base da demanda) ----------
// Recebe as linhas já lidas do relatório "Análise de Venda": [[data, hora, valor, cupons], ...]
const esqVendas = z.object({
  unidade: z.string().min(1),
  periodo: z.string().regex(/^\d{4}-\d{2}$/),
  arquivo: z.string().optional(),
  linhas: z.array(z.tuple([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.number().int().min(0).max(23), z.number(), z.number()])).min(1),
});

v2.get('/vendas', async (req, res, next) => {
  try {
    const db = await banco();
    let c = db.from('vendas_lotes').select('unidade_cod, periodo, origem, arquivo, importado_em, importado_por');
    if (req.query.unidade) c = c.eq('unidade_cod', String(req.query.unidade));
    res.json(await q(c.order('periodo')));
  } catch (e) { next(e); }
});

// Vendas que a demanda usa (todas as unidades): base de outubro/2026 + relatórios importados (venda por hora).
v2.get('/vendas/demanda', async (req, res, next) => {
  try { res.json({ lotes: await lotesDemanda(null) }); } catch (e) { next(e); }
});

// Excluir um relatório de vendas (sai do cálculo da demanda e do banco). Só admin ou responsável pelo RH.
v2.delete('/vendas/lotes/:unidade/:periodo', exigirGestor, async (req, res, next) => {
  try {
    const origem = req.query.origem === 'base' ? 'base' : 'importado';
    const db = await banco();
    const apagados = await q(db.from('vendas_lotes').delete().eq('unidade_cod', req.params.unidade).eq('periodo', req.params.periodo).eq('origem', origem).select('unidade_cod, arquivo'));
    if (!apagados?.length) return res.status(404).json({ error: 'Relatório não encontrado.' });
    await registrar(req, { entidade: 'vendas', registro: `${req.params.unidade}|${req.params.periodo}`, acao: 'relatório de vendas excluído', resumo: `${origem}${apagados[0].arquivo ? ' · ' + apagados[0].arquivo : ''}` });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Lotes com as linhas, para a tela calcular demanda e mostrar a análise de vendas.
// origem=base: a base histórica (outubro/2026); origem=importado: relatórios importados depois.
v2.get('/vendas/lotes', async (req, res, next) => {
  try {
    const db = await banco();
    let c = db.from('vendas_lotes').select('*');
    if (req.query.origem) c = c.eq('origem', String(req.query.origem));
    if (req.query.unidade) c = c.eq('unidade_cod', String(req.query.unidade));
    const ls = await q(c.order('periodo'));
    res.json(ls.map((l) => ({ id: `${l.unidade_cod}_${l.periodo}`, unidade: l.unidade_cod, periodo: l.periodo, origem: l.origem, arquivo: l.arquivo,
      linhas: l.linhas, importadoEm: l.importado_em, importadoPor: l.importado_por })));
  } catch (e) { next(e); }
});

v2.post('/vendas/importar', async (req, res, next) => {
  try {
    const v = validar(esqVendas, req.body);
    const fora = v.linhas.find((l) => !l[0].startsWith(v.periodo));
    if (fora) return res.status(400).json({ error: `A linha de ${fora[0]} está fora do período ${v.periodo}.` });
    const db = await banco();
    await q(db.from('vendas_lotes').upsert({ unidade_cod: v.unidade, periodo: v.periodo, origem: 'importado', arquivo: v.arquivo ?? null, linhas: v.linhas,
      importado_em: new Date().toISOString(), importado_por: req.usuario?.nome ?? null }, { onConflict: 'unidade_cod,periodo,origem' }));
    await registrar(req, { entidade: 'vendas', registro: `${v.unidade}|${v.periodo}`, acao: 'importação de vendas', resumo: `${v.linhas.length} linhas${v.arquivo ? ' de ' + v.arquivo : ''}` });
    res.status(201).json({ unidade: v.unidade, periodo: v.periodo, linhas: v.linhas.length });
  } catch (e) { next(e); }
});

export default v2;
