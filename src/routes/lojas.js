import { Router } from 'express';
import { supabase } from '../db.js';

const router = Router();

// Lojas são cadastradas no sistema central (public.empresas).
// A Escala só lê a view escala.lojas e edita a própria configuração (escala.lojas_config).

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

// POST /api/lojas — desativado: loja nova se cadastra no sistema central
router.post('/', (req, res) => {
  res.status(405).json({ error: 'Lojas são cadastradas no sistema central. Aqui só se edita horário e ativação.' });
});

// PUT /api/lojas/:id — salva só a configuração da Escala (horários e ativo)
router.put('/:id', async (req, res) => {
  const { horario_abertura, horario_fechamento, ativo } = req.body ?? {};

  const patch = { loja_id: Number(req.params.id), atualizado_em: new Date().toISOString() };
  if (horario_abertura !== undefined) patch.horario_abertura = horario_abertura || null;
  if (horario_fechamento !== undefined) patch.horario_fechamento = horario_fechamento || null;
  if (ativo !== undefined) patch.ativo = ativo;

  const { error: errUpsert } = await supabase
    .from('lojas_config')
    .upsert(patch, { onConflict: 'loja_id' });
  if (errUpsert) return res.status(500).json({ error: errUpsert.message });

  const { data, error } = await supabase
    .from('lojas')
    .select('*')
    .eq('id', req.params.id)
    .single();
  if (error) return res.status(404).json({ error: 'Loja não encontrada' });
  res.json(data);
});

// DELETE /api/lojas/:id — desativado: use "Inativar"
router.delete('/:id', (req, res) => {
  res.status(405).json({ error: 'Lojas não são excluídas pela Escala. Use "Inativar".' });
});

export default router;
