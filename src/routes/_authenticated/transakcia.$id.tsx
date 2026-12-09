import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Repeat, UserPlus, CreditCard, XCircle, Share2, FileText, ChevronDown } from "lucide-react";
import { accountsQuery, profileQuery, qk, recipientsQuery, transactionQuery, useBankMutation, useInvalidateMoney } from "@/hooks/use-bank";
import { PageHeader } from "@/components/bank/PageHeader";
import { Money } from "@/components/bank/Money";
import { DetailRow } from "@/components/bank/rows";
import { BottomSheet } from "@/components/bank/BottomSheet";
import { SelectField, TextField } from "@/components/bank/fields";
import { Button } from "@/components/ui/button";
import { CATEGORIES, CATEGORY_KEYS, txTypeLabel } from "@/lib/categories";
import { formatIban, swiftFromIban } from "@/lib/iban";
import { formatMoney, formatShortDate } from "@/lib/format";
import { bankErrorMessage } from "@/lib/errors";
import { transactionActions, transactionPdfData, paymentRequestText } from "@/lib/transaction-detail";
import { cancelScheduledPayment, createRecipient, createTemplate, updateTransactionCategory } from "@/services/bank";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/transakcia/$id")({
  head: () => ({ meta: [
    { title: "Detail pohybu – Tatra banka" },
    { name: "description", content: "Podrobnosti simulovaného pohybu a export testovacieho PDF." },
    { property: "og:title", content: "Detail pohybu – Tatra banka" },
    { property: "og:description", content: "Údaje pohybu v simulovanom bankovom prostredí." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  loader: ({ context: { queryClient }, params }) => Promise.all([
    queryClient.ensureQueryData(transactionQuery(params.id)),
    queryClient.ensureQueryData(accountsQuery),
    queryClient.ensureQueryData(recipientsQuery),
    queryClient.ensureQueryData(profileQuery),
  ]),
  errorComponent: () => <div className="min-h-dvh bg-background"><PageHeader title="Detail pohybu" back="/pohyby" /><p className="px-5 py-6 text-muted-foreground">Tento pohyb sa nenašiel.</p></div>,
  component: TransactionDetail,
});

const STATUS: Record<string, string> = { completed: "Zaúčtovaná", scheduled: "Naplánovaná", failed: "Zlyhala – nedostatok prostriedkov", cancelled: "Zrušená" };
const actionClass = "h-auto min-h-28 min-w-0 flex-col justify-start gap-2 whitespace-normal rounded-none p-0 text-center text-[11px] font-normal leading-snug hover:bg-transparent disabled:opacity-40 [&_svg]:size-6";
const iconClass = "grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-background text-primary";

function TransactionDetail() {
  const { id } = Route.useParams();
  const qc = useQueryClient();
  const invalidateMoney = useInvalidateMoney();
  const { data: tx } = useSuspenseQuery(transactionQuery(id));
  const { data: accounts } = useSuspenseQuery(accountsQuery);
  const { data: recipients } = useSuspenseQuery(recipientsQuery);
  const { data: profile } = useSuspenseQuery(profileQuery);
  const [requestOpen, setRequestOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [templateName, setTemplateName] = useState(tx.counterparty_name);
  const [exporting, setExporting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const account = accounts.find((a) => a.id === tx.account_id);
  const incoming = tx.direction === "in";
  const { saved, canRepeat, canSaveRecipient } = transactionActions(tx, recipients);
  const saveRecipient = useBankMutation(() => createRecipient({ name: tx.counterparty_name, iban: tx.counterparty_iban ?? "" }), [qk.recipients]);
  const setCategory = useBankMutation((category: string) => updateTransactionCategory(tx.id, category), [qk.transactions]);
  const saveTemplate = useBankMutation((name: string) => createTemplate({
    name, recipient_name: tx.counterparty_name, iban: tx.counterparty_iban ?? "", amount: Number(tx.amount),
    variable_symbol: tx.variable_symbol, constant_symbol: tx.constant_symbol, specific_symbol: tx.specific_symbol, message: tx.message,
  }), [qk.templates]);

  async function exportPdf() {
    if (exporting) return;
    setExporting(true);
    try {
      const { generatePaymentPdf } = await import("@/lib/export-pdf");
      await generatePaymentPdf(transactionPdfData(tx, account, profile));
      toast.success("PDF bolo pripravené na stiahnutie");
    } catch { toast.error("Nepodarilo sa vygenerovať PDF. Skúste znova."); }
    finally { setExporting(false); }
  }

  async function shareText(text: string, title: string) {
    setSharing(true);
    try {
      if (navigator.share) await navigator.share({ title, text });
      else { await navigator.clipboard.writeText(text); toast.success("Údaje skopírované do schránky"); }
      setRequestOpen(false);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) toast.error("Zdieľanie sa nepodarilo. Skúste skopírovať údaje.");
    } finally { setSharing(false); }
  }

  async function cancel() {
    setCancelling(true);
    try {
      const ok = await cancelScheduledPayment(tx.id);
      if (ok) toast.success("Naplánovaná platba bola zrušená");
      else toast.error("Platbu už nie je možné zrušiť");
      await Promise.all([invalidateMoney(), qc.invalidateQueries({ queryKey: qk.transaction(tx.id) })]);
    } catch (error) { toast.error(bankErrorMessage(error)); }
    finally { setCancelling(false); }
  }

  return (
    <div className="min-h-dvh overflow-x-hidden bg-background pb-[calc(env(safe-area-inset-bottom)+1.5rem)] animate-page-in">
      <PageHeader title="Detail pohybu" back="/pohyby" className="[&_h1]:text-xl" />
      <section className="px-4 py-7">
        <h2 className="mb-7 break-words text-xl font-semibold">{tx.counterparty_name || "Platba"}</h2>
        <p className="mb-1 text-sm text-muted-foreground">Suma</p>
        <Money value={tx.amount} currency={tx.currency} signed={incoming ? "in" : "out"} className={cn("block text-[2rem] font-medium sm:text-[2.6rem]", incoming ? "text-positive" : "text-negative")} />
        {tx.status !== "completed" && <p className="mt-2 text-sm text-muted-foreground">{STATUS[tx.status] ?? tx.status}</p>}
      </section>

      <section aria-label="Akcie pohybu" className="grid grid-cols-4 gap-2 bg-field px-4 pt-5 pb-2">
        {canRepeat ? <Button asChild variant="ghost" className={actionClass}>
          <Link to="/platba" search={{ repeat: tx.id }}><span className={iconClass}><Repeat /></span><span>Duplikovať<br />platbu</span></Link>
        </Button> : <Button variant="ghost" className={actionClass} disabled><span className={iconClass}><Repeat /></span><span>Duplikovať<br />platbu</span></Button>}
        <Button variant="ghost" className={actionClass} disabled={!canSaveRecipient || saveRecipient.isPending} title={saved ? "Príjemca je už uložený" : "Pridať príjemcu"} onClick={() => saveRecipient.mutate(undefined, {
          onSuccess: () => toast.success("Príjemca uložený"), onError: (error) => toast.error(bankErrorMessage(error)),
        })}><span className={iconClass}><UserPlus /></span><span>{saveRecipient.isPending ? "Ukladám…" : <>Pridať<br />príjemcu</>}</span></Button>
        <Button variant="ghost" className={actionClass} disabled={exporting} onClick={exportPdf}><span className={cn(iconClass, "text-base")}>PDF</span><span>{exporting ? "Generujem…" : <>Exportovať<br />do PDF</>}</span></Button>
        <Button variant="ghost" className={actionClass} disabled={!account?.iban} onClick={() => setRequestOpen(true)}><span className={iconClass}><CreditCard /></span><span>Vyžiadať<br />platbu</span></Button>
      </section>

      <section className="px-4 [&>div]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] [&>div]:gap-3 [&>div>span]:text-sm">
        <DetailRow label="SWIFT kód banky" value={swiftFromIban(tx.counterparty_iban) ?? "Neuvedené"} />
        <DetailRow label="Dátum spracovania" value={<span className="tabular-nums">{tx.status === "completed" ? formatShortDate(tx.booked_at) : "Nezaúčtované"}</span>} />
        <DetailRow label="Dátum zúčtovania" value={<span className="tabular-nums">{tx.status === "completed" ? formatShortDate(tx.execution_date) : "Nezaúčtované"}</span>} />
        <DetailRow label="Popis transakcie" value={txTypeLabel(tx.tx_type, tx.direction)} />
        <DetailRow label="Spôsob spracovania" value={txTypeLabel(tx.tx_type, tx.direction)} />
        <DetailRow label="Zadaná cez" value="Internet banking Tatra banka" />
        <DetailRow label="Referencia platiteľa" value={tx.payer_reference || "Neuvedené"} />
        <DetailRow label="Referencia banky platiteľa" value="Neuvedené" />
        <DetailRow label="Informácia pre príjemcu" value={tx.message || "Neuvedené"} />
        <DetailRow label="Detail papierového výpisu" value={<span className="break-all text-xs">{tx.id}</span>} />
      </section>

      <details className="border-t border-border px-4 py-4">
        <summary className="flex cursor-pointer items-center justify-between text-sm">Ďalšie údaje a možnosti<ChevronDown className="h-5 w-5 text-primary" /></summary>
        <div className="mt-3 flex flex-col gap-3">
          <DetailRow label="Stav" value={STATUS[tx.status] ?? tx.status} />
          <DetailRow label="Účet" value={account?.name ?? "Neuvedené"} />
          <DetailRow label="IBAN protistrany" value={<span className="tabular-nums text-sm">{formatIban(tx.counterparty_iban ?? "") || "Neuvedené"}</span>} />
          <DetailRow label="Dátum splatnosti" value={<span className="tabular-nums">{formatShortDate(tx.execution_date)}</span>} />
          {tx.variable_symbol && <DetailRow label="Variabilný symbol" value={<span className="tabular-nums">{tx.variable_symbol}</span>} />}
          {tx.specific_symbol && <DetailRow label="Špecifický symbol" value={<span className="tabular-nums">{tx.specific_symbol}</span>} />}
          {tx.constant_symbol && <DetailRow label="Konštantný symbol" value={<span className="tabular-nums">{tx.constant_symbol}</span>} />}
          {tx.balance_after !== null && <DetailRow label="Zostatok po pohybe" value={<Money value={tx.balance_after} currency={tx.currency} sensitive />} />}
          {tx.co2_kg !== null && <DetailRow label="Uhlíková stopa" value={<span className="tabular-nums">{String(tx.co2_kg).replace(".", ",")} kg CO₂e</span>} />}
          <SelectField id="tx-category" label="Kategória pre MaFin" value={tx.category} disabled={setCategory.isPending} options={CATEGORY_KEYS.map((key) => ({ value: key, label: CATEGORIES[key].label }))} onChange={(event) => setCategory.mutate(event.target.value, {
            onSuccess: () => toast.success("Kategória uložená"), onError: (error) => toast.error(bankErrorMessage(error)),
          })} />
          {canRepeat && <Button variant="bankOutline" size="xl" onClick={() => setTemplateOpen(true)}><FileText />Vytvoriť šablónu</Button>}
          <Button variant="bankGhost" size="xl" disabled={sharing} onClick={() => shareText([
            "Detail pohybu – simulované prostredie", `Stav: ${STATUS[tx.status] ?? tx.status}`,
            `Suma: ${formatMoney(tx.amount, tx.currency)}`, `Protistrana: ${tx.counterparty_name}`,
            `IBAN: ${formatIban(tx.counterparty_iban ?? "")}`, `Dátum: ${formatShortDate(tx.booked_at)}`, `ID: ${tx.id}`,
          ].join("\n"), "Detail pohybu")}><Share2 />Zdieľať potvrdenie</Button>
        </div>
      </details>
      {tx.status === "scheduled" && <div className="px-4"><Button variant="bankDanger" size="xl" disabled={cancelling} onClick={cancel}><XCircle />{cancelling ? "Ruším…" : "Zrušiť naplánovanú platbu"}</Button></div>}

      <BottomSheet open={requestOpen} onOpenChange={setRequestOpen} title="Vyžiadať platbu">
        <div className="flex flex-col gap-4">
          <p className="text-xs text-muted-foreground">Simulovaná žiadosť o platbu</p>
          <Money value={tx.amount} currency={tx.currency} className="text-3xl font-bold" />
          <p className="break-words text-sm">{profile.full_name}</p>
          <p className="break-words text-sm tabular-nums">{formatIban(account?.iban ?? "")}</p>
          <Button variant="bank" size="xl" disabled={sharing} onClick={() => {
            try { void shareText(paymentRequestText(tx, account, profile), "Žiadosť o platbu"); }
            catch { toast.error("Účet nie je dostupný"); }
          }}><Share2 />Zdieľať žiadosť</Button>
          <Button variant="bankOutline" size="xl" onClick={async () => {
            try { await navigator.clipboard.writeText(paymentRequestText(tx, account, profile)); toast.success("Údaje skopírované do schránky"); }
            catch { toast.error("Kopírovanie nie je dostupné"); }
          }}>Kopírovať údaje</Button>
        </div>
      </BottomSheet>
      <BottomSheet open={templateOpen} onOpenChange={setTemplateOpen} title="Nová šablóna">
        <form className="flex flex-col gap-4" onSubmit={(event) => {
          event.preventDefault();
          const name = templateName.trim();
          if (!name) return void toast.error("Zadajte názov šablóny");
          saveTemplate.mutate(name.slice(0, 60), { onSuccess: () => { toast.success("Šablóna uložená"); setTemplateOpen(false); }, onError: (error) => toast.error(bankErrorMessage(error)) });
        }}>
          <TextField id="tpl-name" label="Názov šablóny" maxLength={60} value={templateName} onChange={(event) => setTemplateName(event.target.value)} />
          <Button type="submit" variant="bank" size="xl" disabled={saveTemplate.isPending}>Uložiť šablónu</Button>
        </form>
      </BottomSheet>
    </div>
  );
}
