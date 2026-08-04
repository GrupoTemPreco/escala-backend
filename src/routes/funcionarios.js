import { Router } from 'express';
import { supabase } from '../db.js';

const router = Router();

const SELECT_COM_RELACOES = `
  *,
  loja:loja_id ( id, nome ),
  perfil_venda:perfil_venda_id ( id, nome )
`;

// GET /api/funcionarios?loja_id=1
router.get('/', async (req, res) => {
  let query = supabase.from('funcionarios').select(SELECT_COM_RELACOES).order('nome');

  if (req.query.loja_id) {
    query = query.eq('loja_id', req.query.loja_id);
  }

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET /api/funcionarios/:id
router.get('/:id', async (req, res) => {
  const { data, error } = await supabase
    .from('funcionarios')
    .select(SELECT_COM_RELACOES)
    .eq('id', req.params.id)
    .single();
  if (error) return res.status(404).json({ error: 'Funcionário não encontrado' });
  res.json(data);
});

// POST /api/funcionarios
router.post('/', async (req, res) => {
  const {
    nome, matricula, loja_id, cargo, perfil_venda_id, turno_principal,
    carga_horaria_semanal, folga_fixa_semana, pode_cobrir_outras_lojas,
    status, telefone,
  } = req.body;

  if (!nome || !loja_id) {
    return res.status(400).json({ error: 'nome e loja_id são obrigatórios' });
  }

  const { data, error } = await supabase
    .from('funcionarios')
    .insert([{
      nome, matricula, loja_id, cargo, perfil_venda_id, turno_principal,
      carga_horaria_semanal, folga_fixa_semana,
      pode_cobrir_outras_lojas: pode_cobrir_outras_lojas ?? false,
      status: status ?? 'ativo', telefone,
    }])
    .select(SELECT_COM_RELACOES)
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

// PUT /api/funcionarios/:id
router.put('/:id', async (req, res) => {
  const {
    nome, matricula, loja_id, cargo, perfil_venda_id, turno_principal,
    carga_horaria_semanal, folga_fixa_semana, pode_cobrir_outras_lojas,
    status, telefone,
  } = req.body;

  const { data, error } = await supabase
    .from('funcionarios')
    .update({
      nome, matricula, loja_id, cargo, perfil_venda_id, turno_principal,
      carga_horaria_semanal, folga_fixa_semana, pode_cobrir_outras_lojas,
      status, telefone,
    })
    .eq('id', req.params.id)
    .select(SELECT_COM_RELACOES)
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// DELETE /api/funcionarios/:id
router.delete('/:id', async (req, res) => {
  const { error } = await supabase.from('funcionarios').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).send();
});

export default router;
