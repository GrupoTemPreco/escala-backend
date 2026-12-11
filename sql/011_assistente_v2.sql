-- =====================================================================
-- Assistente de IA no modelo novo da Escala (sistema da Larissa).
-- Conversas novas ficam com versao = 2 e a loja pelo código (unidade_cod).
-- Propostas novas: regras de folga de uma loja e simulação de semanas
-- no rascunho de quem pediu. A IA nunca publica.
-- =====================================================================
alter table escala.ia_conversas
  add column if not exists unidade_cod text,
  add column if not exists versao smallint not null default 1;
create index if not exists ia_conversas_versao_idx on escala.ia_conversas (versao, user_id, atualizado_em desc);

alter table escala.ia_propostas drop constraint if exists ia_propostas_tipo_check;
alter table escala.ia_propostas add constraint ia_propostas_tipo_check
  check (tipo in ('regra', 'parametros', 'gerar_escala', 'alterar_celulas', 'regras_folga', 'simular'));

notify pgrst, 'reload schema';
