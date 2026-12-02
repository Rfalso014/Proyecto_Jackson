-- Crea el usuario y la base de datos del Asistente de Compras en PostgreSQL 18.
-- Ejecútalo UNA vez como superusuario (postgres), por ejemplo:
--   & "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -p 5432 -f db\crear-base.sql
-- Antes de ejecutarlo, cambia CAMBIA_ESTA_CONTRASEÑA por una contraseña tuya
-- y pon esa misma contraseña en el archivo app\.env (DATABASE_URL).

create role asistente with login password 'CAMBIA_ESTA_CONTRASEÑA';
create database asistente_compras owner asistente encoding 'UTF8';

-- Las tablas las crea la app sola la primera vez que arranca (migraciones).
