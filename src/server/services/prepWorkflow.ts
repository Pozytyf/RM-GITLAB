export type PrepStation = 'KITCHEN' | 'BAR';
export type PrepStatus = 'PENDING' | 'PREPARING' | 'READY' | 'SERVED';

export interface PrepLineState {
  id: string;
  station: PrepStation;
  prepStatus: PrepStatus;
}

export type StationScopeResult =
  | { ok: true; stations: Set<PrepStation> }
  | { ok: false; error: 'NO_PERMISSION' | 'INVALID_STATION' | 'STATION_FORBIDDEN' };

export function resolveAllowedPrepStations(
  permissions: readonly string[],
  requestedStation?: unknown,
): StationScopeResult {
  const fullAccess = permissions.includes('kitchen:write') || permissions.includes('superadmin:all');
  const stations = new Set<PrepStation>();
  if (fullAccess || permissions.includes('kitchen:write:KITCHEN')) stations.add('KITCHEN');
  if (fullAccess || permissions.includes('kitchen:write:BAR')) stations.add('BAR');
  if (stations.size === 0) return { ok: false, error: 'NO_PERMISSION' };

  const scope = requestedStation == null || requestedStation === '' ? null : String(requestedStation);
  if (scope !== null && scope !== 'KITCHEN' && scope !== 'BAR') {
    return { ok: false, error: 'INVALID_STATION' };
  }
  if (scope !== null && !stations.has(scope as PrepStation)) {
    return { ok: false, error: 'STATION_FORBIDDEN' };
  }
  if (scope !== null) return { ok: true, stations: new Set<PrepStation>([scope as PrepStation]) };
  return { ok: true, stations };
}

export function selectEligiblePrepLines(
  lines: readonly PrepLineState[],
  stations: ReadonlySet<PrepStation>,
  nextStatus: PrepStatus,
): PrepLineState[] {
  const expected: Record<Exclude<PrepStatus, 'PENDING'>, PrepStatus> = {
    PREPARING: 'PENDING',
    READY: 'PREPARING',
    SERVED: 'READY',
  };
  if (nextStatus === 'PENDING') return [];
  return lines.filter(line => stations.has(line.station) && line.prepStatus === expected[nextStatus]);
}

export function aggregatePrepStatus(statuses: readonly PrepStatus[]): 'PENDING' | 'IN_PREPARATION' | 'READY' | 'SERVED' {
  if (statuses.length > 0 && statuses.every(status => status === 'SERVED')) return 'SERVED';
  if (statuses.length > 0 && statuses.every(status => status === 'READY' || status === 'SERVED')) return 'READY';
  if (statuses.some(status => status !== 'PENDING')) return 'IN_PREPARATION';
  return 'PENDING';
}

export function isNextPrepStep(current: PrepStatus, next: PrepStatus): boolean {
  const progress: Record<PrepStatus, number> = { PENDING: 0, PREPARING: 1, READY: 2, SERVED: 3 };
  return progress[next] === progress[current] + 1;
}
