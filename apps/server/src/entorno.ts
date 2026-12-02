/* Carga app\.env sin importar desde qué carpeta se arranque (npm -w, servicio de Windows, etc.). */
import { config } from 'dotenv';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

config({ path: join(dirname(fileURLToPath(import.meta.url)), '../../../.env'), quiet: true });
