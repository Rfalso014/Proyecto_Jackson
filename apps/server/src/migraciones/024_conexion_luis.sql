-- Conexión con Luis puesta desde Ajustes (9 dic 2026): la dirección de la API de Luis y la llave de Jackson, en el servidor.
-- Así cada PC donde esté la web de Jackson recibe y envía sin tocar el .env. La llave nunca vuelve al navegador.
-- Si no hay fila, se usa lo del .env (LUIS_API_URL / LUIS_API_LLAVE).
create table if not exists conexion_luis (
  id          int primary key default 1 check (id = 1),
  url         text not null,
  llave       text not null default '',
  actualizado timestamptz not null default now()
);
