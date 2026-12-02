-- Especialidad de marca (del análisis de ventas): unidades vendidas por tienda y marca, y la marca de cada código.
create table if not exists ventas_marca (
  modulo    text not null,
  tienda_id int not null,
  marca     text not null,
  unidades  int not null,
  primary key (modulo, tienda_id, marca)
);
create table if not exists marca_articulo (
  modulo  text not null,
  codigo  text not null,
  marca   text not null,
  primary key (modulo, codigo)
);
