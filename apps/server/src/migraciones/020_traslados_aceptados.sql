-- Traslados que Jackson aceptó en «Qué mover», con la cantidad que eligió. Solo esto se le envía a Luis.
-- No depende de la carga: sigue aceptado hasta que se quita.
create table if not exists traslado_aceptados (
  modulo      text not null,
  codigo      text not null,
  de_id       int  not null references tiendas(id) on delete cascade,
  a_id        int  not null references tiendas(id) on delete cascade,
  cantidad    int  not null check (cantidad > 0),
  modelo      text,                       -- nombre y color, como se le manda a Luis
  motivo      text,
  actualizado timestamptz not null default now(),
  primary key (modulo, codigo, de_id, a_id)
);
