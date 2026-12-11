// Assistente de IA no modelo novo (/api/v2/assistente). Mesmas tabelas ia_* do antigo,
// com versao = 2 e a loja pelo código. A IA só propõe; nada é gravado sem Confirmar. Nunca publica.
import { Router } from 'express';
import { banco, q } from '../../dados/banco.js';
import { responder as responderReal } from '../../services/assistente/agente.js';
import { custoEstimado, modeloAtual } from '../../services/assistente/llm.js';
import { montarInstrucoesV2 } from '../../services/assistente/v2/conhecimento.js';
import { DEFINICOES_V2, executarFerramentaV2 } from '../../services/assistente/v2/ferramentas.js';
import { confirmarPropostaV2, descartarPropostaV2 } from '../../services/assistente/v2/confirmar.js';

const r = Router();
const MODOS = ['duvidas', 'regras', 'escala'];
const INSTRUCOES = montarInstrucoesV2();
const uuid = (v) => (/^[0-9a-f-]{36}$/i.test(String(v || '')) ? String(v) : null);
const erro = (status, msg) => Object.assign(new Error(msg), { status });

// Para os testes trocarem o modelo por um falso.
let responder = responderReal;
export function usarResponder(fn) { responder = fn || responderReal; }

async function conversaPermitida(id, usuario) {
  const db = await banco();
  const c = await q(db.from('ia_conversas').select('*').eq('id', id).eq('versao', 2).maybeSingle());
  if (!c) return null;
  const dono = c.user_id === uuid(usuario?.id);
  if ((!dono && !usuario?.isAdmin) || (c.oculta && !usuario?.isAdmin)) return null;
  return { ...c, dono };
}

// Só textos do usuário e do assistente (sem chamadas de ferramenta, contexto e anotações internas).
function paraTela(linhas) {
  const lista = [];
  let pular = false;
  for (const l of linhas) {
    const texto = (Array.isArray(l.conteudo) ? l.conteudo : []).filter((b) => b.type === 'text')
      .map((b) => b.text.replace(/^\[contexto:[^\]]*\]\n/, '')).join('\n').trim();
    if (l.papel === 'user' && texto.startsWith('[sistema]')) { pular = true; continue; }
    if (pular && l.papel === 'assistant' && texto === 'Anotado.') { pular = false; continue; }
    pular = false;
    if (texto) lista.push({ id: l.id, papel: l.papel, texto, criado_em: l.criado_em });
  }
  return lista;
}

r.post('/conversas', async (req, res, next) => {
  try {
    const db = await banco();
    const modo = MODOS.includes(req.body?.modo) ? req.body.modo : 'duvidas';
    const c = await q(db.from('ia_conversas').insert({
      versao: 2, modo, unidade_cod: req.body?.unidade ? String(req.body.unidade).slice(0, 10) : null,
      user_id: uuid(req.usuario?.id), user_nome: req.usuario?.nome ?? null,
    }).select().single());
    res.status(201).json(c);
  } catch (e) { next(e); }
});

r.get('/conversas', async (req, res, next) => {
  try {
    const db = await banco();
    let x = db.from('ia_conversas').select('id, modo, titulo, unidade_cod, user_nome, atualizado_em').eq('versao', 2).eq('oculta', false)
      .order('atualizado_em', { ascending: false }).limit(30);
    if (!req.usuario?.isAdmin) x = x.eq('user_id', uuid(req.usuario?.id));
    res.json(await q(x));
  } catch (e) { next(e); }
});

r.get('/conversas/:id', async (req, res, next) => {
  try {
    const c = await conversaPermitida(req.params.id, req.usuario);
    if (!c) throw erro(404, 'Conversa não encontrada');
    const db = await banco();
    const [linhas, propostas] = await Promise.all([
      q(db.from('ia_mensagens').select('id, papel, conteudo, criado_em').eq('conversa_id', c.id).order('id')),
      q(db.from('ia_propostas').select('*').eq('conversa_id', c.id).order('id')),
    ]);
    res.json({ conversa: c, mensagens: paraTela(linhas), propostas });
  } catch (e) { next(e); }
});

// POST /conversas/:id/mensagens { texto, contexto: { unidade, unidade_nome, semana, tela } }
r.post('/conversas/:id/mensagens', async (req, res, next) => {
  try {
    const texto = String(req.body?.texto ?? '').trim();
    if (!texto) throw erro(400, 'Escreva uma mensagem.');
    if (texto.length > 4000) throw erro(400, 'Mensagem muito longa.');
    const c = await conversaPermitida(req.params.id, req.usuario);
    if (!c) throw erro(404, 'Conversa não encontrada');
    if (!c.dono) throw erro(403, 'Esta conversa é de outra pessoa. Abra uma nova.');
    const db = await banco();
    const linhas = await q(db.from('ia_mensagens').select('papel, conteudo').eq('conversa_id', c.id).order('id'));
    const ctxTela = req.body?.contexto || {};
    const contexto = {
      unidade: ctxTela.unidade ? String(ctxTela.unidade).slice(0, 10) : c.unidade_cod, unidade_nome: ctxTela.unidade_nome ? String(ctxTela.unidade_nome).slice(0, 80) : null,
      semana: /^\d{4}-\d{2}-\d{2}$/.test(ctxTela.semana || '') ? ctxTela.semana : null, tela: ctxTela.tela ? String(ctxTela.tela).slice(0, 40) : null,
      modo: c.modo, usuario_nome: req.usuario?.nome, usuario_id: req.usuario?.id,
    };
    const { novas, texto: resposta, propostas } = await responder({
      historico: linhas.map((l) => ({ role: l.papel, content: l.conteudo })), texto, contexto, conversaId: c.id,
      instrucoes: INSTRUCOES, definicoes: DEFINICOES_V2, executar: executarFerramentaV2,
    });
    await q(db.from('ia_mensagens').insert(novas.map((n) => ({
      conversa_id: c.id, papel: n.mensagem.role, conteudo: n.mensagem.content, modelo: n.modelo ?? null, ...(n.uso ?? {}),
    }))).select('id'));
    await q(db.from('ia_conversas').update({ atualizado_em: new Date().toISOString(), ...(c.titulo ? {} : { titulo: texto.slice(0, 80) }), ...(contexto.unidade ? { unidade_cod: contexto.unidade } : {}) }).eq('id', c.id).select('id'));
    const lista = propostas.length ? await q(db.from('ia_propostas').select('*').in('id', propostas).order('id')) : [];
    const uso = novas.reduce((a, n) => { for (const k of Object.keys(a)) a[k] += n.uso?.[k] ?? 0; return a; }, { tokens_entrada: 0, tokens_saida: 0, tokens_cache_escrita: 0, tokens_cache_leitura: 0 });
    res.json({ resposta, propostas: lista, uso: { ...uso, custo_usd: custoEstimado(modeloAtual(), uso) } });
  } catch (e) {
    if (/ANTHROPIC_API_KEY|credit|billing|rate_limit|overloaded/i.test(e.message ?? '')) {
      return res.status(503).json({ error: 'O assistente está indisponível agora (chave, crédito ou limite da IA). Tente de novo em instantes.' });
    }
    next(e);
  }
});

async function anotar(conversaId, texto) {
  const db = await banco();
  await q(db.from('ia_mensagens').insert([
    { conversa_id: conversaId, papel: 'user', conteudo: [{ type: 'text', text: `[sistema] ${texto}` }] },
    { conversa_id: conversaId, papel: 'assistant', conteudo: [{ type: 'text', text: 'Anotado.' }] },
  ]).select('id'));
}

async function propostaDaConversaDono(id, usuario) {
  const db = await banco();
  const p = await q(db.from('ia_propostas').select('id, conversa_id').eq('id', id).maybeSingle());
  if (!p) return false;
  const c = await conversaPermitida(p.conversa_id, usuario);
  return !!(c && c.dono); // só quem pediu decide (a simulação grava no rascunho de quem confirma)
}

r.post('/propostas/:id/confirmar', async (req, res, next) => {
  try {
    if (!(await propostaDaConversaDono(req.params.id, req.usuario))) throw erro(404, 'Proposta não encontrada');
    const x = await confirmarPropostaV2(req.params.id, req);
    if (x.status === 200) await anotar(x.corpo.conversa_id, `O usuário CONFIRMOU a proposta ${x.corpo.proposta_id} (${x.corpo.tipo}). Resultado: ${JSON.stringify(x.corpo.resultado).slice(0, 3000)}`);
    res.status(x.status).json(x.corpo);
  } catch (e) { next(e); }
});

r.post('/propostas/:id/descartar', async (req, res, next) => {
  try {
    if (!(await propostaDaConversaDono(req.params.id, req.usuario))) throw erro(404, 'Proposta não encontrada');
    const x = await descartarPropostaV2(req.params.id, req);
    if (x.status === 200) await anotar(x.corpo.conversa_id, `O usuário DESCARTOU a proposta ${x.corpo.proposta_id}.`);
    res.status(x.status).json(x.corpo);
  } catch (e) { next(e); }
});

export default r;
