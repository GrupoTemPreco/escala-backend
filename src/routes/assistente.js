import { Router } from 'express';
import { supabase } from '../db.js';
import { responder } from '../services/assistente/agente.js';
import { confirmarProposta, descartarProposta } from '../services/assistente/confirmar.js';
import { custoEstimado, modeloAtual } from '../services/assistente/llm.js';
import { exigirAdmin } from '../middleware/auth.js';

const router = Router();
const MODOS = ['duvidas', 'regras', 'escala'];

async function q(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return data ?? [];
}

/**
 * Busca a conversa e confere o acesso: o dono sempre; admin também vê as dos outros.
 * Conversa oculta só o admin vê. Devolve null se não puder.
 */
async function conversaPermitida(id, usuario) {
  const [c] = await q(supabase.from('ia_conversas').select('*').eq('id', id));
  if (!c) return null;
  const dono = c.user_id === usuario.id;
  if (!dono && !usuario.isAdmin) return null;
  if (c.oculta && !usuario.isAdmin) return null;
  return { ...c, dono };
}

/**
 * Só o que a tela precisa: textos do usuário e do assistente.
 * Esconde chamadas de ferramenta e as anotações internas "[sistema] ..." / "Anotado.".
 */
function paraTela(linhas) {
  const lista = [];
  let pularProximoAnotado = false;
  for (const l of linhas) {
    const blocos = Array.isArray(l.conteudo) ? l.conteudo : [];
    const texto = blocos
      .filter((b) => b.type === 'text')
      .map((b) => b.text.replace(/^\[contexto:[^\]]*\]\n/, ''))
      .join('\n')
      .trim();
    if (l.papel === 'user' && texto.startsWith('[sistema]')) {
      pularProximoAnotado = true;
      continue;
    }
    if (pularProximoAnotado && l.papel === 'assistant' && texto === 'Anotado.') {
      pularProximoAnotado = false;
      continue;
    }
    pularProximoAnotado = false;
    if (texto) lista.push({ id: l.id, papel: l.papel, texto, criado_em: l.criado_em });
  }
  return lista;
}

// POST /api/assistente/conversas  { loja_id?, modo }
router.post('/conversas', async (req, res, next) => {
  try {
    const modo = MODOS.includes(req.body?.modo) ? req.body.modo : 'duvidas';
    const [c] = await q(
      supabase
        .from('ia_conversas')
        .insert([{ loja_id: req.body?.loja_id ?? null, modo, user_id: req.usuario.id, user_nome: req.usuario.nome }])
        .select()
    );
    res.status(201).json(c);
  } catch (err) {
    next(err);
  }
});

// GET /api/assistente/conversas — últimas 30 (as suas; admin vê de todos)
router.get('/conversas', async (req, res, next) => {
  try {
    let query = supabase
      .from('ia_conversas')
      .select('*')
      .eq('oculta', false)
      .order('atualizado_em', { ascending: false })
      .limit(30);
    if (!req.usuario.isAdmin) query = query.eq('user_id', req.usuario.id);
    res.json(await q(query));
  } catch (err) {
    next(err);
  }
});

// PATCH /api/assistente/conversas/:id/ocultar — só admin. Some da lista, mas continua salva no banco.
router.patch('/conversas/:id/ocultar', exigirAdmin, async (req, res, next) => {
  try {
    const [c] = await q(
      supabase
        .from('ia_conversas')
        .update({ oculta: true, oculta_por: req.usuario.id, oculta_em: new Date().toISOString() })
        .eq('id', req.params.id)
        .select('id')
    );
    if (!c) return res.status(404).json({ error: 'Conversa não encontrada' });
    res.json({ id: c.id, oculta: true });
  } catch (err) {
    next(err);
  }
});

// GET /api/assistente/conversas/:id — mensagens para a tela + propostas
router.get('/conversas/:id', async (req, res, next) => {
  try {
    const conversa = await conversaPermitida(req.params.id, req.usuario);
    if (!conversa) return res.status(404).json({ error: 'Conversa não encontrada' });
    const [linhas, propostas] = await Promise.all([
      q(supabase.from('ia_mensagens').select('id, papel, conteudo, criado_em').eq('conversa_id', req.params.id).order('id')),
      q(supabase.from('ia_propostas').select('*').eq('conversa_id', req.params.id).order('id')),
    ]);
    res.json({ conversa, mensagens: paraTela(linhas), propostas });
  } catch (err) {
    next(err);
  }
});

// POST /api/assistente/conversas/:id/mensagens  { texto, contexto: { loja_id, loja_nome, mes, ano, tela } }
router.post('/conversas/:id/mensagens', async (req, res, next) => {
  try {
    const texto = String(req.body?.texto ?? '').trim();
    if (!texto) return res.status(400).json({ error: 'Escreva uma mensagem.' });
    if (texto.length > 4000) return res.status(400).json({ error: 'Mensagem muito longa.' });

    const conversa = await conversaPermitida(req.params.id, req.usuario);
    if (!conversa) return res.status(404).json({ error: 'Conversa não encontrada' });
    if (!conversa.dono) return res.status(403).json({ error: 'Esta conversa é de outra pessoa. Abra uma nova.' });

    const linhas = await q(
      supabase.from('ia_mensagens').select('papel, conteudo').eq('conversa_id', conversa.id).order('id')
    );
    const historico = linhas.map((l) => ({ role: l.papel, content: l.conteudo }));

    const { novas, texto: resposta, propostas } = await responder({
      historico,
      texto,
      contexto: { ...(req.body?.contexto ?? {}), modo: conversa.modo, usuario_nome: req.usuario.nome },
      conversaId: conversa.id,
    });

    await q(
      supabase
        .from('ia_mensagens')
        .insert(
          novas.map((n) => ({
            conversa_id: conversa.id,
            papel: n.mensagem.role,
            conteudo: n.mensagem.content,
            modelo: n.modelo ?? null,
            ...(n.uso ?? {}),
          }))
        )
        .select('id')
    );
    await q(
      supabase
        .from('ia_conversas')
        .update({ atualizado_em: new Date().toISOString(), ...(conversa.titulo ? {} : { titulo: texto.slice(0, 80) }) })
        .eq('id', conversa.id)
        .select('id')
    );

    const listaPropostas = propostas.length
      ? await q(supabase.from('ia_propostas').select('*').in('id', propostas).order('id'))
      : [];
    const uso = novas.reduce(
      (acc, n) => {
        for (const k of Object.keys(acc)) acc[k] += n.uso?.[k] ?? 0;
        return acc;
      },
      { tokens_entrada: 0, tokens_saida: 0, tokens_cache_escrita: 0, tokens_cache_leitura: 0 }
    );
    res.json({ resposta, propostas: listaPropostas, uso: { ...uso, custo_usd: custoEstimado(modeloAtual(), uso) } });
  } catch (err) {
    if (/ANTHROPIC_API_KEY|credit|billing|rate_limit|overloaded/i.test(err.message ?? '')) {
      return res.status(503).json({ error: 'O assistente está indisponível agora (chave, crédito ou limite da IA). Tente de novo em instantes.' });
    }
    next(err);
  }
});

// Registra na conversa o que aconteceu com a proposta, para a IA saber na próxima mensagem
async function anotarDecisao(conversaId, texto) {
  await q(
    supabase
      .from('ia_mensagens')
      .insert([
        { conversa_id: conversaId, papel: 'user', conteudo: [{ type: 'text', text: `[sistema] ${texto}` }] },
        { conversa_id: conversaId, papel: 'assistant', conteudo: [{ type: 'text', text: 'Anotado.' }] },
      ])
      .select('id')
  );
}

// A proposta só pode ser decidida por quem pode ver a conversa dela
async function propostaPermitida(id, usuario) {
  const [p] = await q(supabase.from('ia_propostas').select('id, conversa_id').eq('id', id));
  if (!p) return false;
  return !!(await conversaPermitida(p.conversa_id, usuario));
}

// POST /api/assistente/propostas/:id/confirmar
router.post('/propostas/:id/confirmar', async (req, res, next) => {
  try {
    if (!(await propostaPermitida(req.params.id, req.usuario))) return res.status(404).json({ error: 'Proposta não encontrada' });
    const r = await confirmarProposta(req.params.id, req.usuario);
    if (r.status === 200) {
      await anotarDecisao(r.corpo.conversa_id, `O usuário CONFIRMOU a proposta ${r.corpo.proposta_id} (${r.corpo.tipo}). Resultado: ${JSON.stringify(r.corpo.resultado)}`);
    }
    res.status(r.status).json(r.corpo);
  } catch (err) {
    next(err);
  }
});

// POST /api/assistente/propostas/:id/descartar
router.post('/propostas/:id/descartar', async (req, res, next) => {
  try {
    if (!(await propostaPermitida(req.params.id, req.usuario))) return res.status(404).json({ error: 'Proposta não encontrada' });
    const r = await descartarProposta(req.params.id, req.usuario);
    if (r.status === 200) await anotarDecisao(r.corpo.conversa_id, `O usuário DESCARTOU a proposta ${r.corpo.proposta_id}.`);
    res.status(r.status).json(r.corpo);
  } catch (err) {
    next(err);
  }
});

// GET /api/assistente/uso?mes=&ano= — tokens e custo estimado do mês
router.get('/uso', async (req, res, next) => {
  try {
    const hoje = new Date();
    const mes = Number(req.query.mes ?? hoje.getMonth() + 1);
    const ano = Number(req.query.ano ?? hoje.getFullYear());
    const ini = new Date(ano, mes - 1, 1).toISOString();
    const fim = new Date(ano, mes, 1).toISOString();
    const linhas = await q(
      supabase
        .from('ia_mensagens')
        .select('modelo, tokens_entrada, tokens_saida, tokens_cache_escrita, tokens_cache_leitura')
        .eq('papel', 'assistant')
        .gte('criado_em', ini)
        .lt('criado_em', fim)
    );
    let custo = 0;
    const total = { chamadas: 0, tokens_entrada: 0, tokens_saida: 0, tokens_cache_escrita: 0, tokens_cache_leitura: 0 };
    for (const l of linhas) {
      if (!l.modelo) continue;
      total.chamadas += 1;
      for (const k of ['tokens_entrada', 'tokens_saida', 'tokens_cache_escrita', 'tokens_cache_leitura']) total[k] += l[k] ?? 0;
      custo += custoEstimado(l.modelo, l);
    }
    const conversas = await q(supabase.from('ia_conversas').select('id').gte('criado_em', ini).lt('criado_em', fim));
    res.json({ mes, ano, conversas: conversas.length, ...total, custo_usd: Number(custo.toFixed(4)), modelo_atual: modeloAtual() });
  } catch (err) {
    next(err);
  }
});

export default router;
