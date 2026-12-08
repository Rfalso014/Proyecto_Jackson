-- Antes, una foto igual a otra ya traída se guardaba como «descartada» sin la imagen y no salía nunca.
-- Ahora solo se salta si la misma foto está todavía pendiente: se borran esas repetidas para que «Buscar imágenes» las traiga otra vez.
delete from whatsapp_fotos w
 where w.estado = 'descartada' and w.foto is null and w.lista_id is null
   and exists (select 1 from whatsapp_fotos x where x.huella = w.huella and x.id < w.id);
