-- Suplidores por foto: el suplidor manda su lista de precios en una foto (WhatsApp); la app la lee con el OCR de
-- Windows, se revisa y se guarda. Cada foto es una lista con su vigencia; la más nueva de cada suplidor es la que
-- entra en la comparativa (sus filas se copian a precio_items, como los enlaces).
alter table precio_fuentes add column if not exists tipo text not null default 'enlace';

create table if not exists precio_listas (
  id         serial primary key,
  fuente_id  int  not null references precio_fuentes(id) on delete cascade,
  vigencia   date,
  itbis      boolean not null default true,     -- true = los precios de la foto ya traen ITBIS
  foto       bytea,
  foto_tipo  text,
  creado     timestamptz not null default now()
);
create index if not exists precio_listas_fuente on precio_listas (fuente_id, vigencia desc, id desc);

create table if not exists precio_lista_filas (
  lista_id  int  not null references precio_listas(id) on delete cascade,
  orden     int  not null,
  marca     text not null default '',
  modelo    text not null,
  precio    numeric(12,2),                      -- null = «consultar»
  clave     text not null,
  revisada  boolean not null default false,
  duda      text,
  primary key (lista_id, orden)
);
create index if not exists precio_lista_filas_clave on precio_lista_filas (clave);
