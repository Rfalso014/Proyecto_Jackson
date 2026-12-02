-- Lista de precios del ERP (report_xls): nombre (articulo_descrip) y precio (importe) de cada artículo.
-- Contra esto se comparan los precios de los suplidores. Se reemplaza entera cada vez que se sube.
create table if not exists erp_precios (
  modulo      text not null,
  codigo      text not null,
  descripcion text not null,
  base        text not null,
  importe     numeric(12,2) not null,
  marca       text,
  tipo        text,
  red         text,
  primary key (modulo, codigo)
);

create table if not exists erp_listas (
  id      serial primary key,
  nombre  text not null,
  creado  timestamptz not null default now(),
  resumen jsonb
);
