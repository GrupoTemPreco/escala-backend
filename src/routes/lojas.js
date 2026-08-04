import { Router } from 'express';
import { supabase } from '../db.js';

const router = Router();

// GET /api/lojas
router.get('/', async (req, res) => {
  const { data, error } = await supabase.from('lojas').select('*').order('nome');
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET /api/lojas/:id
router.get('/:id', async (req, res) => {
  const { data, error } = await supabase
    .from('lojas')
    .select('*')
    .eq('id', req.params.id)
    .single();
  if (error) return res.status(404).json({ error: 'Loja não encontrada' });
  res.json(data);
});

// POST /api/lojas
router.post('/', async (req, res) => {
  const { nome, codigo, horario_abertura, horario_fechamento, ativo } = req.body;
  if (!nome) return res.status(400).json({ error: 'nome é obrigatório' });

  const { data, error } = await supabase
    .from('lojas')
    .insert([{ nome, codigo, horario_abertura, horario_fechamento, ativo: ativo ?? true }])
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

// PUT /api/lojas/:id
router.put('/:id', async (req, res) => {
  const { nome, codigo, horario_abertura, horario_fechamento, ativo } = req.body;

  const { data, error } = await supabase
    .from('lojas')
    .update({ nome, codigo, horario_abertura, horario_fechamento, ativo })
    .eq('id', req.params.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// DELETE /api/lojas/:id
router.delete('/:id', async (req, res) => {
  const { error } = await supabase.from('lojas').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).send();
});

export default router;
