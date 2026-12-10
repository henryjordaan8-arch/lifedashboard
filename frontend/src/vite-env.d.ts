/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_STATIC?: string;
  readonly VITE_APP?: string;
}

/** The VERSION file, baked in at build time (shown in the Android app). */
declare const __APP_VERSION__: string;
/** Which build of the Android app's screens this is (over-the-air updates compare it). */
declare const __WEB_BUILD__: number;
