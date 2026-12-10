-- =====================================================================
-- Rascunho por pessoa: cada usuário tem o seu rascunho da unidade/semana.
-- A escala publicada (escalas_semana.publicada) continua única e oficial.
-- Só admin ou responsável pelo RH publica (regra no back).
-- =====================================================================
create table escala.rascunhos (
  escala_id     text not null references escala.escalas_semana(id) on delete cascade,
  dono          text not null,            -- id do usuário no Hub; 'sistema-antigo' = rascunho vindo do sistema da Larissa
  dono_nome     text,
  itens         jsonb not null,
  travas        jsonb not null default '[]',
  cores         jsonb not null default '{}',
  folgas        integer,
  cfg           jsonb,
  origem        text,
  semente       bigint,
  resumo        jsonb,
  base_versao   integer not null default 0, -- versão publicada quando o rascunho começou
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  primary key (escala_id, dono)
);

alter table escala.rascunhos enable row level security;
revoke all on escala.rascunhos from anon, authenticated;
grant all on escala.rascunhos to service_role;

-- rascunhos que vieram do sistema da Larissa passam para a tabela nova
insert into escala.rascunhos (escala_id, dono, dono_nome, itens, travas, cores, folgas, cfg, origem, resumo, base_versao, atualizado_em)
select id, 'sistema-antigo', 'Sistema da Larissa', rascunho->'itens',
       coalesce(rascunho->'travas', '[]'), coalesce(rascunho->'cores', '{}'),
       (rascunho->>'folgas')::integer, rascunho->'cfg', coalesce(rascunho->>'origem', 'sistema antigo'),
       rascunho->'resumo', versoes, coalesce((rascunho->>'em')::timestamptz, now())
from escala.escalas_semana
where rascunho is not null and rascunho ? 'itens'
on conflict (escala_id, dono) do nothing;

update escala.escalas_semana set rascunho = null where rascunho is not null;

comment on column escala.escalas_semana.rascunho is 'Fora de uso desde 007: os rascunhos ficam em escala.rascunhos (um por pessoa).';

notify pgrst, 'reload schema';
