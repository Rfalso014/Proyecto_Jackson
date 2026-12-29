-- El suplidor ya no se pone solo si no tiene precio del modelo. En los pedidos sin enviar se quita el que salía puesto por defecto
-- (no se puede saber si lo elegiste tú); la web lo vuelve a poner sola cuando ese suplidor sí tiene precio. Lo enviado no se toca.
update pedido_lineas l set origen = '' from pedidos p
 where p.id = l.pedido_id and p.estado in ('borrador', 'reemplazado')
   and ((p.modulo = 'ep' and l.origen = 'YO SMART') or (p.modulo = 'acc' and l.origen in ('YO SMART', 'BTS')));
