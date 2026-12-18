import 'dotenv/config';
import { closeDatabase, initDatabase } from '../db.ts';
import { authService } from '../services/authService.ts';

function readCliFlag(flagName: string): string | undefined {
  const prefix = `--${flagName}=`;
  const eqArg = process.argv.find((arg) => arg.startsWith(prefix));
  if (eqArg) {
    return eqArg.slice(prefix.length);
  }
  const idx = process.argv.indexOf(`--${flagName}`);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

async function main() {
  await initDatabase({ seed: false });
  try {
    const outcome = await authService.ensureFirstSuperAdminAtDeploy({
      email: readCliFlag('email'),
      password: readCliFlag('password'),
      fullName: readCliFlag('full-name'),
      phone: readCliFlag('phone'),
    });

    if (outcome.status === 'CREATED') {
      console.log(
        `[SuperAdmin] Premier Super-Administrateur créé et verrouillé avec succès (${outcome.email}, id=${outcome.userId}).`,
      );
      if (process.env.SUPERADMIN_INIT_PASSWORD) {
        console.log(
          '[SuperAdmin] Recommandation : retirez SUPERADMIN_INIT_PASSWORD des variables d’environnement après ce premier déploiement.',
        );
      }
      return;
    }

    if (outcome.status === 'ALREADY_INITIALIZED') {
      console.log(
        `[SuperAdmin] Aucune action requise : l’initialisation Super-Admin est déjà effectuée (${outcome.reason}).`,
      );
      return;
    }

    console.log(
      '[SuperAdmin] Aucun Super-Admin actif détecté et variables SUPERADMIN_INIT_EMAIL / SUPERADMIN_INIT_PASSWORD absentes. Utilisez ces variables (ou --email / --password) ou la page /activer-premier-super-admin avec SUPERADMIN_BOOTSTRAP_SECRET.',
    );
  } finally {
    await closeDatabase();
  }
}

main().catch((err) => {
  console.error(
    '[SuperAdmin] Échec de l’initialisation :',
    err instanceof Error ? err.message : err,
  );
  process.exit(1);
});
