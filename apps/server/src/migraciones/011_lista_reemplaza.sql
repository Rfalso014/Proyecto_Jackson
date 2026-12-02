-- Cada suplidor por foto tiene una sola lista: la nueva reemplaza a las viejas (los precios cambian siempre).
-- Para seguir viendo «qué subió / bajó», la lista nueva guarda una copia de los precios de la anterior.
alter table precio_listas add column if not exists anterior_vigencia date;
alter table precio_listas add column if not exists anterior_filas jsonb;
