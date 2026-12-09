-- Enlace para Luis (9 dic 2026): la web de Jackson puede estar en cualquier PC. Luis pega en su web un enlace de esta PC
-- (dirección + clave al azar) y su web lee de aquí la Ruta. Crear uno nuevo deja sin servir el anterior.
create table if not exists enlace_luis (
  id      int primary key default 1 check (id = 1),
  clave   text not null,
  creado  timestamptz not null default now()
);
