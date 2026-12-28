-- Accesorios que son el mismo producto con otro código (los enlaza la persona a mano).
-- Va por código, así que sigue valiendo con cada reporte nuevo. El principal es el que sale en el pedido.
create table if not exists enlaces_accesorios (
  codigo     text primary key,
  principal  text not null,
  creado     timestamptz not null default now(),
  check (codigo <> principal)
);
create index if not exists enlaces_accesorios_principal on enlaces_accesorios (principal);
