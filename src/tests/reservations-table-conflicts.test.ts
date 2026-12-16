import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDatabase, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';

let server: http.Server;
let baseUrl: string;

async function req(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

test.before(async () => {
  await initTestDatabase(':memory:');
  server = http.createServer(createExpressApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  await closeDatabase();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('Assigned reservations enforce table capacity and reject overlapping time slots', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = login.data.token as string;

  const tablesResponse = await req('/api/restaurant/tables', { token });
  assert.equal(tablesResponse.status, 200);
  const table = (tablesResponse.data.tables as Array<{ id: string; capacity: number }>)[0];
  assert.ok(table, 'The seeded restaurant must expose at least one table');

  const startAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
  const createReservation = (offsetMinutes: number, extra: Record<string, unknown> = {}) =>
    req('/api/restaurant/reservations', {
      method: 'POST',
      token,
      body: {
        customerName: 'Client test réservation',
        customerPhone: '+2250700000000',
        partySize: 2,
        reservedAt: new Date(startAt.getTime() + offsetMinutes * 60_000).toISOString(),
        durationMinutes: 120,
        tableId: table.id,
        ...extra,
      },
    });

  const first = await createReservation(0);
  assert.equal(first.status, 201);
  const firstId = first.data.id as string;

  const overlapping = await createReservation(60);
  assert.equal(overlapping.status, 409);

  const afterSlot = await createReservation(120);
  assert.equal(afterSlot.status, 201);

  const tooManyGuests = await createReservation(300, {
    partySize: Number(table.capacity) + 1,
  });
  assert.equal(tooManyGuests.status, 409);

  const unassigned = await req('/api/restaurant/reservations', {
    method: 'POST',
    token,
    body: {
      customerName: 'Client à affecter',
      customerPhone: '+2250700000001',
      partySize: 2,
      reservedAt: new Date(startAt.getTime() + 150 * 60_000).toISOString(),
      durationMinutes: 120,
    },
  });
  assert.equal(unassigned.status, 201);

  const conflictingAssignment = await req(
    `/api/restaurant/reservations/${unassigned.data.id}`,
    {
      method: 'PATCH',
      token,
      body: { tableId: table.id },
    },
  );
  assert.equal(conflictingAssignment.status, 409);

  const cancel = await req(`/api/restaurant/reservations/${firstId}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'CANCELLED' },
  });
  assert.equal(cancel.status, 200);

  const releasedSlot = await createReservation(0);
  assert.equal(releasedSlot.status, 201);

  // A seated reservation keeps the table occupied until staff explicitly
  // completes the visit. Completion releases the slot for the next booking.
  const seated = await req(`/api/restaurant/reservations/${releasedSlot.data.id}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'SEATED' },
  });
  assert.equal(seated.status, 200);
  const whileSeated = await createReservation(30);
  assert.equal(whileSeated.status, 409);

  const completed = await req(`/api/restaurant/reservations/${releasedSlot.data.id}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'COMPLETED' },
  });
  assert.equal(completed.status, 200);
  const afterCompletion = await createReservation(-30);
  assert.equal(afterCompletion.status, 201);

  // Competing requests for the same table and interval must serialize on the
  // table row: only one reservation can win.
  const [raceA, raceB] = await Promise.all([
    createReservation(600),
    createReservation(600),
  ]);
  assert.deepEqual(
    [raceA.status, raceB.status].sort((a, b) => a - b),
    [201, 409],
  );
});
