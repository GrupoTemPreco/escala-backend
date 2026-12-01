-- PASSO 1 — rodar no projeto ANTIGO da Escala.
-- Gera um INSERT pronto. Copie o texto da coluna "sql" do resultado.
select 'insert into escala.feriados (data, nome, tipo, estado, recorrente, personalizado) values' || E'\n' ||
       string_agg(format('(%L, %L, %L, %L, %L, %L)', data, nome, tipo, estado, recorrente, personalizado), E',\n' order by data)
       || ';' as sql
from feriados;

-- PASSO 2 — colar o INSERT gerado no SQL Editor do projeto NOVO e rodar.
