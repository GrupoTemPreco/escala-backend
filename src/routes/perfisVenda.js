import { Router } from 'express';
import { supabase } from '../db.js';

const router = Router();

// GET /api/perfis-venda
router.get('/', async (req, res) => {
  const { data, error } = await supabase.from('perfis_venda').select('*').order('nome');
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// POST /api/perfis-venda
router.post('/', async (req, res) => {
  const { nome, peso } = req.body;
  if (!nome) return res.status(400).json({ error: 'nome é obrigatório' });

  const { data, error } = await supabase
    .from('perfis_venda')
    .insert([{ nome, peso: peso ?? 1 }])
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

// PUT /api/perfis-venda/:id
router.put('/:id', async (req, res) => {
  const { nome, peso } = req.body;

  const { data, error } = await supabase
    .from('perfis_venda')
    .update({ nome, peso })
    .eq('id', req.params.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// DELETE /api/perfis-venda/:id
router.delete('/:id', async (req, res) => {
  const { error } = await supabase.from('perfis_venda').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).send();
});

export default router;
