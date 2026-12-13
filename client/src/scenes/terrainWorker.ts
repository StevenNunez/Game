// Calcula el terreno del mapa fuera del hilo principal para no congelar la pantalla.
import { computeTerrain } from './terrainGen';

const { base, low } = computeTerrain();
(self as unknown as Worker).postMessage({ base, low }, [base.buffer, low.buffer]);
