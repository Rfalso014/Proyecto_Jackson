-- Tiendas donde la persona escribió a mano en «Enviar» (ids). Solo esas cuentan para el reparto aprendido:
-- lo que quedó con el reparto sugerido o en 0 sin tocar no es una decisión suya.
alter table pedido_lineas add column if not exists tocadas jsonb;
