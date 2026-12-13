// Genera supabase/migrations/..._pleamar_seed.sql desde shared/src/world.ts
import { writeFileSync } from 'node:fs';
import { COVES, NODES } from '../shared/src/world.ts';

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const coves = COVES.map((c) => `  (${c.id}, ${q(c.name)}, ${c.x}, ${c.y}, ${c.zone}, ${q(c.recurso)})`).join(',\n');
const nodes = NODES.map((n) => `  (${n.id}, ${q(n.kind)}, ${n.recurso ? q(n.recurso) : 'null'}, ${n.x}, ${n.y}, ${n.tidal}, ${n.amount})`).join(',\n');

const sql = `-- Generado por scripts/gen-seed.ts. No editar a mano: corre \`npm run gen:seed\`.
insert into public.coves (id, name, x, y, zone, recurso) values
${coves}
on conflict (id) do update set name = excluded.name, x = excluded.x, y = excluded.y, zone = excluded.zone, recurso = excluded.recurso;

insert into public.nodes (id, kind, recurso, x, y, tidal, amount) values
${nodes}
on conflict (id) do update set kind = excluded.kind, recurso = excluded.recurso, x = excluded.x, y = excluded.y, tidal = excluded.tidal, amount = excluded.amount;
`;
writeFileSync(new URL('../supabase/migrations/20261213000002_pleamar_seed.sql', import.meta.url), sql);
console.log(`coves: ${COVES.length}, nodes: ${NODES.length}`);
