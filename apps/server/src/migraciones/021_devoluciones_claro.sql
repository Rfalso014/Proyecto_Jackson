-- Equipos de consignación por vencer que Jackson manda a devolver a una oficina central de Claro.
-- Uno por IMEI. Salen en la Ruta y van a Luis («Enviar a Luis») hasta que se quitan.
create table if not exists devoluciones_claro (
  imei    text primary key,
  codigo  text not null,
  modelo  text,
  de_id   int  not null references tiendas(id) on delete cascade,
  a_id    int  not null references tiendas(id) on delete cascade,
  quedan  int,                                -- días que le quedaban cuando se marcó
  creado  timestamptz not null default now()
);
