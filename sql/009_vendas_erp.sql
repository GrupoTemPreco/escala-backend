-- =====================================================================
-- Vendas diárias por loja vindas do ERP (public.vendas_por_usuario, alimentada pelo financeiro).
-- A Escala lê daqui o volume de cada dia; a distribuição por hora vem da base de outubro/2026
-- (vendas_lotes origem 'base') até existir uma fonte por hora no Bd central.
-- =====================================================================
create or replace view escala.vendas_diarias_erp with (security_invoker = true) as
select lpad(business_unit, 2, '0') as unidade_cod, data,
       sum(qtd_vendas)::numeric as cupons, sum(amount)::numeric as valor
from public.vendas_por_usuario
group by 1, 2;

revoke all on escala.vendas_diarias_erp from anon, authenticated;
grant select on escala.vendas_diarias_erp to service_role;
notify pgrst, 'reload schema';
