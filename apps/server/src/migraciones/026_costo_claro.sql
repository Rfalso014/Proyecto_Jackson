-- Costo de los equipos de Claro, de la misma lista de precios del ERP (report_xls): columna «costo» (sin ITBIS)
-- y «fecha_costo». En Claro el «importe» viene en 0 o 100, así que en Comprar se usa el costo.
-- Se reemplaza entero cada vez que se coloca una lista.
create table if not exists erp_costos (
  codigo text primary key,
  costo  numeric(12,2) not null,
  fecha  text
);
