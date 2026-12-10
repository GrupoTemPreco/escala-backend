// Cadastros (/api/v2/...): jornadas, funções, cargos, unidades, colaboradores, feriados, ocorrências.
// Nada é apagado: desativar marca o registro como inativo. Toda gravação vai para o histórico.
import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { banco, q } from '../../dados/banco.js';
import { paraLinha, paraMotor, TABELAS } from '../../dados/mapa.js';
import { ESQUEMAS, validar } from '../../dados/validacao.js';
import { registrar } from '../../dados/historico.js';
import { exigirGestor } from '../../middleware/auth.js';

const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

const CADASTROS = {
  jornadas: { soAdmin: true, novoId: (b) => 'j-' + slug(b.nome), desativar: ['ativa', false], ordem: 'nome' },
  funcoes: { soAdmin: true, novoId: (b) => slug(b.nome), ordem: 'ordem' },
  cargos: { soAdmin: true, novoId: (b) => slug(b.nome), ordem: 'nome' },
  unidades: { novoId: (b) => b.cod, desativar: ['ativa', false], ordem: 'cod', filtros: {} },
  colaboradores: { novoId: () => 'col-' + randomUUID().slice(0, 12), desativar: ['situacao', 'inativo'], ordem: 'nome', filtros: { unidade: 'unidade_cod', situacao: 'situacao' } },
  feriados: { novoId: (b) => `fer-${b.data}-${slug(b.nome)}`, desativar: ['ativo', false], ordem: 'data', filtros: { tipo: 'tipo', unidade: 'unidade_cod' } },
  ocorrencias: { novoId: () => 'oc-' + randomUUID(), desativar: ['ativo', false], ordem: 'inicio', filtros: { colaborador: 'colaborador_id', tipo: 'tipo' } },
};

const autor = (req) => ({ atualizado_em: new Date().toISOString(), atualizado_por: req.usuario?.nome ?? null });
const deNome = (nome) => TABELAS[nome];
const naoEncontrado = (res) => res.status(404).json({ error: 'Registro não encontrado.' });

function rotasDe(nome, cfg) {
  const r = Router();
  const def = deNome(nome);
  const chave = def.chave;
  const escrita = cfg.soAdmin ? [exigirGestor] : [];

  async function lerUm(id) {
    const db = await banco();
    const linha = await q(db.from(def.tabela).select('*').eq(chave, id).maybeSingle());
    return linha ? paraMotor(nome, linha) : null;
  }

  r.get('/', async (req, res, next) => {
    try {
      const db = await banco();
      let c = db.from(def.tabela).select('*');
      for (const [param, coluna] of Object.entries(cfg.filtros || {})) if (req.query[param]) c = c.eq(coluna, String(req.query[param]));
      if (nome === 'ocorrencias' && req.query.de) c = c.gte('inicio', String(req.query.de));
      if (cfg.ordem) c = c.order(cfg.ordem);
      res.json((await q(c)).map((l) => paraMotor(nome, l)));
    } catch (e) { next(e); }
  });

  r.get('/:id', async (req, res, next) => {
    try {
      const obj = await lerUm(req.params.id);
      return obj ? res.json(obj) : naoEncontrado(res);
    } catch (e) { next(e); }
  });

  r.post('/', ...escrita, async (req, res, next) => {
    try {
      const corpo = validar(ESQUEMAS[nome], req.body);
      const id = corpo[chave === 'cod' ? 'cod' : 'id'] || cfg.novoId(corpo);
      if (!id) return res.status(400).json({ error: 'Informe o código.' });
      const obj = { ...corpo, [chave === 'cod' ? 'cod' : 'id']: id };
      const db = await banco();
      const linha = await q(db.from(def.tabela).insert({ ...paraLinha(nome, obj), ...autor(req) }).select('*').single());
      const novo = paraMotor(nome, linha);
      await registrar(req, { entidade: nome, registro: id, acao: 'inclusão', depois: novo });
      res.status(201).json(novo);
    } catch (e) { next(e); }
  });

  r.put('/:id', ...escrita, async (req, res, next) => {
    try {
      const antes = await lerUm(req.params.id);
      if (!antes) return naoEncontrado(res);
      const corpo = validar(ESQUEMAS[nome], { ...antes, ...req.body });
      const linha = paraLinha(nome, { ...corpo, [chave === 'cod' ? 'cod' : 'id']: req.params.id });
      delete linha[chave];
      const db = await banco();
      const nova = await q(db.from(def.tabela).update({ ...linha, ...autor(req) }).eq(chave, req.params.id).select('*').single());
      const depois = paraMotor(nome, nova);
      await registrar(req, { entidade: nome, registro: req.params.id, acao: 'alteração', antes, depois, justificativa: req.body?.justificativa });
      res.json(depois);
    } catch (e) { next(e); }
  });

  if (cfg.desativar) {
    const [campo, valor] = cfg.desativar;
    const coluna = def.campos.find((c) => c[0] === campo)[1];
    r.post('/:id/desativar', ...escrita, async (req, res, next) => {
      try {
        const antes = await lerUm(req.params.id);
        if (!antes) return naoEncontrado(res);
        const db = await banco();
        const nova = await q(db.from(def.tabela).update({ [coluna]: valor, ...autor(req) }).eq(chave, req.params.id).select('*').single());
        await registrar(req, { entidade: nome, registro: req.params.id, acao: 'inativação', antes, depois: paraMotor(nome, nova), justificativa: req.body?.justificativa });
        res.json(paraMotor(nome, nova));
      } catch (e) { next(e); }
    });
  }
  return r;
}

const cadastros = Router();
for (const [nome, cfg] of Object.entries(CADASTROS)) cadastros.use('/' + nome, rotasDe(nome, cfg));
export default cadastros;
