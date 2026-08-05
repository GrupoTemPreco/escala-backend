import { Router } from 'express';
import { supabase } from '../db.js';
import { gerarEscala, ErroGeracao } from '../services/escalaGenerator.js';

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

// POST /api/escalas/gerar — motor de geração automática (Fase 2A)
// Deve ficar antes de rotas com :id para evitar ambiguidade futura.
router.post('/gerar', async (req, res) => {
  const { loja_id, mes, ano, modo = 'preencher_tudo' } = req.body ?? {};

  if (!loja_id || !mes || !ano) {
    return res.status(400).json({ error: 'loja_id, mes e ano são obrigatórios' });
  }
  if (!['preencher_tudo', 'completar_vazios'].includes(modo)) {
    return res.status(400).json({ error: "modo deve ser 'preencher_tudo' ou 'completar_vazios'" });
  }

  try {
    const resultado = await gerarEscala({
      lojaId: loja_id,
      mes: Number(mes),
      ano: Number(ano),
      modo,
    });
    return res.json(resultado);
  } catch (err) {
    if (err instanceof ErroGeracao) {
      if (err.tipo === 'CONFLITO_REGRAS') {
        return res.status(409).json({ tipo: 'CONFLITO_REGRAS', conflitos: err.payload.conflitos ?? [] });
      }
      if (err.tipo === 'SEM_CANDIDATO') {
        return res.status(422).json({
          tipo: 'SEM_CANDIDATO',
          dia: err.payload.dia,
          motivo: err.payload.motivo,
        });
      }
    }
    console.error('Erro ao gerar escala:', err);
    return res.status(500).json({ error: err.message ?? 'Erro interno do servidor' });
  }
});

function intervaloMes(mes, ano) {
  const inicio = `${ano}-${String(mes).padStart(2, '0')}-01`;
  const fim = new Date(Number(ano), Number(mes), 0).toISOString().slice(0, 10);
  return { inicio, fim };
}

// POST /api/escalas/confirmar-periodo — confirma todos os rascunhos gerados do mês
router.post('/confirmar-periodo', async (req, res) => {
  const { loja_id, mes, ano } = req.body ?? {};
  if (!loja_id || !mes || !ano) {
    return res.status(400).json({ error: 'loja_id, mes e ano são obrigatórios' });
  }
  const { inicio, fim } = intervaloMes(mes, ano);

  const { data, error } = await supabase
    .from('escalas')
    .update({ confirmada: true, atualizado_em: new Date().toISOString() })
    .eq('loja_id', loja_id)
    .eq('origem', 'gerada')
    .eq('confirmada', false)
    .gte('data', inicio)
    .lte('data', fim)
    .select();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data ?? []);
});

// POST /api/escalas/descartar-rascunho — apaga rascunhos gerados não confirmados do mês
router.post('/descartar-rascunho', async (req, res) => {
  const { loja_id, mes, ano } = req.body ?? {};
  if (!loja_id || !mes || !ano) {
    return res.status(400).json({ error: 'loja_id, mes e ano são obrigatórios' });
  }
  const { inicio, fim } = intervaloMes(mes, ano);

  const { error } = await supabase
    .from('escalas')
    .delete()
    .eq('loja_id', loja_id)
    .eq('origem', 'gerada')
    .eq('confirmada', false)
    .gte('data', inicio)
    .lte('data', fim);

  if (error) return res.status(500).json({ error: error.message });
  res.status(204).send();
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

export default router;
