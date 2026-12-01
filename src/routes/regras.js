import { Router } from 'express';
import { supabase } from '../db.js';
import { verificarConflitos } from '../services/regrasEngine.js';

const router = Router();

// GET /api/regras?loja_id=1
router.get('/', async (req, res) => {
  let query = supabase.from('regras').select('*').order('prioridade', { ascending: false });

  if (req.query.loja_id) {
    // regras da loja específica + regras globais (loja_id null)
    query = query.or(`loja_id.eq.${req.query.loja_id},loja_id.is.null`);
  }

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// POST /api/regras
// condicao e acao chegam como objeto (jsonb) prontos do construtor SE/ENTÃO do front
router.post('/', async (req, res) => {
  const { loja_id, tipo, nome, condicao, acao, prioridade, ativo } = req.body;

  if (!tipo || !nome || !condicao || !acao) {
    return res.status(400).json({ error: 'tipo, nome, condicao e acao são obrigatórios' });
  }

  const { data, error } = await supabase
    .from('regras')
    .insert([{
      loja_id: loja_id === 'todas' ? null : loja_id,
      tipo, nome, condicao, acao,
      prioridade: prioridade ?? 0,
      ativo: ativo ?? true,
      criado_por: req.usuario?.id ?? null,
      criado_por_nome: req.usuario?.nome ?? null,
    }])
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

// POST /api/regras/verificar-conflitos?loja_id=
// Roda a heurística estrutural, persiste conflitos novos como pendentes e devolve a lista.
router.post('/verificar-conflitos', async (req, res) => {
  const lojaId = req.query.loja_id;
  if (!lojaId) {
    return res.status(400).json({ error: 'loja_id é obrigatório' });
  }

  const { data: regras, error: erroRegras } = await supabase
    .from('regras')
    .select('*')
    .eq('ativo', true)
    .or(`loja_id.eq.${lojaId},loja_id.is.null`)
    .order('prioridade', { ascending: false });

  if (erroRegras) return res.status(500).json({ error: erroRegras.message });

  const idsRegras = new Set((regras ?? []).map((r) => String(r.id)));
  const detectados = verificarConflitos(regras ?? []);

  const { data: pendentes, error: erroPendentes } = await supabase
    .from('regras_conflitos')
    .select('*, regra_a:regra_a_id(*), regra_b:regra_b_id(*)')
    .eq('status', 'pendente')
    .order('criado_em', { ascending: false });

  if (erroPendentes) return res.status(500).json({ error: erroPendentes.message });

  const pendentesDaLoja = (pendentes ?? []).filter(
    (c) => idsRegras.has(String(c.regra_a_id)) && idsRegras.has(String(c.regra_b_id))
  );

  const paresPendentes = new Set(
    pendentesDaLoja.map((c) => {
      const a = String(c.regra_a_id);
      const b = String(c.regra_b_id);
      return a < b ? `${a}|${b}` : `${b}|${a}`;
    })
  );

  const novos = detectados.filter((c) => {
    const chave = `${c.regra_a_id}|${c.regra_b_id}`;
    return !paresPendentes.has(chave);
  });

  let inseridos = [];
  if (novos.length > 0) {
    const { data: criados, error: erroInsert } = await supabase
      .from('regras_conflitos')
      .insert(
        novos.map((c) => ({
          regra_a_id: c.regra_a_id,
          regra_b_id: c.regra_b_id,
          descricao_conflito: c.descricao_conflito,
          status: 'pendente',
        }))
      )
      .select('*, regra_a:regra_a_id(*), regra_b:regra_b_id(*)');

    if (erroInsert) return res.status(500).json({ error: erroInsert.message });
    inseridos = criados ?? [];
  }

  res.json([...inseridos, ...pendentesDaLoja]);
});

// PUT /api/regras/:id
router.put('/:id', async (req, res) => {
  const { loja_id, tipo, nome, condicao, acao, prioridade, ativo } = req.body;

  const { data, error } = await supabase
    .from('regras')
    .update({
      loja_id: loja_id === 'todas' ? null : loja_id,
      tipo, nome, condicao, acao, prioridade, ativo,
      atualizado_em: new Date().toISOString(),
    })
    .eq('id', req.params.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// DELETE /api/regras/:id
router.delete('/:id', async (req, res) => {
  const { error } = await supabase.from('regras').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).send();
});

// --- Conflitos entre regras ---

// GET /api/regras/conflitos/listar?status=pendente
router.get('/conflitos/listar', async (req, res) => {
  let query = supabase
    .from('regras_conflitos')
    .select('*, regra_a:regra_a_id(*), regra_b:regra_b_id(*)')
    .order('criado_em', { ascending: false });

  if (req.query.status) {
    query = query.eq('status', req.query.status);
  }

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// PUT /api/regras/conflitos/:id/resolver
// resolucao: 'editar_regra' | 'manter_desconsiderando_uma'
// regra_desconsiderada_id: obrigatório se resolucao = 'manter_desconsiderando_uma'
router.put('/conflitos/:id/resolver', async (req, res) => {
  const { resolucao, regra_desconsiderada_id } = req.body;

  if (!['editar_regra', 'manter_desconsiderando_uma'].includes(resolucao)) {
    return res.status(400).json({ error: 'resolucao inválida' });
  }

  const { data, error } = await supabase
    .from('regras_conflitos')
    .update({
      status: 'resolvido',
      resolucao,
      regra_desconsiderada_id: regra_desconsiderada_id ?? null,
      resolvido_em: new Date().toISOString(),
    })
    .eq('id', req.params.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

export default router;
