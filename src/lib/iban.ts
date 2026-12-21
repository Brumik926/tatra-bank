/** IBAN helpers shared by forms, display and tests. Server re-validates in SQL. */

export function normalizeIban(value: string): string {
  return value.replace(/\s+/g, "").toUpperCase();
}

export type SlovakBank = { name: string; swift: string };

/** Slovak bank-code directory; includes historical codes, without guessing BICs. */
export const SLOVAK_BANKS: Readonly<Record<string, SlovakBank>> = {
  "0200": { name: "VÚB banka", swift: "SUBASKBX" },
  "0720": { name: "Národná banka Slovenska", swift: "NBSBSKBX" },
  "0900": { name: "Slovenská sporiteľňa", swift: "GIBASKBX" },
  "1100": { name: "Tatra banka", swift: "TATRSKBX" },
  "1111": { name: "UniCredit Bank", swift: "UNCRSKBX" },
  "3000": { name: "Slovenská záručná a rozvojová banka", swift: "SLZBSKBA" },
  "3100": { name: "Ľudová banka", swift: "LUBASKBX" },
  "5600": { name: "Prima banka", swift: "KOMASK2X" },
  "5900": { name: "Prvá stavebná sporiteľňa", swift: "PRVASKBA" },
  "6500": { name: "365.bank / Poštová banka", swift: "POBNSKBA" },
  "7500": { name: "ČSOB", swift: "CEKOSKBX" },
  "7930": { name: "Wüstenrot", swift: "WUSTSKBA" },
  "8050": { name: "Commerzbank", swift: "COBASKBX" },
  "8120": { name: "Privatbanka", swift: "BSLOSK22" },
  "8130": { name: "Citibank", swift: "CITISKBA" },
  "8150": { name: "EXIMBANKA SR", swift: "EXSKSKBX" },
  "8170": { name: "ČSOB stavebná sporiteľňa", swift: "KBSPSKBX" },
  "8180": { name: "Štátna pokladnica", swift: "SPSRSKBA" },
  "8300": { name: "HSBC", swift: "HSBCSKBA" },
  "8320": { name: "J&T BANKA", swift: "JTBPSKBA" },
  "8330": { name: "Fio banka", swift: "FIOZSKBA" },
  "8350": { name: "ABN AMRO", swift: "ABNASKBX" },
  "8360": { name: "mBank", swift: "BREXSKBX" },
  "8410": { name: "Zuno", swift: "RIDBSKBX" },
  "8420": { name: "BKS BANK", swift: "BFKKSKBB" },
};

export function getBankByIban(value: string | null | undefined): SlovakBank | null {
  if (!value) return null;
  const iban = normalizeIban(value);
  if (!/^SK\d{22}$/.test(iban)) return null;
  return SLOVAK_BANKS[iban.slice(4, 8)] ?? null;
}

export function swiftFromIban(value: string | null | undefined): string | null {
  return getBankByIban(value)?.swift ?? null;
}

const COUNTRY_LENGTHS: Record<string, number> = {
  SK: 24,
  CZ: 24,
  AT: 20,
  DE: 22,
  HU: 28,
  PL: 28,
  GB: 22,
  FR: 27,
  IT: 27,
  ES: 24,
  NL: 18,
  BE: 16,
};

export function isValidIban(value: string): boolean {
  const iban = normalizeIban(value);
  if (iban.length < 15 || iban.length > 34) return false;
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]+$/.test(iban)) return false;
  const expected = COUNTRY_LENGTHS[iban.slice(0, 2)];
  if (expected !== undefined && iban.length !== expected) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const digits = /[0-9]/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of digits) {
      remainder = (remainder * 10 + Number(d)) % 97;
    }
  }
  return remainder === 1;
}

/** Groups an IBAN into blocks of four: "SK98 1100 0000 ...". */
export function formatIban(value: string | null | undefined): string {
  if (!value) return "";
  return normalizeIban(value).replace(/(.{4})/g, "$1 ").trim();
}

/** Live input formatting: groups of four, capped at the country's IBAN length (34 max). */
export function formatIbanInput(value: string): string {
  const cleaned = normalizeIban(value).replace(/[^A-Z0-9]/g, "");
  const max = COUNTRY_LENGTHS[cleaned.slice(0, 2)] ?? 34;
  return formatIban(cleaned.slice(0, max));
}

export function ibanGroups(value: string | null | undefined): string[] {
  return formatIban(value).split(" ").filter(Boolean);
}
