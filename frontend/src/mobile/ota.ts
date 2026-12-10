/**
 * Over-the-air updates for the Android app's screens (everything under src/), so most changes
 * arrive without installing an APK. Each published build uploads its screens as web.zip and a
 * small web-latest.json to the "android" GitHub release (.github/workflows/android.yml); the app
 * checks that file at launch, downloads newer screens with the Capgo updater (checking their
 * SHA-256), and switches to them the next time it starts. If new screens fail to start, the
 * updater puts the previous ones back. Native changes (NATIVE_LEVEL in MainActivity.java) still
 * need an APK: until it's installed, newer screens are left alone.
 */
import { Capacitor, CapacitorHttp, registerPlugin } from "@capacitor/core";
import { CapacitorUpdater } from "@capgo/capacitor-updater";

const LATEST = "https://github.com/henryjordaan8-arch/lifedashboard/releases/download/android/web-latest.json";
export const APK_PAGE = "https://github.com/henryjordaan8-arch/lifedashboard/releases/tag/android";

const NativeInfo = registerPlugin<{ get(): Promise<{ nativeLevel: number }> }>("NativeInfo");

interface Latest { build: number; version: string; native_level: number; url: string; sha256: string }

export type UpdateState =
  | { state: "current" }
  | { state: "ready"; id: string; version: string }
  | { state: "needs-apk"; version: string }
  | { state: "error"; message: string };

/** Which build of the screens is running (0 = built locally). */
export const WEB_BUILD = __WEB_BUILD__;

/** Call once the app has started: without it the updater assumes the new screens failed and rolls back. */
export async function markStarted() {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await CapacitorUpdater.notifyAppReady();
  } catch {
    /* builtin screens, nothing to confirm */
  }
}

let checking: Promise<UpdateState> | null = null;

/** Look for newer screens; download and stage them for the next start. */
export function checkForUpdate(): Promise<UpdateState> {
  if (!Capacitor.isNativePlatform()) return Promise.resolve({ state: "current" });
  return (checking ??= run().finally(() => (checking = null)));
}

async function run(): Promise<UpdateState> {
  try {
    const res = await CapacitorHttp.get({ url: `${LATEST}?t=${Date.now()}`, responseType: "json" });
    if (res.status >= 400) throw new Error(`update check HTTP ${res.status}`);
    const latest: Latest = typeof res.data === "string" ? JSON.parse(res.data) : res.data;
    if (!latest || !(latest.build > WEB_BUILD)) return { state: "current" };

    const { nativeLevel } = await NativeInfo.get().catch(() => ({ nativeLevel: 0 }));
    if ((latest.native_level ?? 0) > nativeLevel) return { state: "needs-apk", version: latest.version };

    const version = String(latest.build);
    const { bundles } = await CapacitorUpdater.list();
    let bundle = bundles.find((b) => b.version === version && b.status !== "error");
    bundle ??= await CapacitorUpdater.download({ url: latest.url, version, checksum: latest.sha256 });
    await CapacitorUpdater.next({ id: bundle.id });
    return { state: "ready", id: bundle.id, version: latest.version };
  } catch (e) {
    return { state: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

/** Switch to the downloaded screens now (the app reloads). */
export async function applyNow(id: string) {
  await CapacitorUpdater.set({ id });
}
