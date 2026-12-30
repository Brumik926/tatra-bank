// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Account, Transaction } from "@/services/bank";
import {
  isTransactionDetailPath,
  paymentRequestText,
  transactionActions,
  transactionPdfData,
} from "@/lib/transaction-detail";
import { buildPaymentPdf } from "@/lib/export-pdf";

beforeAll(() => {
  class TestImage {
    naturalWidth = 640;
    naturalHeight = 160;
    src = "";

    async decode() {}
  }

  vi.stubGlobal("Image", TestImage);
});

const tx: Transaction = {
  id: "11111111-1111-4111-8111-111111111111",
  user_id: "test",
  account_id: "account",
  amount: 40,
  currency: "EUR",
  direction: "out",
  tx_type: "transfer_out",
  status: "completed",
  booked_at: "2026-11-21T12:00:00Z",
  execution_date: "2026-11-21",
  created_at: "2026-11-21T12:00:00Z",
  counterparty_name: "Mária Testovacia",
  counterparty_iban: "SK2411000000002612345678",
  variable_symbol: "1234567890",
  specific_symbol: "0987654321",
  constant_symbol: "0308",
  message: "Úhrada za výlet",
  payer_reference: "RF123",
  category: "prevody",
  balance_after: 1100,
  card_id: null,
  standing_order_id: null,
  idempotency_key: null,
  co2_kg: null,
};

const account: Account = {
  id: "account",
  user_id: "test",
  name: "Testovací účet",
  iban: "SK2411000000002612345678",
  balance: 1100,
  currency: "EUR",
  account_type: "current",
  is_primary: true,
  created_at: tx.created_at,
};

describe("Detail pohybu", () => {
  it("hides navigation only on the movement detail", () => {
    expect(isTransactionDetailPath(`/transakcia/${tx.id}`)).toBe(true);
    for (const path of [
      "/domov",
      "/pohyby",
      "/platba",
      "/ucet/account",
      "/transakcia",
      "/transakcia/id/other",
    ]) {
      expect(isTransactionDetailPath(path)).toBe(false);
    }
  });

  it("duplicates outgoing transfers, not incoming or card movements", () => {
    expect(transactionActions(tx, []).canRepeat).toBe(true);
    expect(transactionActions({ ...tx, direction: "in" }, []).canRepeat).toBe(false);
    expect(transactionActions({ ...tx, tx_type: "card" }, []).canRepeat).toBe(false);
  });

  it("does not create a duplicate recipient or save a card/internal recipient", () => {
    expect(transactionActions(tx, []).canSaveRecipient).toBe(true);
    expect(
      transactionActions(tx, [
        {
          id: "r",
          user_id: "test",
          name: "Saved",
          iban: "sk24 1100 0000 0026 1234 5678",
          note: null,
          created_at: tx.created_at,
          is_favorite: false,
        },
      ]).canSaveRecipient,
    ).toBe(false);
    expect(transactionActions({ ...tx, tx_type: "internal" }, []).canSaveRecipient).toBe(false);
    expect(transactionActions({ ...tx, tx_type: "card" }, []).canSaveRecipient).toBe(false);
  });

  it("request uses the selected movement account and all payment symbols", () => {
    const text = paymentRequestText(tx, account, undefined);
    expect(text).toContain("40,00 EUR");
    expect(text).toContain("SK24 1100 0000 0026 1234 5678");
    expect(text).toContain("VS: 1234567890");
    expect(text).toContain("ŠS: 0987654321");
    expect(text).toContain("KS: 0308");
    expect(() => paymentRequestText(tx, undefined, undefined)).toThrow();
  });

  it("PDF data preserves the persisted ID, amount, currency, symbols and status", () => {
    const data = transactionPdfData(
      { ...tx, status: "cancelled", currency: "CZK" },
      account,
      undefined,
    );
    expect(data.id).toBe(tx.id);
    expect(data.amount).toBe(40);
    expect(data.currency).toBe("CZK");
    expect(data.status).toBe("cancelled");
    expect(data.variableSymbol).toBe("1234567890");
    expect(data.constantSymbol).toBe("0308");
    expect(data.specificSymbol).toBe("0987654321");
    expect(transactionPdfData(tx, undefined, undefined).accountIban).toBeNull();
  });

  it("creates a real A4 PDF with an embedded Unicode font", async () => {
    const font = readFileSync("public/fonts/Roboto-Regular.ttf").toString("base64");
    const doc = await buildPaymentPdf(
      transactionPdfData(tx, account, undefined),
      font,
      new Date("2026-12-01T05:00:00Z"),
    );
    expect(doc.getNumberOfPages()).toBe(1);
    expect(doc.internal.pageSize.getWidth()).toBeCloseTo(210);
    const output = doc.output();
    expect(output.startsWith("%PDF-")).toBe(true);
    expect(output).toContain("/FontFile2");
    expect(output).toContain("/ToUnicode");
  });

  it("paginates long recipient information without losing the PDF", async () => {
    const font = readFileSync("public/fonts/Roboto-Regular.ttf").toString("base64");
    const doc = await buildPaymentPdf(
      transactionPdfData(
        { ...tx, message: "Dlhá informácia pre príjemcu. ".repeat(150) },
        account,
        undefined,
      ),
      font,
    );
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    expect(doc.output().startsWith("%PDF-")).toBe(true);
  });
});
