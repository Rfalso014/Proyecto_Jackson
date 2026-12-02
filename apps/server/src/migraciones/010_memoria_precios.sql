-- Lo que la persona confirmó en «Por revisar» («Es este» / «No es»): la app lo recuerda por la «huella» del nombre
-- (las palabras que importan, sin orden, mayúsculas, espacios ni «TPA», más la RAM). Si vuelve a llegar algo con la
-- misma huella, de cualquier suplidor o en una foto nueva, se une solo y no se vuelve a preguntar.
create table if not exists precio_memoria (
  modulo    text not null,
  huella    text not null,
  modelo_id text,                     -- null cuando es «No es» (no es ningún equipo de la lista)
  vinculo   text not null check (vinculo in ('confirmado', 'ignorado')),
  ejemplo   text not null,            -- cómo venía escrito la vez que se confirmó
  creado    timestamptz not null default now(),
  primary key (modulo, huella)
);
