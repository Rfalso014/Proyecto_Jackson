-- Esquema inicial del Asistente de Compras y Traslados

create table if not exists tiendas (
  id        serial primary key,
  erp       text not null unique,          -- nombre exacto en el ERP
  alias     text[] not null default '{}',  -- otros nombres con que aparece en los reportes
  corto     text not null,
  zona      text not null,                 -- Metro | Norte | Almacén
  ciudad    text not null default '',
  lat       double precision,
  lng       double precision,
  activa    boolean not null default true, -- false = cerrada: solo dona
  especial  boolean not null default false,-- Call Center
  direccion text,
  link      text
);

create table if not exists rutas (
  a      int not null references tiendas(id) on delete cascade,
  b      int not null references tiendas(id) on delete cascade,
  seg    int not null,
  m      int not null,
  geo    jsonb,
  fuente text,
  primary key (a, b)
);

create table if not exists cargas (
  id                 serial primary key,
  modulo             text not null,
  creado             timestamptz not null default now(),
  desde              date,
  hasta              date,
  dias               int not null,
  nombre_ventas      text,
  nombre_existencia  text,
  archivo_ventas     bytea,
  archivo_existencia bytea,
  resumen            jsonb not null default '{}'
);
create index if not exists cargas_modulo on cargas (modulo, creado desc);

create table if not exists carga_filas (
  carga_id  int not null references cargas(id) on delete cascade,
  codigo    text not null,
  tienda_id int not null references tiendas(id),
  v         numeric not null default 0,
  e         numeric not null default 0,
  primary key (carga_id, codigo, tienda_id)
);

create table if not exists articulos (
  modulo text not null,
  codigo text not null,
  nombre text not null,
  visto  timestamptz not null default now(),
  primary key (modulo, codigo)
);

create table if not exists grupos_manual (
  modulo text not null,
  codigo text not null,
  base   text not null,
  primary key (modulo, codigo)
);

create table if not exists descontinuados (
  modulo text not null,
  codigo text not null,
  primary key (modulo, codigo)
);

create table if not exists pedidos (
  id          serial primary key,
  modulo      text not null,
  estado      text not null default 'borrador',  -- borrador | enviado
  creado      timestamptz not null default now(),
  actualizado timestamptz not null default now(),
  enviado     timestamptz,
  carga_id    int references cargas(id) on delete set null
);

create table if not exists pedido_lineas (
  pedido_id int not null references pedidos(id) on delete cascade,
  codigo    text not null,
  cantidad  int not null,
  origen    text not null,
  reparto   jsonb,                               -- tiendaId -> unidades; null = automático
  primary key (pedido_id, codigo)
);

create table if not exists eventos (
  id      serial primary key,
  creado  timestamptz not null default now(),
  tipo    text not null,
  modulo  text,
  detalle jsonb
);
