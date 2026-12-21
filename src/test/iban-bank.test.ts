import { describe, expect, it } from "vitest";
import { formatIbanInput, getBankByIban, swiftFromIban } from "@/lib/iban";
import { paymentFormSchema } from "@/lib/payment-schema";

const codes = [
  ["0200", "SUBASKBX"], ["0720", "NBSBSKBX"], ["0900", "GIBASKBX"],
  ["1100", "TATRSKBX"], ["1111", "UNCRSKBX"], ["3000", "SLZBSKBA"],
  ["3100", "LUBASKBX"], ["5600", "KOMASK2X"], ["5900", "PRVASKBA"],
  ["6500", "POBNSKBA"], ["7500", "CEKOSKBX"], ["7930", "WUSTSKBA"],
  ["8050", "COBASKBX"], ["8120", "BSLOSK22"], ["8130", "CITISKBA"],
  ["8150", "EXSKSKBX"], ["8170", "KBSPSKBX"], ["8180", "SPSRSKBA"],
  ["8300", "HSBCSKBA"], ["8320", "JTBPSKBA"], ["8330", "FIOZSKBA"],
  ["8350", "ABNASKBX"], ["8360", "BREXSKBX"], ["8410", "RIDBSKBX"],
  ["8420", "BFKKSKBB"],
] as const;

describe("Bank and SWIFT from recipient IBAN", () => {
  it.each(codes)("maps bank code %s to %s", (code, swift) => {
    expect(swiftFromIban(`SK00${code}0000000000000000`)).toBe(swift);
  });
  it("normalizes spaces and lowercase before reading positions 5–8", () => {
    expect(getBankByIban("sk24 1100 0000 0026 1234 5678")).toEqual({ name: "Tatra banka", swift: "TATRSKBX" });
  });
  it("never guesses unknown, foreign, incomplete or malformed IBANs", () => {
    for (const iban of [null, undefined, "", "SK0099000000000000000000", "CZ0011000000000000000000", "SK241100", "SK24110000000000000000000", "SK241100000000000000000A"]) {
      expect(getBankByIban(iban)).toBeNull();
      expect(swiftFromIban(iban)).toBeNull();
    }
  });
  it("allows a valid payment IBAN with an unknown SWIFT", () => {
    const iban = "SK4099000000007235809481";
    expect(swiftFromIban(iban)).toBeNull();
    expect(paymentFormSchema.safeParse({
      accountId: "11111111-1111-4111-8111-111111111111", recipientName: "Príjemca",
      iban, amount: 12.5, currency: "EUR", executionDate: "2026-12-10", category: "prevody",
    }).success).toBe(true);
  });
});
describe("IBAN input formatting", () => {
  it("groups into fours while typing and caps Slovak IBAN at 24 characters", () => {
    expect(formatIbanInput("sk3112000000")).toBe("SK31 1200 0000");
    expect(formatIbanInput("SK31120000001987426375419999")).toBe("SK31 1200 0000 1987 4263 7541");
  });
  it("caps unknown countries at the 34-character IBAN maximum", () => {
    expect(formatIbanInput("XX" + "1".repeat(40)).replace(/ /g, "")).toHaveLength(34);
  });
});
