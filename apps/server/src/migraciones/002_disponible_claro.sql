-- Claro: cuántas unidades tenía Claro disponibles de lo que se pidió (para saber cuánto mover entre tiendas)
alter table pedido_lineas add column if not exists disponible int;
