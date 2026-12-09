-- Envío automático a Luis (9 dic 2026): la Ruta se manda sola por la API cuando cambia.
-- huella = sha256 de la lista enviada (para no mandar dos veces lo mismo); automatico = lo mandó la web sola, no el botón.
alter table luis_envios add column if not exists huella text;
alter table luis_envios add column if not exists automatico boolean not null default false;

-- la cobertura (días) con la que se arma la Ruta: la última que se usó en la web
create table if not exists luis_auto (
  id   int primary key default 1 check (id = 1),
  cob  int not null default 15
);
