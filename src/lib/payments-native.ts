import { supabase } from "@/integrations/supabase/client";
import { executePaymentSchema } from "./payment-schema";
import { bankErrorMessage } from "./errors";
import type { ExecutePaymentResult } from "./payments.functions";

/**
 * Native (Capacitor) counterpart of the `executePayment` server function.
 * The packaged app has no server of its own, so it cannot call the server
 * function; instead it validates with the same schema and calls the same
 * `execute_payment` database function directly through the signed-in
 * Supabase client. The database function still locks the payer account,
 * checks funds and writes the balance + transaction atomically, and the
 * idempotency key still prevents a double payment on a repeated submit.
 * The web version keeps using the server function unchanged.
 */
export async function executePaymentNative(data: unknown): Promise<ExecutePaymentResult> {
  const parsed = executePaymentSchema.parse(data);

  const args: {
    p_account_id: string;
    p_recipient_name: string;
    p_iban: string;
    p_amount: number;
    p_execution_date: string;
    p_idempotency_key: string;
    p_category: string;
    p_variable_symbol?: string;
    p_constant_symbol?: string;
    p_specific_symbol?: string;
    p_message?: string;
    p_payer_reference?: string;
  } = {
    p_account_id: parsed.accountId,
    p_recipient_name: parsed.recipientName,
    p_iban: parsed.iban,
    p_amount: parsed.amount,
    p_execution_date: parsed.executionDate,
    p_idempotency_key: parsed.idempotencyKey,
    p_category: parsed.category,
  };
  if (parsed.variableSymbol) args.p_variable_symbol = parsed.variableSymbol;
  if (parsed.constantSymbol) args.p_constant_symbol = parsed.constantSymbol;
  if (parsed.specificSymbol) args.p_specific_symbol = parsed.specificSymbol;
  if (parsed.message) args.p_message = parsed.message;
  if (parsed.payerReference) args.p_payer_reference = parsed.payerReference;

  const { data: result, error } = await supabase.rpc("execute_payment", args);
  if (error) {
    console.error("execute_payment failed", error.code, error.message);
    return { ok: false, error: bankErrorMessage(error) };
  }
  const r = (result ?? {}) as {
    transaction_id?: string;
    status?: string;
    duplicate?: boolean;
    balance?: number | null;
  };
  if (!r.transaction_id) return { ok: false, error: "Platbu sa nepodarilo vykonať." };
  return {
    ok: true,
    transactionId: r.transaction_id,
    status: r.status ?? "completed",
    duplicate: Boolean(r.duplicate),
    balance: r.balance ?? null,
  };
}
