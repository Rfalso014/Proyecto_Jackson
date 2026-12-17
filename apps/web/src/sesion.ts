import type { QueryClient } from '@tanstack/react-query';

/** Al entrar, salir o crear el primer usuario: se olvidan los datos de la sesión anterior y se vuelve a preguntar quién es.
    (Antes se usaba qc.clear(), que borra también la consulta «sesion» sin avisar a la pantalla: no entraba hasta recargar.) */
export async function cambioDeSesion(qc: QueryClient) {
  qc.removeQueries({ predicate: x => x.queryKey[0] !== 'sesion' });
  await qc.refetchQueries({ queryKey: ['sesion'] });
}
