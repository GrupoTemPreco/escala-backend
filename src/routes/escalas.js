import { Router } from 'express';
import { supabase } from '../db.js';
import { gerarEscala, ErroGeracao } from '../services/escalaGenerator.js';
import { gerarPdfEscala, PdfEscalaErro } from '../services/pdfEscala.js';
import { horarioParaTipo, normalizarHorario } from '../utils/horario.js';

const router = Router();

/**
 * Registra uma edição manual em escala.edicoes (base para a IA aprender com os ajustes do RH).
 * Nunca derruba a requisição: se falhar, só loga.
 */
async function registrarEdicao({ funcionario_id, loja_id, data, antes, depois }) {
  const resumo = (c) => (c ? { tipo: c.tipo, horario: c.horario ?? null, origem: c.origem ?? null } : null);
  const a = resumo(antes);
  const d = resumo(depois);
  if (a && d && a.tipo === d.tipo && a.horario === d.horario) return; // nada mudou
  const { error } = await supabase.from('edicoes').insert([{
    funcionario_id,
    loja_id,
    data: String(data).slice(0, 10),
    antes: a,
    depois: d ? { tipo: d.tipo, horario: d.horario } : null,
  }]);
  if (error) console.error('Falha ao registrar edição:', error.message);
}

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

// GET /api/escalas/pdf?loja_id=&mes=&ano= — exportação PDF (antes de /:id)
router.get('/pdf', async (req, res) => {
  const { loja_id, mes, ano } = req.query;
  if (!loja_id || !mes || !ano) {
    return res.status(400).json({ error: 'loja_id, mes e ano são obrigatórios' });
  }

  try {
    const { buffer, filename } = await gerarPdfEscala({
      lojaId: loja_id,
      mes: Number(mes),
      ano: Number(ano),
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', buffer.length);
    return res.send(buffer);
  } catch (err) {
    if (err instanceof PdfEscalaErro) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error('Erro ao gerar PDF da escala:', err);
    return res.status(500).json({ error: err.message ?? 'Erro ao gerar PDF' });
  }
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
  const { funcionario_id, loja_id, data: dataEscala, turno, tipo, horario } = req.body;

  if (!funcionario_id || !loja_id || !dataEscala || !tipo) {
    return res.status(400).json({ error: 'funcionario_id, loja_id, data e tipo são obrigatórios' });
  }

  let horarioNorm;
  try {
    horarioNorm = horarioParaTipo(tipo, horario);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const { data: anterior } = await supabase
    .from('escalas')
    .select('tipo, horario, origem')
    .eq('funcionario_id', funcionario_id)
    .eq('data', dataEscala)
    .maybeSingle();

  const { data, error } = await supabase
    .from('escalas')
    .upsert(
      {
        funcionario_id,
        loja_id,
        data: dataEscala,
        turno,
        tipo,
        horario: horarioNorm,
        origem: 'manual',
        confirmada: true,
        atualizado_em: new Date().toISOString(),
      },
      { onConflict: 'funcionario_id,data' }
    )
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  await registrarEdicao({ funcionario_id, loja_id, data: dataEscala, antes: anterior, depois: data });
  res.status(201).json(data);
});

// DELETE /api/escalas/limpar?loja_id=&mes=&ano= — apaga TODAS as escalas do mês (manual + confirmadas)
// Deve ficar antes de DELETE /:id
router.delete('/limpar', async (req, res) => {
  const { loja_id, mes, ano } = req.query;
  if (!loja_id || !mes || !ano) {
    return res.status(400).json({ error: 'loja_id, mes e ano são obrigatórios' });
  }
  const { inicio, fim } = intervaloMes(mes, ano);

  const { data, error } = await supabase
    .from('escalas')
    .delete()
    .eq('loja_id', loja_id)
    .gte('data', inicio)
    .lte('data', fim)
    .select('id');

  if (error) return res.status(500).json({ error: error.message });
  res.json({ deleted: data?.length ?? 0 });
});

// PATCH /api/escalas/:id — atualiza horário (e opcionalmente tipo)
router.patch('/:id', async (req, res) => {
  const { horario, tipo, turno } = req.body ?? {};

  const { data: atual, error: erroBusca } = await supabase
    .from('escalas')
    .select('id, tipo, horario, origem, funcionario_id, loja_id, data')
    .eq('id', req.params.id)
    .single();

  if (erroBusca || !atual) {
    return res.status(404).json({ error: 'Escala não encontrada' });
  }

  const tipoFinal = tipo !== undefined ? tipo : atual.tipo;
  const patch = { atualizado_em: new Date().toISOString() };
  if (tipo !== undefined) patch.tipo = tipo;
  if (turno !== undefined) patch.turno = turno;

  try {
    if (tipoFinal !== 'trabalho') {
      patch.horario = null;
    } else if (horario !== undefined) {
      patch.horario = normalizarHorario(horario);
    } else if (tipo !== undefined) {
      // mudou para trabalho sem enviar horario: mantém o existente se houver
      patch.horario = atual.horario ?? null;
    }
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const { data, error } = await supabase
    .from('escalas')
    .update(patch)
    .eq('id', req.params.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  await registrarEdicao({
    funcionario_id: atual.funcionario_id,
    loja_id: atual.loja_id,
    data: atual.data,
    antes: atual,
    depois: data,
  });
  res.json(data);
});

// DELETE /api/escalas/:id
router.delete('/:id', async (req, res) => {
  const { data: anterior } = await supabase
    .from('escalas')
    .select('tipo, horario, origem, funcionario_id, loja_id, data')
    .eq('id', req.params.id)
    .maybeSingle();

  const { error } = await supabase.from('escalas').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });

  if (anterior) {
    await registrarEdicao({
      funcionario_id: anterior.funcionario_id,
      loja_id: anterior.loja_id,
      data: anterior.data,
      antes: anterior,
      depois: null,
    });
  }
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
