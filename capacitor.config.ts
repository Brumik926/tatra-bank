import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  // Vlastný identifikátor prototypu (nie balíček skutočnej Tatra banky).
  appId: "com.brumik926.tatrabank",
  appName: "Tatra banka",
  // Klientský výstup buildu: Vite + Nitro zapisujú klientské súbory
  // do .output/public (nie do dist/client).
  webDir: ".output/public",
};

export default config;
