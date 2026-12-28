-- «Comprar» empieza vacío con cada importación de ventas y existencia (ver vaciarPedidoActual en datos.ts).
-- Una sola vez, al actualizar: lo que quedó puesto de importaciones anteriores pasa a «reemplazado». No se borra.
update pedidos p set estado = 'reemplazado'
 where estado = 'borrador' and exists (select 1 from pedido_lineas l where l.pedido_id = p.id);
