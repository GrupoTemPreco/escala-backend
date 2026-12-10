-- =====================================================================
-- Campos que as telas da Larissa usam e que não têm coluna própria
-- (ex.: cores do pincel da unidade, de/para de uma transferência).
-- Ficam em "extra" (jsonb) para nada do que a tela grava se perder.
-- =====================================================================
alter table escala.jornadas            add column extra jsonb not null default '{}';
alter table escala.funcoes             add column extra jsonb not null default '{}';
alter table escala.cargos              add column extra jsonb not null default '{}';
alter table escala.unidades            add column extra jsonb not null default '{}';
alter table escala.colaboradores       add column extra jsonb not null default '{}';
alter table escala.calendario_feriados add column extra jsonb not null default '{}';
alter table escala.ocorrencias         add column extra jsonb not null default '{}';
notify pgrst, 'reload schema';
