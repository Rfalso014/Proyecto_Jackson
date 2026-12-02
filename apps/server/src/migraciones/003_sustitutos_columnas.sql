-- Sustitutos (EP y Accesorios): modelos parecidos que se compran mirando el stock del grupo
create table if not exists sustitutos (
  modulo    text not null,
  modelo_id text not null,
  grupo     int  not null,
  primary key (modulo, modelo_id)
);

-- Columnas de los reportes del ERP que no son tiendas (se ignoran al cargar)
create table if not exists columnas_ignoradas (
  nombre text primary key
);
