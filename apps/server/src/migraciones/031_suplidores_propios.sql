-- Suplidores que la persona agrega con «+ Otro suplidor» en Comprar (los de siempre están en el programa).
create table if not exists suplidores_propios (
  modulo  text not null,
  nombre  text not null,
  creado  timestamptz not null default now(),
  primary key (modulo, nombre)
);
