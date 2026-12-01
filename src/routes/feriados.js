import { Router } from 'express';
import { supabase } from '../db.js';

const router = Router();

// GET /api/feriados?ano=2026
// Retorna feriados já com a configuração por loja "achatada" num campo configuracoes[]
router.get('/', async (req, res) => {
  let query = supabase
    .from('feriados')
    .select('*, configuracoes:feriados_configuracao_loja(*)')
    .order('data');

  if (req.query.ano) {
    query = query
      .gte('data', `${req.query.ano}-01-01`)
      .lte('data', `${req.query.ano}-12-31`);
  }

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// POST /api/feriados  (usado tanto pela base padrão quanto pra "Adicionar Feriado" manual)
router.post('/', async (req, res) => {
  const { data: reqData, nome, tipo, estado, recorrente, personalizado } = req.body;

  if (!reqData || !nome) {
    return res.status(400).json({ error: 'data e nome são obrigatórios' });
  }

  const { data, error } = await supabase
    .from('feriados')
    .insert([{
      data: reqData, nome, tipo, estado,
      recorrente: recorrente ?? false,
      personalizado: personalizado ?? true,
    }])
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

// PUT /api/feriados/:id — edita feriado personalizado
router.put('/:id', async (req, res) => {
  const { data: existente, error: erroBusca } = await supabase
    .from('feriados')
    .select('id, personalizado')
    .eq('id', req.params.id)
    .single();

  if (erroBusca) return res.status(500).json({ error: erroBusca.message });
  if (!existente) return res.status(404).json({ error: 'Feriado não encontrado' });
  if (existente.personalizado === false) {
    return res.status(403).json({ error: 'Feriados oficiais não podem ser editados' });
  }

  const { data: reqData, nome, tipo, estado, recorrente } = req.body;
  const patch = {};
  if (reqData !== undefined) patch.data = reqData;
  if (nome !== undefined) patch.nome = nome;
  if (tipo !== undefined) patch.tipo = tipo;
  if (estado !== undefined) patch.estado = estado;
  if (recorrente !== undefined) patch.recorrente = recorrente;

  const { data, error } = await supabase
    .from('feriados')
    .update(patch)
    .eq('id', req.params.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// DELETE /api/feriados/:id
router.delete('/:id', async (req, res) => {
  const { error } = await supabase.from('feriados').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).send();
});

// PUT /api/feriados/:feriadoId/configuracao/:lojaId
// Cria ou atualiza a configuração daquele feriado pra uma loja específica (fecha ou não)
router.put('/:feriadoId/configuracao/:lojaId', async (req, res) => {
  const { feriadoId, lojaId } = req.params;
  const { loja_fecha, observacao } = req.body;

  const { data, error } = await supabase
    .from('feriados_configuracao_loja')
    .upsert(
      {
        feriado_id: feriadoId,
        loja_id: lojaId,
        loja_fecha: loja_fecha ?? false,
        observacao,
      },
      { onConflict: 'feriado_id,loja_id' }
    )
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

export default router;
