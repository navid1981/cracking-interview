// Latest released app version and per-OS installer links, shared by edge functions.
// Bump LATEST_APP_VERSION and fill in the installer URLs when a new build is published.

export const LATEST_APP_VERSION = '2.0.0';
export const MACOS_INSTALLER_URL = 'https://crackinginterview.org/CrackingInterview_2.0.0_universal.dmg';
export const WINDOWS_INSTALLER_URL = '';
export const DOWNLOAD_PAGE_URL = 'https://crackinginterview.org/download';

/** Numeric semver compare: string compare would put "10.0.0" before "2.0.0". */
export function isOlderVersion(version: string, than: string): boolean {
  const a = version.split('.').map(n => parseInt(n, 10) || 0);
  const b = than.split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff < 0;
  }
  return false;
}

/** Installer link for the platform; falls back to the download page when unknown or unset. */
export function downloadUrlFor(
  platform: string | undefined,
  urls: { macos: string; windows: string; page: string } = {
    macos: MACOS_INSTALLER_URL,
    windows: WINDOWS_INSTALLER_URL,
    page: DOWNLOAD_PAGE_URL,
  },
): string {
  if (platform === 'macos' && urls.macos) return urls.macos;
  if (platform === 'windows' && urls.windows) return urls.windows;
  return urls.page;
}

export function updateInfo(
  appVersion: string,
  platform: string | undefined,
): { latest_version: string; update_available: boolean; download_url: string } {
  return {
    latest_version: LATEST_APP_VERSION,
    update_available: isOlderVersion(appVersion, LATEST_APP_VERSION),
    download_url: downloadUrlFor(platform),
  };
}
