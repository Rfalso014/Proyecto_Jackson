-- Historial de precios que no se pierde: cada vez que un suplidor (o la lista del ERP) trae un precio nuevo o distinto
-- se anota aquí. No depende de precio_items (que se borra al cambiar la lista o con «Quitar todo y buscar nuevo»), así
-- se puede ver siempre qué subió, qué bajó y cuánto.
create table if not exists precio_registro (
  id        serial primary key,
  grupo     text not null,                 -- claro | otros
  fuente_id int,                           -- el suplidor (sin FK: el historial queda aunque se borre); null = lista del ERP
  fuente    text not null,                 -- su nombre en ese momento
  nombre    text not null,                 -- cómo lo escribe el suplidor (o la descripción del ERP)
  modulo    text,                          -- solo la lista del ERP
  codigo    text,                          -- solo la lista del ERP
  precio    numeric(12,2) not null,
  anterior  numeric(12,2),                 -- null = primera vez que se ve
  visto     timestamptz not null default now()
);
create index if not exists precio_registro_grupo on precio_registro (grupo, visto desc);
create index if not exists precio_registro_item on precio_registro (fuente_id, nombre, visto desc);
create index if not exists precio_registro_erp on precio_registro (codigo, visto desc) where fuente_id is null;

-- lo que ya había en el historial viejo
insert into precio_registro (grupo, fuente_id, fuente, nombre, precio, anterior, visto)
select f.grupo, f.id, f.nombre, i.nombre, h.precio, lag(h.precio) over (partition by h.item_id order by h.visto), h.visto
from precio_historial h join precio_items i on i.id = h.item_id join precio_fuentes f on f.id = i.fuente_id
where not exists (select 1 from precio_registro);

-- Al enviar una compra se guarda el precio que tenía cada artículo (suplidores y lista del ERP) y su nombre,
-- para verlo después en el registro aunque los precios cambien.
alter table pedido_lineas add column if not exists precios jsonb;
alter table pedido_lineas add column if not exists nombre text;
