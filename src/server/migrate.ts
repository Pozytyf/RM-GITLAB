import { closeDatabase, getKnex, runKnexMigrationsWithLock } from './knex.ts';

async function main() {
  const command = process.argv[2] || 'latest';
  const knex = getKnex();

  try {
    if (command === 'rollback') {
      const [batch, log] = await knex.migrate.rollback();
      console.log(`Knex rollback batch ${batch}:`, log);
    } else if (command === 'status') {
      const [completed, pending] = await knex.migrate.list();
      console.log('Completed migrations:', completed);
      console.log('Pending migrations:', pending);
    } else {
      await runKnexMigrationsWithLock(knex);
      const [completed] = await knex.migrate.list();
      console.log(`Knex migrate:latest OK (${completed.length} migrations appliquées).`);
    }
  } finally {
    await closeDatabase();
  }
}

main().catch((err) => {
  console.error('Migration error:', err);
  process.exit(1);
});
