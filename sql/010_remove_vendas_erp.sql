-- A demanda continua no formato do sistema da Larissa (venda por hora importada).
-- A view de volume diário do ERP (009) não é usada: removida.
drop view if exists escala.vendas_diarias_erp;
notify pgrst, 'reload schema';
