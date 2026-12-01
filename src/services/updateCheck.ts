export type UpdateState =
  | { status: 'checking' }
  | { status: 'up_to_date'; current: string }
  | { status: 'available'; current: string; latest: string; downloadUrl: string }
  | { status: 'error'; message: string };

export const SIGN_IN_TO_CHECK = 'Sign in to check for updates.';
export const CHECK_FAILED = "Couldn't check for updates. Try again later.";

const failed = (): UpdateState => ({ status: 'error', message: CHECK_FAILED });

export function updateStateFromResponse(current: string, body: unknown): UpdateState {
  const update = (body as { update?: unknown } | null | undefined)?.update;
  if (!update || typeof update !== 'object') return failed();
  const u = update as { latest_version?: unknown; update_available?: unknown; download_url?: unknown };
  if (typeof u.update_available !== 'boolean') return failed();
  if (!u.update_available) return { status: 'up_to_date', current };
  if (typeof u.latest_version !== 'string' || typeof u.download_url !== 'string' || !u.download_url) return failed();
  return { status: 'available', current, latest: u.latest_version, downloadUrl: u.download_url };
}

/** A check result may be applied only if no newer check started and the dialog wasn't closed (closing bumps the id). */
export function isCurrentCheck(requestId: number, latestId: number): boolean {
  return requestId === latestId;
}
