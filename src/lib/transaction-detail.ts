import type { Account, Profile, Recipient, Transaction } from "@/services/bank";
import { normalizeIban, formatIban } from "@/lib/iban";
import { formatMoney } from "@/lib/format";

export function transactionActions(tx: Transaction, recipients: Recipient[]) {
  const iban = normalizeIban(tx.counterparty_iban ?? "");
  const saved = !!iban && recipients.some((r) => normalizeIban(r.iban) === iban);
  return {
    saved,
    canRepeat: tx.direction === "out" && !!iban && tx.tx_type !== "card",
    canSaveRecipient: !!iban && tx.tx_type !== "card" && tx.tx_type !== "internal" && !saved,
  };
}

/** Only the transaction's own account may receive a request for repayment. */
export function paymentRequestText(tx: Transaction, account: Account | undefined, profile: Profile | undefined) {
  if (!account?.iban) throw new Error("Účet pre žiadosť o platbu nie je dostupný.");
  return [
    "Žiadosť o platbu – simulované prostredie",
    `Suma: ${formatMoney(tx.amount, tx.currency)}`,
    `Príjemca: ${profile?.full_name ?? account.name}`,
    `IBAN: ${formatIban(account.iban)}`,
    tx.variable_symbol ? `VS: ${tx.variable_symbol}` : "",
    tx.specific_symbol ? `ŠS: ${tx.specific_symbol}` : "",
    tx.constant_symbol ? `KS: ${tx.constant_symbol}` : "",
    tx.payer_reference ? `Referencia: ${tx.payer_reference}` : "",
    tx.message ? `Správa: ${tx.message}` : "",
  ].filter(Boolean).join("\n");
}

/** PDF derives SWIFT from the IBAN bank directory; no guessed fees, exchange rate, or bank reference. */
export function transactionPdfData(tx: Transaction, account: Account | undefined, profile: Profile | undefined) {
  return {
    id: tx.id, amount: tx.amount, currency: tx.currency, direction: tx.direction,
    txType: tx.tx_type, status: tx.status, counterpartyName: tx.counterparty_name,
    counterpartyIban: tx.counterparty_iban, bookedAt: tx.booked_at,
    executionDate: tx.execution_date, variableSymbol: tx.variable_symbol,
    constantSymbol: tx.constant_symbol, specificSymbol: tx.specific_symbol,
    payerReference: tx.payer_reference, message: tx.message,
    accountName: account?.name ?? null, accountIban: account?.iban ?? null,
    clientName: profile?.full_name ?? null,
  };
}

export function isTransactionDetailPath(pathname: string) {
  return /^\/transakcia\/[^/]+\/?$/.test(pathname);
}