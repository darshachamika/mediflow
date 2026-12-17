const required = [
  "NEXT_PUBLIC_FIREBASE_API_KEY",
  "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
  "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
  "NEXT_PUBLIC_FIREBASE_APP_ID",
];
for (const key of required) {
  const value = process.env[key]?.trim();
  if (!value || value.startsWith("your-")) throw new Error(`Configure ${key} before building`);
}
const api = new URL(process.env.NEXT_PUBLIC_API_URL);
if (api.protocol !== "https:" || api.href !== api.origin + "/" ||
    api.hostname === "localhost" || api.hostname === "[::1]" || api.hostname.startsWith("127.")) {
  throw new Error("NEXT_PUBLIC_API_URL must be the deployed HTTPS API origin");
}
if (process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_URL) {
  throw new Error("Remove the Firebase emulator URL before building");
}
