import { Router } from 'express';
import { supabase } from '../db.js';
import { normalizarHorario } from '../utils/horario.js';

const router = Router();

const REGIMES = ['6x1', '5x2'];

// loja não vem por join: ela está em public.empresas (outro schema) e o front só usa loja_id
const SELECT_COM_RELACOES = `
  *,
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
    status, telefone, horario_padrao, regime_jornada,
  } = req.body;

  if (regime_jornada !== undefined && !REGIMES.includes(regime_jornada)) {
    return res.status(400).json({ error: `regime_jornada deve ser ${REGIMES.join(' ou ')}` });
  }

  if (!nome || !loja_id) {
    return res.status(400).json({ error: 'nome e loja_id são obrigatórios' });
  }

  let horarioPadraoNorm;
  try {
    horarioPadraoNorm = normalizarHorario(horario_padrao);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const { data, error } = await supabase
    .from('funcionarios')
    .insert([{
      nome, matricula, loja_id, cargo, perfil_venda_id, turno_principal,
      carga_horaria_semanal, folga_fixa_semana,
      pode_cobrir_outras_lojas: pode_cobrir_outras_lojas ?? false,
      status: status ?? 'ativo', telefone,
      horario_padrao: horarioPadraoNorm,
      regime_jornada: regime_jornada ?? '6x1',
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
    status, telefone, horario_padrao, regime_jornada,
  } = req.body;

  if (regime_jornada !== undefined && !REGIMES.includes(regime_jornada)) {
    return res.status(400).json({ error: `regime_jornada deve ser ${REGIMES.join(' ou ')}` });
  }

  let horarioPadraoNorm;
  try {
    horarioPadraoNorm = normalizarHorario(horario_padrao);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const { data, error } = await supabase
    .from('funcionarios')
    .update({
      nome, matricula, loja_id, cargo, perfil_venda_id, turno_principal,
      carga_horaria_semanal, folga_fixa_semana, pode_cobrir_outras_lojas,
      status, telefone,
      horario_padrao: horarioPadraoNorm,
      regime_jornada,
      atualizado_em: new Date().toISOString(),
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
