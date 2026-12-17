-- Cuentas pedidas desde la pantalla de entrada («Crear cuenta»): quedan desactivadas y pendientes
-- hasta que un «comprador» las aprueba (Ajustes → Usuarios) o las rechaza.
alter table usuarios add column if not exists pendiente boolean not null default false;
