-- Modelos marcados como "revisados" en un pedido (se limpian solos al empezar un pedido nuevo)
create table if not exists pedido_revisados (
  pedido_id int  not null references pedidos(id) on delete cascade,
  modelo_id text not null,
  primary key (pedido_id, modelo_id)
);

-- Qué hacer con un parado sin destino en una carga: moverlo a una tienda (o al almacén) o dejarlo
create table if not exists parado_decisiones (
  modulo     text not null,
  carga_id   int  not null references cargas(id) on delete cascade,
  codigo     text not null,
  tienda_id  int  not null,
  accion     text not null check (accion in ('mover', 'dejar')),
  destino_id int,
  primary key (modulo, carga_id, codigo, tienda_id)
);

-- Precios de suplidores: enlaces (Claro va aparte: Claro solo permite comprarle a Claro)
create table if not exists precio_fuentes (
  id      serial primary key,
  nombre  text not null,
  url     text not null,
  grupo   text not null check (grupo in ('claro', 'otros')),
  activo  boolean not null default true,
  estado  text,
  detalle text,
  leida   timestamptz,
  creado  timestamptz not null default now()
);

-- Productos leídos en cada enlace y a qué modelo corresponden
create table if not exists precio_items (
  id        serial primary key,
  fuente_id int  not null references precio_fuentes(id) on delete cascade,
  nombre    text not null,
  precio    numeric(12,2) not null,
  visto     timestamptz not null default now(),
  modulo    text,
  modelo_id text,
  vinculo   text not null default 'pendiente' check (vinculo in ('pendiente', 'confirmado', 'ignorado')),
  unique (fuente_id, nombre)
);

-- Cada vez que cambia un precio
create table if not exists precio_historial (
  item_id int not null references precio_items(id) on delete cascade,
  precio  numeric(12,2) not null,
  visto   timestamptz not null default now()
);
