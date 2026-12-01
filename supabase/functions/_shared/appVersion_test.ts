import { deepStrictEqual } from "node:assert";

const assertEquals = (a: unknown, b: unknown) => deepStrictEqual(a, b);
import { downloadUrlFor, isOlderVersion, updateInfo } from "./appVersion.ts";

Deno.test("is_older_version_numeric", () => {
  assertEquals(isOlderVersion("2.9.0", "2.10.0"), true);
  assertEquals(isOlderVersion("2.0.0", "2.0.0"), false);
  assertEquals(isOlderVersion("2.10.0", "2.9.0"), false);
  assertEquals(isOlderVersion("10.0.0", "2.0.0"), false);
});

Deno.test("download_url_for_os_with_fallbacks", () => {
  const urls = { macos: "https://x/mac.dmg", windows: "https://x/win.exe", page: "https://x/page" };
  assertEquals(downloadUrlFor("macos", urls), "https://x/mac.dmg");
  assertEquals(downloadUrlFor("windows", urls), "https://x/win.exe");
  assertEquals(downloadUrlFor("windows", { ...urls, windows: "" }), "https://x/page");
  assertEquals(downloadUrlFor("linux", urls), "https://x/page");
  assertEquals(downloadUrlFor(undefined, urls), "https://x/page");
});

Deno.test("update_info_flags_older_clients", () => {
  const old = updateInfo("1.9.0", "macos");
  assertEquals(old.update_available, true);
  assertEquals(old.latest_version, "2.0.0");
  assertEquals(updateInfo("2.0.0", "windows").update_available, false);
});
