-- Lo aprendido de cómo reparte la persona (sus Excel de distribución y los repartos cambiados a mano en la app)
-- y de las ventas por mes (análisis de ventas). Una fila por distribución, módulo y tienda.
create table if not exists reparto_habitos (
  fuente      text not null,               -- excel | app
  referencia  text not null,               -- nombre del archivo, o «pedido 12»
  fecha       date not null,
  modulo      text not null,
  tienda_id   int not null,
  recibe      double precision not null default 0,   -- lo que recibió cuando la tienda vendía el artículo
  tocaba      double precision not null default 0,   -- lo que le tocaba por su parte de las ventas
  sin_venta   int not null default 0,                -- artículos que no vendía ni tenía
  muestras    int not null default 0,                -- de esos, a cuántos le mandó algo
  primary key (fuente, referencia, modulo, tienda_id)
);
create index if not exists reparto_habitos_modulo on reparto_habitos (modulo, fecha);

create table if not exists ventas_mes (
  modulo    text not null,
  mes       text not null,                 -- AAAA-MM
  unidades  int not null,
  dias      int not null,                  -- días del mes con datos
  primary key (modulo, mes)
);

-- interruptores de Ajustes por módulo (todo encendido si no hay fila)
create table if not exists reparto_config (
  modulo     text primary key,
  sesgo      boolean not null default true,
  muestras   boolean not null default true,
  temporada  boolean not null default true
);
