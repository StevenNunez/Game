import type { GameEvent } from './api';
import { EDIFICIO_INFO, type Edificio } from '@pleamar/shared/rules';

// Convierte los eventos de la base de datos en un relato corto.
// Más adelante un modelo de IA podría redactarlo con más estilo.

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export function when(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const h = d.getHours();
  const parte = h < 6 ? 'de madrugada' : h < 12 ? 'en la mañana' : h < 19 ? 'en la tarde' : 'en la noche';
  const dayDiff = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (dayDiff === 0) return h < 6 ? 'Hoy de madrugada' : `Hoy ${parte}`;
  if (dayDiff === 1) return h < 6 ? 'Anoche, de madrugada' : `Ayer ${parte}`;
  if (dayDiff < 7) return `El ${DIAS[d.getDay()]} ${parte}`;
  return `El ${d.getDate()} de ${d.toLocaleString('es', { month: 'long' })}`;
}
function startOfDay(d: Date) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }

export function lootText(loot: Record<string, number> | null | undefined): string {
  if (!loot) return '';
  const parts = (['oro', 'madera', 'piedra', 'sal', 'cobre', 'viveres'] as const)
    .filter((r) => Number(loot[r]) > 0)
    .map((r) => `${Math.floor(Number(loot[r]))} de ${r === 'viveres' ? 'víveres' : r}`);
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0];
  return parts.slice(0, -1).join(', ') + ' y ' + parts[parts.length - 1];
}

export interface Decision { label: string; action: 'vengarse' | 'puerto' | 'ordenes' | 'expediciones' | 'guaridas' | 'colonias' | 'temporada' | 'cofradia'; cove?: number }

export function narrate(e: GameEvent): { text: string; decisions?: Decision[] } {
  const d = e.data ?? {};
  const w = when(e.at);
  switch (e.kind) {
    case 'fundacion':
      return { text: `La noche en que el mar se retiró, tu tribu bajó de los cerros y encendió el primer fuego en ${d.cove}. La costa estaba vacía.` };
    case 'construccion': {
      const nombre = EDIFICIO_INFO[d.building as Edificio]?.nombre ?? d.building;
      return { text: `${w} terminaron ${d.level === 1 ? 'de levantar' : 'de mejorar'} ${articulo(d.building)} ${nombre} (nivel ${d.level}).` };
    }
    case 'guerreros':
      return { text: `${w} ${d.amount} jóvenes terminaron su entrenamiento y se sumaron a los guerreros.` };
    case 'asalto_recibido': {
      const loot = lootText(d.loot);
      const dec: Decision[] = [
        { label: `Vengarse de ${d.atacante}`, action: 'vengarse', cove: d.atacante_cove },
        { label: 'Reforzar el puerto', action: 'puerto' },
        { label: 'Revisar las órdenes', action: 'ordenes' },
      ];
      if (d.resultado === 'defendido') {
        return {
          text: `${w} ${d.atacante} bajó con ${d.troops} guerreros sobre tu caleta. Los tuyos los rechazaron: cayeron ${d.perdidas_atacante} de ellos y ${d.perdidas} de los nuestros.`,
          decisions: dec,
        };
      }
      if (d.resultado === 'escondido') {
        return {
          text: `${w} el vigía vio venir a ${d.troops} guerreros de ${d.atacante}. Como ordenaste, escondimos la carga en la bodega y evacuamos.` +
            (loot ? ` Se llevaron ${loot}.` : ' Se fueron con las manos vacías.') +
            (d.muralla_danada ? ' Dejaron la muralla dañada.' : '') + ' El puerto queda protegido por 24 horas.',
          decisions: dec,
        };
      }
      return {
        text: `${w} ${d.atacante} asaltó tu caleta con ${d.troops} guerreros. La defensa no bastó: perdimos ${d.perdidas} guerreros` +
          (loot ? ` y se llevaron ${loot}.` : '.') + (d.muralla_danada ? ' La muralla quedó dañada.' : '') +
          ' El puerto queda protegido por 24 horas.',
        decisions: dec,
      };
    }
    case 'asalto': {
      const loot = lootText(d.loot);
      if (d.resultado === 'defendido') {
        return { text: `${w} tu partida de ${d.troops} guerreros fue rechazada en ${d.objetivo}. Perdimos ${d.perdidas}.` };
      }
      const intro = d.resultado === 'escondido'
        ? `${w} tu partida llegó a ${d.objetivo} y la encontró vacía: habían escondido la carga y huido.`
        : `${w} tu partida cayó sobre ${d.objetivo} y venció a sus defensores (perdimos ${d.perdidas}).`;
      return { text: `${intro} ${loot ? `Cargaron ${loot} para el regreso.` : 'No encontraron nada que valiera la pena.'}` };
    }
    case 'asalto_frustrado':
      return { text: `${w} tu partida llegó a ${d.objetivo}, pero el puerto estaba protegido. Vuelven sin pelear.` };
    case 'regreso': {
      const loot = lootText(d.loot);
      return { text: `${w} volvieron a casa ${d.survivors} guerreros${loot ? `, cargando ${loot}` : ''}.` };
    }
    case 'venta': {
      const vendido = lootText({ piedra: d.piedra, cobre: d.cobre });
      const parts: string[] = [];
      if (vendido) parts.push(`le vendimos ${vendido} al mercader por ${d.sal_ganada} de sal`);
      if (d.sal) parts.push(`cambiamos ${d.sal} de sal sobrante por ${d.compra_cant} de ${d.compra}`);
      return { text: `${w}, como ordenaste, ${parts.join(' y ')}.` };
    }
    case 'reparacion':
      return { text: `${w} se reparó la muralla, como ordenaste (${d.costo} de piedra).` };
    case 'hallazgo':
      return {
        text: `${w} saliste a buscar ${d.kind === 'veta' ? 'en las vetas que deja la bajamar' : 'entre los restos de un barco que nadie de este mundo construyó'} y volviste con ${lootText(d.gained)}.`,
      };
    case 'marea':
      return {
        text: d.low
          ? `${w} el mar se retiró: los bancos de arena y las quebradas quedaron al descubierto.`
          : `${w} volvió la pleamar y cubrió los caminos de arena.`,
      };
    case 'mercenarios':
      return { text: `${w} pagaste ${d.oro} de oro y ${d.guerreros} mercenarios de los cerros se sumaron a tus guerreros.` };
    case 'hambre':
      return {
        text: `${w} se acabaron los víveres. La gente trabaja con hambre: todo rinde a la mitad y nadie nuevo llega a la caleta.`,
        decisions: [{ label: 'Mandar a pescar', action: 'expediciones' }],
      };
    case 'expedicion': {
      const q = `${Math.floor(d.amount)} de ${d.destino === 'viveres' ? 'víveres' : d.destino}`;
      if (d.destino === 'oro' && !d.amount) return { text: `${w} volvieron ${d.people} de los tuyos de las quebradas. Esta vez el agua no dejó ni una pepita.` };
      const que = ({ oro: 'de lavar oro en las quebradas', madera: 'de talar en el monte', viveres: 'de pescar y mariscar', sal: 'de las salinas', piedra: 'de la cantera del cerro', cobre: 'de las vetas de cobre' } as Record<string, string>)[d.destino] ?? '';
      return {
        text: d.robado
          ? `${w} volvieron ${d.people} de los tuyos ${que}. En el camino los asaltaron unos forajidos: solo salvaron ${q}.`
          : `${w} volvieron ${d.people} de los tuyos ${que}, cargando ${q}.`,
        decisions: d.robado ? [{ label: 'Ver las guaridas', action: 'guaridas' }] : undefined,
      };
    }
    case 'guarida': {
      const quien = d.tipo === 'piratas' ? 'los piratas' : 'los forajidos';
      return d.resultado === 'ganada'
        ? { text: `${w} tus ${d.troops} guerreros cayeron sobre ${d.guarida} y desbarataron a ${quien} (perdimos ${d.perdidas}). Encontraron su escondite: ${lootText(d.loot) || 'nada'}.` }
        : { text: `${w} tus ${d.troops} guerreros atacaron ${d.guarida}, pero ${quien} eran demasiados. Perdimos ${d.perdidas}.`, decisions: [{ label: 'Entrenar más guerreros', action: 'puerto' }] };
    }
    case 'regreso_guarida': {
      const loot = lootText(d.loot);
      return { text: `${w} volvieron ${d.survivors} guerreros de la guarida${loot ? `, cargando ${loot}` : ''}.` };
    }
    case 'piratas': {
      const quien = d.tipo === 'piratas' ? `Piratas de ${d.guarida}` : `Forajidos de ${d.guarida}`;
      const dec: Decision[] = [{ label: 'Atacar su guarida', action: 'guaridas' }, { label: 'Revisar las órdenes', action: 'ordenes' }];
      if (d.resultado === 'defendido') {
        return { text: `${w} ${quien} cayeron sobre la caleta, unos ${d.strength}. Los tuyos los rechazaron (perdimos ${d.perdidas}) y dejaron atrás ${d.botin} de cobre.`, decisions: dec };
      }
      const loot = lootText(d.loot);
      return {
        text: d.resultado === 'escondido'
          ? `${w} el vigía vio venir a ${d.strength} ${d.tipo}. Como ordenaste, escondimos la carga y evacuamos.${loot ? ` Igual se llevaron ${loot}.` : ' Se fueron con las manos vacías.'}`
          : `${w} ${quien} asaltaron la caleta. Perdimos ${d.perdidas} guerreros${loot ? ` y se llevaron ${loot}` : ''}.${d.muralla_danada ? ' La muralla quedó dañada.' : ''}`,
        decisions: dec,
      };
    }
    case 'colonia':
      return d.resultado === 'fundada'
        ? { text: `${w} tus colonos desembarcaron en ${d.sitio} y levantaron las primeras rucas. Desde hoy juntan ${d.recurso} para la caleta.`, decisions: [{ label: 'Ver colonias', action: 'colonias' }] }
        : { text: `${w} tus colonos llegaron a ${d.sitio}, pero ya no quedaba sitio: otras caletas ocuparon el lugar. Vuelven a casa.`, decisions: [{ label: 'Buscar otro lugar', action: 'colonias' }] };
    case 'carga': {
      const loot = lootText(d.loot);
      return { text: `${w} atracaron ${d.boats} barca${d.boats === 1 ? '' : 's'} desde ${d.sitio}${loot ? `, cargadas con ${loot}` : ''}.` };
    }
    case 'temporada': {
      const ws = (d.winners ?? []) as { place: number; name: string; cove: string; prize: string }[];
      const lista = ws.map((x) => `${x.place}° ${x.name} de ${x.cove} (${x.prize})`).join(', ');
      const yo = d.place ? ` Tu caleta quedó en el lugar ${d.place}°: ¡felicidades!` : '';
      return { text: `${w} terminó la ${d.season}. ${lista ? `Los mejores: ${lista}.` : ''}${yo} El mar se llevó todo y la costa vuelve a empezar.`, decisions: [{ label: 'Ver ranking', action: 'temporada' }] };
    }
    case 'envio':
      return { text: `${w} llegó una balsa de ${d.de}, de tu cofradía, con ${d.cantidad} de ${d.recurso === 'viveres' ? 'víveres' : d.recurso}.`, decisions: [{ label: 'Ir a la cofradía', action: 'cofradia' }] };
    default:
      return { text: `${w}: ${e.kind}` };
  }
}

function articulo(b: string) { return b === 'muralla' || b === 'explotacion' || b === 'fogon' ? 'la' : 'el'; }
