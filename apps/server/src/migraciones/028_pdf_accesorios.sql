-- Listas de suplidores en PDF (catálogos de accesorios): cada producto trae su código, y con él se une a la lista del ERP.
-- «nota»: lo demás que dice la ficha (precio por caja, precio de venta). «agotado»: está en el catálogo pero sin precio.
alter table precio_lista_filas add column if not exists codigo  text;
alter table precio_lista_filas add column if not exists nota    text;
alter table precio_lista_filas add column if not exists agotado boolean not null default false;
alter table precio_lista_filas add column if not exists pagina  int;
alter table precio_items       add column if not exists codigo  text;

-- El costo de los accesorios (report_xls, columna «costo», sin ITBIS): en Accesorios los suplidores se comparan
-- contra lo que te cuesta, no contra tu precio de venta. Los que ya había son todos de Claro.
alter table erp_costos add column if not exists modulo text not null default 'claro';
alter table erp_costos drop constraint if exists erp_costos_pkey;
alter table erp_costos add primary key (modulo, codigo);
