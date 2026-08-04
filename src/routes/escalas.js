import { Router } from 'express';
import { supabase } from '../db.js';

const router = Router();

// GET /api/escalas?loja_id=1&mes=9&ano=2026
router.get('/', async (req, res) => {
  const { loja_id, mes, ano } = req.query;
  if (!loja_id || !mes || !ano) {
    return res.status(400).json({ error: 'loja_id, mes e ano são obrigatórios' });
  }

  const inicio = `${ano}-${String(mes).padStart(2, '0')}-01`;
  const fim = new Date(Number(ano), Number(mes), 0).toISOString().slice(0, 10); // último dia do mês

  const { data, error } = await supabase
    .from('escalas')
    .select('*, funcionario:funcionario_id(id, nome, cargo)')
    .eq('loja_id', loja_id)
    .gte('data', inicio)
    .lte('data', fim);

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// POST /api/escalas  — marcar/editar uma célula do calendário manualmente
router.post('/', async (req, res) => {
  const { funcionario_id, loja_id, data: dataEscala, turno, tipo } = req.body;

  if (!funcionario_id || !loja_id || !dataEscala || !tipo) {
    return res.status(400).json({ error: 'funcionario_id, loja_id, data e tipo são obrigatórios' });
  }

  const { data, error } = await supabase
    .from('escalas')
    .upsert(
      {
        funcionario_id, loja_id, data: dataEscala, turno, tipo,
        origem: 'manual', confirmada: true,
        atualizado_em: new Date().toISOString(),
      },
      { onConflict: 'funcionario_id,data' }
    )
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

// DELETE /api/escalas/:id
router.delete('/:id', async (req, res) => {
  const { error } = await supabase.from('escalas').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).send();
});

// POST /api/escalas/:id/confirmar — vira definitiva (sai do estado de rascunho)
router.post('/:id/confirmar', async (req, res) => {
  const { data, error } = await supabase
    .from('escalas')
    .update({ confirmada: true })
    .eq('id', req.params.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// POST /api/escalas/gerar — motor de geração automática
// Ainda não implementado: essa é a lógica que vai ler as regras (fixas/variáveis)
// e montar a escala do mês automaticamente. Por enquanto retorna 501 pra deixar
// claro no front que essa etapa ainda está pendente.
router.post('/gerar', async (req, res) => {
  res.status(501).json({
    error: 'Motor de geração automática ainda não implementado. Marque as células manualmente por enquanto.',
  });
});

export default router;
