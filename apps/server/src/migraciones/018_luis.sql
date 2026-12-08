-- Conexión con la web de Luis: cada envío de sugerencias de traslado y lo que respondió Luis.
-- La llave de la API NO se guarda aquí: vive solo en app\.env (LUIS_API_LLAVE).
create table if not exists luis_envios (
  id         serial primary key,
  cuando     timestamptz not null default now(),
  filas      int not null,                         -- traslados enviados
  equipos    int not null,                         -- suma de las cantidades
  ok         boolean not null,
  recibidas  int,                                  -- lo que Luis dijo que recibió
  cambiaron  boolean,                              -- false = Luis ya tenía esa misma lista
  mensaje    text not null default '',             -- el error, si lo hubo
  usuario    text
);
