-- Papelera: lo que se quita (por ahora, suplidores con sus listas, fotos y precios) se guarda aquí 30 días
-- y se puede restaurar tal cual. Pasados los 30 días se borra solo.
create table if not exists papelera (
  id       serial primary key,
  tipo     text not null,                -- suplidor
  grupo    text,                         -- claro | otros
  nombre   text not null,
  detalle  text,
  datos    jsonb not null,               -- { tabla: [filas] } en el orden en que se restauran
  borrado  timestamptz not null default now()
);
create index if not exists papelera_borrado on papelera (borrado);
