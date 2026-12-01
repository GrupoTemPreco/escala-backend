import { Router } from 'express';
import { supabase } from '../db.js';

const router = Router();

const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;

function hojeISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function somarDias(dataStr, n) {
  const d = new Date(dataStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function diasEntre(ini, fim) {
  return Math.round((new Date(fim + 'T00:00:00') - new Date(ini + 'T00:00:00')) / 86400000);
}

/**
 * Avisos da CLT (não bloqueiam): antecedência, início perto de DSR/feriado, período curto.
 * Comparação de datas sempre como string YYYY-MM-DD (evita erro de fuso).
 */
async function calcularAvisos(dataInicio, dataFim) {
  const avisos = [];

  if (diasEntre(hojeISO(), dataInicio) < 30) {
    avisos.push('Aviso com menos de 30 dias de antecedência (CLT pede 30 dias).');
  }

  const duracao = diasEntre(dataInicio, dataFim) + 1;
  if (duracao < 14) {
    avisos.push(`Período de ${duracao} dias. Se for fracionamento, um dos períodos precisa ter pelo menos 14 dias e os outros pelo menos 5.`);
  }

  // Início não pode cair nos 2 dias que antecedem feriado ou domingo (repouso semanal)
  const d1 = somarDias(dataInicio, 1);
  const d2 = somarDias(dataInicio, 2);
  const dow = (s) => new Date(s + 'T00:00:00').getDay();
  if (dow(d1) === 0 || dow(d2) === 0) {
    avisos.push('Início cai nos 2 dias antes de um domingo (CLT veda).');
  }
  const { data: feriados } = await supabase
    .from('feriados')
    .select('data, nome')
    .in('data', [d1, d2]);
  for (const f of feriados ?? []) {
    avisos.push(`Início cai nos 2 dias antes do feriado ${f.nome} (CLT veda).`);
  }

  return avisos;
}

async function validar({ funcionario_id, data_inicio, data_fim }, idIgnorar = null) {
  if (!funcionario_id || !data_inicio || !data_fim) {
    return { status: 400, error: 'funcionario_id, data_inicio e data_fim são obrigatórios' };
  }
  if (!DATA_RE.test(data_inicio) || !DATA_RE.test(data_fim)) {
    return { status: 400, error: 'Datas devem estar no formato AAAA-MM-DD' };
  }
  if (data_fim < data_inicio) {
    return { status: 400, error: 'A data final não pode ser antes da inicial' };
  }

  let query = supabase
    .from('ferias')
    .select('id, data_inicio, data_fim')
    .eq('funcionario_id', funcionario_id)
    .lte('data_inicio', data_fim)
    .gte('data_fim', data_inicio);
  if (idIgnorar) query = query.neq('id', idIgnorar);

  const { data: sobrepostas, error } = await query;
  if (error) return { status: 500, error: error.message };
  if (sobrepostas?.length) {
    const s = sobrepostas[0];
    return { status: 409, error: `Sobrepõe outras férias já cadastradas (${s.data_inicio} a ${s.data_fim})` };
  }
  return null;
}

// GET /api/ferias?funcionario_id=X  |  ?loja_id=Y
router.get('/', async (req, res) => {
  let query = supabase
    .from('ferias')
    .select('*, funcionario:funcionario_id!inner(id, nome, loja_id)')
    .order('data_inicio', { ascending: false });

  if (req.query.funcionario_id) query = query.eq('funcionario_id', req.query.funcionario_id);
  if (req.query.loja_id) query = query.eq('funcionario.loja_id', req.query.loja_id);

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// POST /api/ferias
router.post('/', async (req, res) => {
  const { funcionario_id, data_inicio, data_fim, observacao } = req.body ?? {};
  const erro = await validar({ funcionario_id, data_inicio, data_fim });
  if (erro) return res.status(erro.status).json({ error: erro.error });

  const { data, error } = await supabase
    .from('ferias')
    .insert([{ funcionario_id, data_inicio, data_fim, observacao: observacao || null }])
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });

  const warnings = await calcularAvisos(data_inicio, data_fim);
  res.status(201).json({ ...data, warnings });
});

// PUT /api/ferias/:id
router.put('/:id', async (req, res) => {
  const { funcionario_id, data_inicio, data_fim, observacao } = req.body ?? {};
  const erro = await validar({ funcionario_id, data_inicio, data_fim }, req.params.id);
  if (erro) return res.status(erro.status).json({ error: erro.error });

  const { data, error } = await supabase
    .from('ferias')
    .update({ funcionario_id, data_inicio, data_fim, observacao: observacao || null })
    .eq('id', req.params.id)
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });

  const warnings = await calcularAvisos(data_inicio, data_fim);
  res.json({ ...data, warnings });
});

// DELETE /api/ferias/:id
router.delete('/:id', async (req, res) => {
  const { error } = await supabase.from('ferias').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).send();
});

export default router;
