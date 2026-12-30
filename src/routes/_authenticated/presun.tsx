import { useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowUpDown, CheckCircle2, ChevronDown, ShieldCheck } from "lucide-react";
import { Capacitor } from "@capacitor/core";
import { accountsQuery, useInvalidateMoney } from "@/hooks/use-bank";
import { PageHeader } from "@/components/bank/PageHeader";
import { Section } from "@/components/bank/Section";
import { Money } from "@/components/bank/Money";
import { Iban } from "@/components/bank/Iban";
import { DetailRow } from "@/components/bank/rows";
import { FieldShell, TextAreaField, TextField } from "@/components/bank/fields";
import { BottomSheet } from "@/components/bank/BottomSheet";
import { Button } from "@/components/ui/button";
import { executePayment } from "@/lib/payments.functions";
import { executePaymentNative } from "@/lib/payments-native";
import { MAX_PAYMENT_AMOUNT, parseAmount, type ExecutePaymentInput } from "@/lib/payment-schema";
import { formatAmount, todayIso } from "@/lib/format";
import { bankErrorMessage } from "@/lib/errors";
import type { Account } from "@/services/bank";

type PresunSearch = { from?: string };

export const Route = createFileRoute("/_authenticated/presun")({
  validateSearch: (s: Record<string, unknown>): PresunSearch => {
    const out: PresunSearch = {};
    if (typeof s["from"] === "string" && s["from"]) out.from = s["from"];
    return out;
  },
  head: () => ({
    meta: [
      { title: "Presun medzi účtami – Tatra banka" },
      { name: "description", content: "Presuňte peniaze medzi bežným a sporiacim účtom." },
      { property: "og:title", content: "Presun medzi účtami – Tatra banka" },
      { property: "og:description", content: "Presun financií medzi vlastnými účtami v aplikácii Tatra banka." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(accountsQuery),
  component: TransferPage,
});

function accountTypeLabel(a: Account): string {
  return a.account_type === "savings" ? "Sporiaci účet" : "Bežný účet";
}

/** Prefer the other account type as the default destination (bežný ↔ sporiaci). */
function defaultCounterpart(accounts: Account[], from: Account | undefined): Account | undefined {
  if (!from) return undefined;
  return accounts.find((a) => a.id !== from.id && a.account_type !== from.account_type) ?? accounts.find((a) => a.id !== from.id);
}

type Done = {
  transactionId: string;
  amount: number;
  fromName: string;
  toName: string;
  fromBalance: number | null;
  toBalance: number;
};

function AccountPickerField({
  label,
  account,
  onClick,
}: {
  label: string;
  account: Account | undefined;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label}: ${account?.name ?? "vyberte účet"}`}
      className="bank-field flex min-h-[4.25rem] w-full items-center gap-3 px-5 py-3 text-left transition-shadow focus-within:ring-2 focus-within:ring-primary/70"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[0.8rem] text-muted-foreground">{label}</span>
        <span className="mt-0.5 block truncate text-[1.05rem] font-bold">{account?.name ?? "Vyberte účet"}</span>
        {account ? (
          <span className="mt-0.5 block text-[0.9rem] text-muted-foreground">
            {accountTypeLabel(account)} · zostatok <Money value={account.balance} sensitive />
          </span>
        ) : null}
      </span>
      <ChevronDown className="h-6 w-6 shrink-0 text-primary" />
    </button>
  );
}

function TransferPage() {
  const search = Route.useSearch();
  const invalidateMoney = useInvalidateMoney();
  const runPayment = useServerFn(executePayment);
  const { data: accounts } = useSuspenseQuery(accountsQuery);

  const initialFrom =
    accounts.find((a) => a.id === search.from) ??
    accounts.find((a) => a.is_primary) ??
    accounts.find((a) => a.account_type === "current") ??
    accounts[0];
  const [fromId, setFromId] = useState(initialFrom?.id ?? "");
  const [toId, setToId] = useState(defaultCounterpart(accounts, initialFrom)?.id ?? "");
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const [amountError, setAmountError] = useState<string | undefined>(undefined);
  const [picker, setPicker] = useState<"from" | "to" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const idempotencyKey = useRef<string | null>(null);
  const inFlight = useRef(false);

  const from = accounts.find((a) => a.id === fromId);
  const to = accounts.find((a) => a.id === toId);

  /** Any change to the transfer itself starts a new payment attempt. */
  function touch() {
    idempotencyKey.current = null;
    if (amountError) setAmountError(undefined);
  }

  function pick(side: "from" | "to", id: string) {
    touch();
    // Picking the account that is currently on the other side swaps direction
    // instead of ever allowing source = destination.
    if (side === "from") {
      if (id === toId) setToId(fromId);
      setFromId(id);
    } else {
      if (id === fromId) setFromId(toId);
      setToId(id);
    }
    setPicker(null);
  }

  function swap() {
    touch();
    setFromId(toId);
    setToId(fromId);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    if (!from || !to) {
      toast.error("Vyberte účet, z ktorého a na ktorý chcete presunúť peniaze");
      return;
    }
    if (from.id === to.id) {
      toast.error("Zdrojový a cieľový účet nemôžu byť rovnaké");
      return;
    }
    const value = amount ? parseAmount(amount) : Number.NaN;
    if (!Number.isFinite(value) || value <= 0) {
      setAmountError("Zadajte platnú sumu väčšiu ako 0");
      return;
    }
    if (value > MAX_PAYMENT_AMOUNT) {
      setAmountError("Maximálna suma jedného presunu je 100 000 EUR");
      return;
    }
    if (Number(from.balance) < value) {
      setAmountError(`Na účte nie je dostatok prostriedkov (zostatok ${formatAmount(from.balance)} EUR)`);
      return;
    }
    if (message.trim().length > 140) {
      toast.error("Poznámka môže mať najviac 140 znakov");
      return;
    }

    if (!idempotencyKey.current) idempotencyKey.current = crypto.randomUUID();
    const payload: ExecutePaymentInput = {
      accountId: from.id,
      recipientName: to.name,
      iban: to.iban,
      amount: value,
      currency: "EUR",
      executionDate: todayIso(),
      category: "sporenie",
      idempotencyKey: idempotencyKey.current,
      ...(message.trim() ? { message: message.trim() } : {}),
    };

    inFlight.current = true;
    setSubmitting(true);
    try {
      // Same execution path as a regular payment: the database function
      // recognises the destination IBAN as the user's own account, credits
      // it and records an internal transfer on both accounts atomically.
      // The packaged Android app calls it directly, the web via server fn.
      const result = Capacitor.isNativePlatform()
        ? await executePaymentNative(payload)
        : await runPayment({ data: payload });
      if (!result.ok) {
        toast.error(result.error);
        if (result.error.includes("prostriedkov")) {
          setAmountError(`Na účte nie je dostatok prostriedkov (zostatok ${formatAmount(from.balance)} EUR)`);
        }
        return;
      }
      await invalidateMoney();
      setDone({
        transactionId: result.transactionId,
        amount: value,
        fromName: from.name,
        toName: to.name,
        fromBalance: result.balance,
        toBalance: Number(to.balance) + value,
      });
      idempotencyKey.current = null;
      window.scrollTo({ top: 0 });
    } catch (err) {
      toast.error(bankErrorMessage(err, "Presun sa nepodarilo vykonať. Skúste to znova."));
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  function newTransfer() {
    setDone(null);
    setAmount("");
    setMessage("");
    setAmountError(undefined);
    idempotencyKey.current = null;
    window.scrollTo({ top: 0 });
  }

  if (accounts.length < 2) {
    return (
      <div className="flex flex-col gap-3 animate-page-in">
        <PageHeader title="Presun medzi účtami" back />
        <section className="bank-section text-center">
          <p className="py-6 text-[1.05rem] text-muted-foreground">
            Na presun peňazí potrebujete aspoň dva účty, napríklad bežný a sporiaci.
          </p>
          <Button asChild variant="bankGhost" size="xl">
            <Link to="/domov">Domov</Link>
          </Button>
        </section>
      </div>
    );
  }

  if (done) {
    return (
      <div className="flex min-h-[calc(100dvh-6.5rem)] flex-col animate-page-in">
        <PageHeader title="Presun medzi účtami" />
        <section className="bank-section flex flex-1 flex-col items-center text-center">
          <span className="mt-6 grid h-24 w-24 place-items-center rounded-full bg-positive/15 text-positive animate-pop-in">
            <CheckCircle2 className="h-14 w-14" strokeWidth={1.5} />
          </span>
          <h2 className="mt-6 text-2xl font-extrabold">Peniaze boli presunuté</h2>
          <Money value={done.amount} className="mt-3 block text-[2.2rem] font-bold" />
          <p className="mt-1 text-muted-foreground">
            z účtu <strong className="text-foreground">{done.fromName}</strong> na účet{" "}
            <strong className="text-foreground">{done.toName}</strong>
          </p>
          <div className="mt-5 w-full rounded-xl bg-card px-4 py-2 text-left">
            <DetailRow
              className="border-t-0"
              label={`Nový zostatok – ${done.fromName}`}
              value={done.fromBalance !== null ? <Money value={done.fromBalance} sensitive /> : "—"}
            />
            <DetailRow label={`Nový zostatok – ${done.toName}`} value={<Money value={done.toBalance} sensitive />} />
          </div>
          <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="h-4 w-4" /> Presun bol úspešne spracovaný.
          </p>
          <div className="mt-auto flex w-full flex-col gap-3 pt-8">
            <Button asChild variant="bank" size="xl">
              <Link to="/transakcia/$id" params={{ id: done.transactionId }}>
                Detail presunu
              </Link>
            </Button>
            <Button variant="bankOutline" size="xl" onClick={newTransfer}>
              Ďalší presun
            </Button>
            <Button asChild variant="bankGhost" size="xl">
              <Link to="/domov">Domov</Link>
            </Button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3 animate-page-in">
      <PageHeader title="Presun medzi účtami" back />
      <Section title="Účty">
        <div className="flex flex-col gap-4">
          <AccountPickerField label="Z účtu" account={from} onClick={() => setPicker("from")} />
          <div className="flex justify-center">
            <button
              type="button"
              onClick={swap}
              aria-label="Vymeniť smer presunu"
              className="grid h-12 w-12 place-items-center rounded-full border border-border bg-card text-primary shadow-tile transition-transform active:scale-95"
            >
              <ArrowUpDown className="h-6 w-6" strokeWidth={1.6} />
            </button>
          </div>
          <AccountPickerField label="Na účet" account={to} onClick={() => setPicker("to")} />
          {to ? <Iban value={to.iban} className="px-1 text-sm text-muted-foreground" /> : null}
        </div>
      </Section>

      <Section title="Suma">
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-4">
            <TextField
              id="amount"
              label="Suma"
              required
              inline
              inputMode="decimal"
              placeholder="0,00"
              value={amount}
              onChange={(e) => {
                touch();
                setAmount(e.target.value.replace(/[^\d.,\s]/g, ""));
              }}
              error={amountError}
            />
            <FieldShell label="" htmlFor="currency" inline>
              <select
                id="currency"
                aria-label="Mena"
                value="EUR"
                onChange={() => undefined}
                className="w-full cursor-pointer appearance-none bg-transparent text-[1.05rem] outline-none"
              >
                <option value="EUR">EUR</option>
              </select>
              <ChevronDown className="pointer-events-none h-6 w-6 shrink-0 text-primary" />
            </FieldShell>
          </div>
          {from && Number(from.balance) > 0 ? (
            <button
              type="button"
              onClick={() => {
                touch();
                setAmount(formatAmount(from.balance).replace(/\s/g, ""));
              }}
              className="self-start px-1 text-[0.95rem] font-medium text-link"
            >
              Presunúť celý zostatok ({formatAmount(from.balance)} EUR)
            </button>
          ) : null}
          <TextAreaField
            id="message"
            label="Poznámka (nepovinné)"
            maxLength={140}
            value={message}
            onChange={(e) => {
              touch();
              setMessage(e.target.value);
            }}
          />
        </div>
      </Section>

      <div className="bg-canvas px-5 py-5">
        <Button type="submit" variant="bank" size="xl" disabled={submitting}>
          {submitting ? "Presúvam…" : "Presunúť peniaze"}
        </Button>
        <p className="mt-3 flex items-center justify-center gap-2 text-center text-xs text-muted-foreground">
          <ShieldCheck className="h-4 w-4 shrink-0" /> Presun medzi vlastnými účtami je okamžitý a bez poplatku.
        </p>
      </div>

      <BottomSheet
        open={picker !== null}
        onOpenChange={(v) => {
          if (!v) setPicker(null);
        }}
        title={picker === "to" ? "Na účet" : "Z účtu"}
      >
        <div className="flex flex-col gap-3">
          {accounts.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => picker && pick(picker, a.id)}
              className={`bank-field px-5 py-4 text-left ${
                a.id === (picker === "to" ? toId : fromId) ? "ring-2 ring-primary" : ""
              }`}
            >
              <span className="flex justify-between gap-3 font-bold">
                {a.name} <Money value={a.balance} sensitive />
              </span>
              <span className="mt-0.5 block text-sm text-muted-foreground">{accountTypeLabel(a)}</span>
              <Iban value={a.iban} className="text-sm text-muted-foreground" />
            </button>
          ))}
        </div>
      </BottomSheet>
    </form>
  );
}
