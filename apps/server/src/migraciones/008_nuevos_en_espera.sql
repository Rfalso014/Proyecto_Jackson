-- Lo que llega solo (el bot o la carpeta de entrada) queda en espera hasta que se pulsa «Colocar los nuevos».
-- Mientras tanto la app sigue con los datos que tenía; al colocarlos, los anteriores pasan al histórico.
alter table cargas add column if not exists colocada boolean not null default true;
alter table cargas add column if not exists origen text;
create index if not exists cargas_modulo_colocada on cargas (modulo, colocada, creado desc);

alter table erp_listas add column if not exists colocada boolean not null default true;
alter table erp_listas add column if not exists archivo bytea;
