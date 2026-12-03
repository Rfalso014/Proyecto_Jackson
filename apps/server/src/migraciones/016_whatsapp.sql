-- WhatsApp Web en «Comparativa de precios»: la app lee los chats de los números agregados y trae las fotos de
-- listas de precios que mandan los suplidores. Cada foto pasa por el lector y la revisión de siempre.
create table if not exists whatsapp_numeros (
  id         serial primary key,
  numero     text not null unique,                 -- solo dígitos, con el código del país (1809…)
  nombre     text not null default '',             -- quién es: vendedor, oficina…
  fuente_id  int references precio_fuentes(id) on delete set null,   -- suplidor por foto (vacío = se elige al revisar)
  creado     timestamptz not null default now()
);

create table if not exists whatsapp_fotos (
  id         serial primary key,
  mensaje_id text not null unique,                 -- id del mensaje en WhatsApp: no se trae dos veces
  numero     text not null,
  fecha      timestamptz not null,                 -- cuándo llegó el mensaje
  texto      text not null default '',
  foto       bytea,                                -- se borra al leerla o descartarla (la lista guarda su copia)
  foto_tipo  text,
  huella     text,                                 -- md5 de la foto: la misma foto reenviada no se trae otra vez
  estado     text not null default 'nueva' check (estado in ('nueva', 'leida', 'descartada')),
  lista_id   int references precio_listas(id) on delete set null,
  creado     timestamptz not null default now()
);
create index if not exists whatsapp_fotos_estado on whatsapp_fotos (estado, fecha desc);
create index if not exists whatsapp_fotos_huella on whatsapp_fotos (huella);
