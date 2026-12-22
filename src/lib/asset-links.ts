/**
 * Digital Asset Links (/.well-known/assetlinks.json): proves to Android that the Mayfly APK belongs to this
 * site, so the app opens full screen instead of with a browser bar. It describes the app in public/downloads by
 * default, so a new server needs no setup. Two settings replace that for an app built with another name or key:
 *
 *   ANDROID_PACKAGE_NAME      e.g. com.meetamadhu.mayfly (the package id in android/twa-manifest.json)
 *   ANDROID_CERT_SHA256       the signing key's SHA-256 fingerprint, AA:BB:...:FF (several allowed, comma-separated)
 *
 * Both are public: the fingerprint identifies the key without revealing it. Setting only one of them, or a malformed
 * value, makes the route a 404 rather than vouching for the wrong app.
 */
const PUBLISHED_PACKAGE = "com.meetamadhu.mayfly";
const PUBLISHED_CERT_SHA256 =
  "BB:FE:2A:9B:0A:8F:B8:EE:E2:B3:17:3D:3B:4A:1D:80:B1:AB:71:C4:7F:CB:DD:A7:1E:FF:45:6A:8C:1D:23:2D";

const PACKAGE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

export function assetLinks(env: Record<string, string | undefined> = process.env) {
  const ownPackage = env.ANDROID_PACKAGE_NAME?.trim() ?? "";
  const ownCert = env.ANDROID_CERT_SHA256?.trim() ?? "";
  const useDefaults = !ownPackage && !ownCert;
  const packageName = useDefaults ? PUBLISHED_PACKAGE : ownPackage;
  const fingerprints = (useDefaults ? PUBLISHED_CERT_SHA256 : ownCert)
    .split(",")
    .map((value) => value.trim().toUpperCase())
    .filter(Boolean);
  if (!PACKAGE.test(packageName) || fingerprints.length === 0 || !fingerprints.every((f) => FINGERPRINT.test(f))) {
    return null;
  }
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: { namespace: "android_app", package_name: packageName, sha256_cert_fingerprints: fingerprints },
    },
  ];
}
