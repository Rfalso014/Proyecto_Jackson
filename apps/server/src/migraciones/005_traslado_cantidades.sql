-- Cantidades de traslado cambiadas a mano en el detalle del modelo.
-- Van atadas a la carga: con una carga nueva las sugerencias cambian y se empieza de cero.
create table if not exists traslado_cantidades (
  modulo   text not null,
  carga_id int  not null references cargas(id) on delete cascade,
  codigo   text not null,
  de_id    int  not null,
  a_id     int  not null,
  cantidad int  not null check (cantidad >= 0),
  primary key (modulo, carga_id, codigo, de_id, a_id)
);
