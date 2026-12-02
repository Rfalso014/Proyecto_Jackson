-- Login opcional: mientras no haya usuarios, la app sigue abierta en la red local
create table if not exists usuarios (
  id      serial primary key,
  usuario text not null unique,
  nombre  text not null,
  rol     text not null default 'comprador',   -- comprador (todo) | almacen (solo consulta)
  hash    text not null,                         -- scrypt con sal
  activo  boolean not null default true,
  creado  timestamptz not null default now()
);

create table if not exists sesiones (
  token      text primary key,                   -- se guarda el hash del token, no el token
  usuario_id int not null references usuarios(id) on delete cascade,
  creado     timestamptz not null default now(),
  expira     timestamptz not null
);

alter table eventos add column if not exists usuario text;
