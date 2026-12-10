-- =====================================================================
-- Escala — modelo do sistema da Larissa (motor por recozimento simulado)
-- Bd central, schema "escala". Testado antes num Postgres local.
--
-- As tabelas antigas (funcionarios, escalas, feriados, regras...) NÃO são
-- mexidas aqui: o app que está no ar continua funcionando até a virada.
-- Por isso dois nomes mudam para não colidir:
--   escalas  -> escalas_semana / escalas_semana_versoes
--   feriados -> calendario_feriados
--
-- Os campos aninhados que o motor lê (funcionamento, mínimos, parâmetros,
-- regras, domingos, disponibilidade, itens da escala) ficam em jsonb no
-- mesmo formato do motor. Só o back (service_role) lê e grava.
-- =====================================================================

-- ---------- cadastros da rede ----------
create table escala.jornadas (
  id             text primary key,
  nome           text not null,
  modelo         text,                       -- 5x2, 6x1...
  diaria_min     integer not null,
  semanal_min    integer,
  dias_trab      integer not null,
  dias_desc      integer not null,
  intervalo_min  integer not null default 60,
  entrada_ref    text,                       -- HH:MM
  saida_ref      text,
  obs            text,
  ativa          boolean not null default true,
  atualizado_em  timestamptz not null default now(),
  atualizado_por text
);

create table escala.funcoes (
  id             text primary key,
  nome           text not null,
  demanda        text not null,              -- balcao | caixa | fixa
  critica        boolean not null default false,
  descricao      text,
  ordem          integer,
  atualizado_em  timestamptz not null default now(),
  atualizado_por text
);

create table escala.cargos (
  id             text primary key,
  nome           text not null,
  funcoes_padrao jsonb not null default '[]',
  atualizado_em  timestamptz not null default now(),
  atualizado_por text
);

-- ---------- unidades (lojas) ----------
-- cod é o código da loja (o mesmo do ERP e de public.empresas.company_code).
-- empresa_id fica vazio para unidades que não estão em public.empresas (ex.: MK15, MKCN).
create table escala.unidades (
  cod                 text primary key,
  empresa_id          bigint references public.empresas(id) on delete set null,
  nome                text not null,
  nome_erp            text,
  ativa               boolean not null default true,
  endereco            text,
  municipio           text,
  uf                  text,
  funcionamento       jsonb not null default '{}',   -- {util|sab|dom|feriado: {aberto, abre, fecha}}
  funcionamento_fonte text,
  preparo_min         integer not null default 0,
  fechamento_min      integer not null default 0,
  minimos             jsonb not null default '{}',
  parametros          jsonb not null default '{}',
  regras              jsonb not null default '{}',   -- exceções às regras da rede
  regras_obs          text,
  regras_folga        jsonb not null default '[]',   -- não folgar juntos, dia fixo, dia proibido...
  ordem_escala        jsonb not null default '[]',
  padrao              jsonb,
  particularidades    text,
  observacoes         text,
  piloto              boolean not null default false,
  qtd_planilha        integer,
  qtd_planilha_fonte  text,
  atualizado_em       timestamptz not null default now(),
  atualizado_por      text
);
create unique index unidades_empresa_unica on escala.unidades (empresa_id) where empresa_id is not null;

-- ---------- colaboradores ----------
create table escala.colaboradores (
  id                     text primary key,
  unidade_cod            text not null references escala.unidades(cod) on update cascade,
  nome                   text not null,
  cargo                  text references escala.cargos(id) on update cascade on delete set null,
  funcoes                jsonb not null default '[]',
  contrato               text,
  situacao               text not null default 'ativo',
  jornada_id             text references escala.jornadas(id) on update cascade,
  entrada_fixa           text,                        -- HH:MM
  folga_fixa             jsonb not null default '[]', -- dias da semana (0 = domingo)
  folga_fixa_origem      text,
  domingos               jsonb,                       -- rodízio de domingos
  disponibilidade        jsonb not null default '{"dias": [], "ini": "", "fim": ""}',
  sexo                   text,
  admissao               date,
  restricoes             text,
  observacoes            text,
  origem                 text,
  competencias_sugeridas boolean not null default false,
  demonstrativo          boolean not null default false,
  atualizado_em          timestamptz not null default now(),
  atualizado_por         text
);
create index on escala.colaboradores (unidade_cod);

-- ---------- feriados e ocorrências ----------
create table escala.calendario_feriados (
  id             text primary key,
  data           date not null,
  nome           text not null,
  tipo           text not null check (tipo in ('nacional', 'estadual', 'municipal', 'unidade', 'comercial')),
  uf             text,
  municipio      text,
  unidade_cod    text references escala.unidades(cod) on update cascade on delete cascade,
  fonte          text,
  ativo          boolean not null default true,
  atualizado_em  timestamptz not null default now(),
  atualizado_por text
);
create index on escala.calendario_feriados (data);

create table escala.ocorrencias (
  id             text primary key default ('oc-' || gen_random_uuid()),
  colaborador_id text not null references escala.colaboradores(id) on update cascade on delete cascade,
  tipo           text not null,                -- ferias, atestado, falta, troca, transferencia...
  inicio         date not null,
  fim            date,
  obs            text,
  ativo          boolean not null default true,
  atualizado_em  timestamptz not null default now(),
  atualizado_por text,
  check (fim is null or fim >= inicio)
);
create index on escala.ocorrencias (colaborador_id);
create index on escala.ocorrencias (inicio, fim);

-- ---------- escalas (uma por unidade e semana) ----------
create table escala.escalas_semana (
  id             text primary key,             -- "<cod>_<segunda-feira>", ex.: 07_2026-12-14
  unidade_cod    text not null references escala.unidades(cod) on update cascade,
  semana         date not null check (extract(isodow from semana) = 1),
  publicada      jsonb,                        -- versão vigente {versao, itens, status, em, por...}
  rascunho       jsonb,                        -- em edição {itens, travas, cores, cfg...}
  versoes        integer not null default 0,
  atualizado_em  timestamptz not null default now(),
  atualizado_por text,
  unique (unidade_cod, semana)
);

create table escala.escalas_semana_versoes (
  escala_id      text not null references escala.escalas_semana(id) on delete cascade,
  versao         integer not null,
  status         text,
  origem         text,
  justificativa  text,
  resumo         jsonb,
  itens          jsonb not null,
  cores          jsonb,
  folgas         jsonb,
  travas         jsonb,
  em             timestamptz,
  por            text,
  primary key (escala_id, versao)
);

-- ---------- vendas (base para estimar a demanda) ----------
create table escala.vendas_lotes (
  unidade_cod    text not null,
  periodo        text not null check (periodo ~ '^\d{4}-\d{2}$'),   -- AAAA-MM
  origem         text not null default 'importado' check (origem in ('base', 'importado')),
  arquivo        text,
  linhas         jsonb not null,               -- [[data, hora, valor, cupons], ...]
  importado_em   timestamptz not null default now(),
  importado_por  text,
  primary key (unidade_cod, periodo, origem)
);

-- ---------- regras da rede ----------
create table escala.config (
  chave          text primary key,             -- 'regras'
  valor          jsonb not null,
  atualizado_em  timestamptz not null default now(),
  atualizado_por text
);

-- ---------- histórico de alterações ----------
create table escala.historico (
  id             text primary key default gen_random_uuid()::text,
  quando         timestamptz not null default now(),
  entidade       text not null,
  registro       text,
  acao           text not null,
  antes          text,
  depois         text,
  justificativa  text,
  resumo         text,
  usuario_id     uuid,                         -- usuário do Hub (daqui pra frente)
  usuario_nome   text,
  uid_antigo     text                          -- id da conta Claude no sistema da Larissa
);
create index on escala.historico (entidade, registro);
create index on escala.historico (quando desc);

-- ---------- acesso: só o back (service_role) ----------
do $$
declare t text;
begin
  foreach t in array array['jornadas','funcoes','cargos','unidades','colaboradores','calendario_feriados',
                           'ocorrencias','escalas_semana','escalas_semana_versoes','vendas_lotes','config','historico']
  loop
    execute format('alter table escala.%I enable row level security', t);
    execute format('revoke all on escala.%I from anon, authenticated', t);
    execute format('grant all on escala.%I to service_role', t);
  end loop;
end $$;

notify pgrst, 'reload schema';
