-- =====================================================================
-- Login pelo Hub: leitura das permissões do shell + "quem fez" na Escala
-- Rodar no SQL Editor do Bd central.
-- =====================================================================

-- O backend da Escala (service_role) precisa LER usuários e permissões do Hub.
grant usage on schema shell to service_role;
grant select on shell.usuarios, shell.permissoes to service_role;

-- Quem fez (uuid do auth.users + cópia do nome no momento da ação)
alter table escala.ia_conversas
  add column if not exists user_id    uuid,
  add column if not exists user_nome  text,
  add column if not exists oculta     boolean not null default false,  -- admin pode ocultar (continua salvo)
  add column if not exists oculta_por uuid,
  add column if not exists oculta_em  timestamptz;
create index if not exists ia_conversas_user_idx on escala.ia_conversas (user_id, atualizado_em desc);

alter table escala.ia_propostas
  add column if not exists decidido_por      uuid,
  add column if not exists decidido_por_nome text;

alter table escala.edicoes
  add column if not exists user_id   uuid,
  add column if not exists user_nome text;

alter table escala.regras
  add column if not exists criado_por      uuid,
  add column if not exists criado_por_nome text;

notify pgrst, 'reload schema';
