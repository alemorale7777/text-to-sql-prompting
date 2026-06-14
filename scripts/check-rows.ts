import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const db = new DatabaseSync(':memory:');
db.exec(readFileSync(join(dir, 'schema.sql'), 'utf8'));
db.exec(readFileSync(join(dir, 'seed.sql'), 'utf8'));
const qs = JSON.parse(readFileSync(join(dir, 'questions.json'), 'utf8')) as { id: string; goldSql: string }[];
const empty: string[] = [];
for (const q of qs) {
  const r = db.prepare(q.goldSql).all();
  if (r.length === 0) empty.push(q.id);
}
console.log(`total ${qs.length} | empty-result: ${empty.length ? empty.join(',') : 'NONE'}`);
db.close();
