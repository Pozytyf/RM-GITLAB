import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createExpressApp } from '../server/app.ts';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import { createKnexInstance, runKnexMigrationsWithLock, setKnexInstance } from '../server/knex.ts';
import { authService } from '../server/services/authService.ts';

async function withTempEnv(
  vars: Record<string, string | undefined>,
  fn: () => void | Promise<void>,
): Promise<void> {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = vars[k];
    }
  }
  try {
    await fn();
  } finally {
    for (const k of Object.keys(prev)) {
      if (prev[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = prev[k];
      }
    }
  }
}

async function initUnseededInMemoryDb() {
  await closeDatabase();
  const kx = createKnexInstance({ filename: ':memory:', forceSqlite: true });
  setKnexInstance(kx);
  await runKnexMigrationsWithLock(kx);
  return kx;
}

test('deploy Super-Admin procedure skips cleanly when env vars are unset and rejects partial or weak configs', async () => {
  await withTempEnv(
    {
      NODE_ENV: 'production',
      JWT_SECRET: 's'.repeat(64),
      SUPERADMIN_INIT_EMAIL: undefined,
      SUPERADMIN_INIT_PASSWORD: undefined,
      SUPERADMIN_INIT_FULL_NAME: undefined,
    },
    async () => {
      await initUnseededInMemoryDb();
      try {
        const skipped = await authService.ensureFirstSuperAdminAtDeploy();
        assert.deepEqual(skipped, { status: 'SKIPPED_NOT_CONFIGURED' });

        await assert.rejects(
          () => authService.ensureFirstSuperAdminAtDeploy({ email: 'root@restomax.ci' }),
          /incomplète/i,
        );

        await assert.rejects(
          () =>
            authService.ensureFirstSuperAdminAtDeploy({
              email: 'invalid-email',
              password: 'StrongDeployPassword2026!',
            }),
          /adresse e-mail valide/i,
        );

        await assert.rejects(
          () =>
            authService.ensureFirstSuperAdminAtDeploy({
              email: 'root@restomax.ci',
              password: 'RestoMax2026!',
            }),
          /démonstration est interdit/i,
        );

        await assert.rejects(
          () =>
            authService.ensureFirstSuperAdminAtDeploy({
              email: 'root@restomax.ci',
              password: 'short12345',
            }),
          /au moins 12 caractères/i,
        );
      } finally {
        await closeDatabase();
      }
    },
  );
});

test('deploy Super-Admin procedure creates & locks first Super-Admin idempotently on fresh production DB', async () => {
  await withTempEnv(
    {
      NODE_ENV: 'production',
      JWT_SECRET: 'p'.repeat(64),
      SUPERADMIN_INIT_EMAIL: 'ops-admin@restomax.ci',
      SUPERADMIN_INIT_PASSWORD: 'DeploySuperSecret2026!',
      SUPERADMIN_INIT_FULL_NAME: 'Administrateur Déploiement',
      SUPERADMIN_INIT_PHONE: '+2250700000001',
    },
    async () => {
      await initUnseededInMemoryDb();
      try {
        const app = createExpressApp();

        const created = await authService.ensureFirstSuperAdminAtDeploy();
        assert.equal(created.status, 'CREATED');
        if (created.status === 'CREATED') {
          assert.equal(created.email, 'ops-admin@restomax.ci');
        }

        // Subsequent runs / container restarts must be idempotent no-ops even if env vars differ
        const rerun = await authService.ensureFirstSuperAdminAtDeploy({
          email: 'other-admin@restomax.ci',
          password: 'AnotherSuperSecret2026!',
        });
        assert.deepEqual(rerun, { status: 'ALREADY_INITIALIZED', reason: 'LOCKED' });

        // Web bootstrap is now locked
        const statusRes = await request(app).get('/api/auth/superadmin-activation/status');
        assert.equal(statusRes.status, 200);
        assert.equal(statusRes.body.eligible, false);
        assert.equal(statusRes.body.locked, true);
        assert.equal(statusRes.body.mode, 'LOCKED');

        // Provisioned Super-Admin can authenticate
        const loginRes = await request(app)
          .post('/api/auth/login')
          .send({ email: 'ops-admin@restomax.ci', password: 'DeploySuperSecret2026!' });
        assert.equal(loginRes.status, 200);
        assert.equal(loginRes.body.user.role, 'SUPER_ADMIN');
        assert.equal(loginRes.body.user.fullName, 'Administrateur Déploiement');

        const kx = getKnex();
        const saRows = await kx('users').where({ global_role: 'SUPER_ADMIN' });
        assert.equal(saRows.length, 1);
      } finally {
        await closeDatabase();
      }
    },
  );
});

test('deploy Super-Admin procedure revokes demo superadmin when claiming over seeded DB and blocks email collisions', async () => {
  await withTempEnv(
    {
      NODE_ENV: 'development',
      JWT_SECRET: 'd'.repeat(64),
      SUPERADMIN_INIT_EMAIL: undefined,
      SUPERADMIN_INIT_PASSWORD: undefined,
    },
    async () => {
      await initTestDatabase(':memory:');
      try {
        const app = createExpressApp();

        // Collision with existing seeded owner account must fail
        await assert.rejects(
          () =>
            authService.ensureFirstSuperAdminAtDeploy({
              email: 'proprietaire@lesillage.ci',
              password: 'DeploySuperSecret2026!',
            }),
          /existe déjà/i,
        );

        const created = await authService.ensureFirstSuperAdminAtDeploy({
          email: 'fondateur-deploy@restomax.ci',
          password: 'DeploySuperSecret2026!',
          fullName: 'Fondateur Déploiement',
        });
        assert.equal(created.status, 'CREATED');

        // Demo superadmin must now be suspended
        const demoLogin = await request(app)
          .post('/api/auth/login')
          .send({ email: 'superadmin@restomax.ci', password: 'RestoMax2026!' });
        assert.equal(demoLogin.status, 403);
      } finally {
        await closeDatabase();
      }
    },
  );
});
