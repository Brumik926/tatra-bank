
import { formatMoney, formatShortDate, formatTime } from "@/lib/format";
import { txTypeLabel } from "@/lib/categories";
import { formatIban, getBankByIban, swiftFromIban } from "@/lib/iban";
import type { transactionPdfData } from "@/lib/transaction-detail";

export type TransactionPdfData = ReturnType<typeof transactionPdfData>;

let fontPromise: Promise<string> | undefined;
let logoPromise: Promise<{ data: string; width: number; height: number }> | undefined;

// ============================================================
// NAČÍTANIE PÍSMA ROBOTO
// Súbor: public/fonts/Roboto-Regular.ttf
// ============================================================

function loadFont() {
  fontPromise ??= fetch("/fonts/Roboto-Regular.ttf")
    .then(async (response) => {
      if (!response.ok) {
        throw new Error("PDF písmo sa nepodarilo načítať.");
      }

      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = "";

      for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(
          ...bytes.subarray(i, i + 8192)
        );
      }

      return btoa(binary);
    })
    .catch((error: unknown) => {
      fontPromise = undefined;
      throw error;
    });

  return fontPromise;
}

// ============================================================
// NAČÍTANIE LOGA TATRA BANKA
// Súbor: public/tatra-banka-logo.png
// ============================================================

function loadBankLogo() {
  logoPromise ??= (async () => {
    const response = await fetch("/tatra-banka-logo.png");

    if (!response.ok) {
      throw new Error(
        "Logo Tatra banka sa nepodarilo načítať. " +
        "Skontroluj public/tatra-banka-logo.png."
      );
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = "";

    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(
        ...bytes.subarray(i, i + 8192)
      );
    }

    const data = `data:image/png;base64,${btoa(binary)}`;

    const image = new Image();
    image.src = data;

    await image.decode();

    if (!image.naturalWidth || !image.naturalHeight) {
      throw new Error("Obrázok loga Tatra banka je neplatný.");
    }

    return {
      data,
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  })().catch((error: unknown) => {
    logoPromise = undefined;
    throw error;
  });

  return logoPromise;
}

// ============================================================
// STAVY TRANSAKCIÍ
// ============================================================

const STATUS: Record<string, string> = {
  completed: "Zaúčtovaná",
  scheduled: "Naplánovaná",
  failed: "Zlyhala",
  cancelled: "Zrušená",
};

// A4, okraje 20 mm: obsah 20–190 mm, šírka 170 mm.
const MARGIN = 20;
const CONTENT_WIDTH = 170;
const RIGHT = 190;

// ============================================================
// GENEROVANIE PDF
// ============================================================

export async function buildPaymentPdf(
  data: TransactionPdfData,
  font: string,
  generatedAt = new Date()
) {
  const { jsPDF } = await import("jspdf");

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

 doc.addFileToVFS("Roboto-Regular.ttf", font);
  doc.addFont("Roboto-Regular.ttf", "Roboto", "normal");
  doc.setFont("Roboto", "normal");

  // ==========================================================
  // PÄTIČKA PDF
  // ==========================================================

  function footer() {
    doc.setFont("Roboto", "normal");
    doc.setFontSize(8);
    doc.setLineWidth(0.2);
    doc.setDrawColor(0, 0, 0);
    doc.setTextColor(0, 0, 0);

    doc.line(MARGIN, 263, RIGHT, 263);

    doc.text(
      `Vygenerované: ${formatShortDate(generatedAt)} ${formatTime(generatedAt)}`,
      MARGIN,
      280
    );

    doc.text(
      `Strana ${doc.getNumberOfPages()}`,
      RIGHT,
      280,
      { align: "right" }
    );
  }

  function sectionHeading(title: string, y: number) {
    doc.setFillColor(240, 240, 240);
    doc.rect(MARGIN, y - 5, CONTENT_WIDTH, 7, "F");
    doc.setFontSize(10);
    doc.setTextColor(0, 0, 0);
    doc.text(title, MARGIN + 4, y);
    return y + 9;
  }

  // ==========================================================
  // HLAVIČKA PDF
  // ==========================================================

  const logo = await loadBankLogo();

  const maxLogoWidth = 38;
  const maxLogoHeight = 14;

  // Zachovanie pôvodných proporcií loga
  const scale = Math.min(
    maxLogoWidth / logo.width,
    maxLogoHeight / logo.height
  );

  const logoWidth = logo.width * scale;
  const logoHeight = logo.height * scale;

  // Pravý horný roh
  const logoX = RIGHT - logoWidth;
  const logoY = 18;

  doc.addImage(
    logo.data,
    "PNG",
    logoX,
    logoY,
    logoWidth,
    logoHeight
  );

  doc.setFont("Roboto", "normal");
  doc.setFontSize(20);
  doc.text("Potvrdenie o zrealizovanej platbe", MARGIN, 26);

  doc.setFontSize(10);
  doc.text("Tatra banka, a.s.", MARGIN, 33);

  doc.setLineWidth(0.5);
  doc.line(MARGIN, 38, RIGHT, 38);

  // ==========================================================
  // SÚHRN: SUMA, STAV, DÁTUM
  // ==========================================================

  let y = 44;
  const summaryH = 24;
  doc.setFillColor(245, 245, 245);
  doc.rect(MARGIN, y, CONTENT_WIDTH, summaryH, "F");
  doc.setDrawColor(220, 220, 220);
  doc.setLineWidth(0.2);
  doc.rect(MARGIN, y, CONTENT_WIDTH, summaryH, "S");

  const amountText = `${data.direction === "in" ? "+" : "−"} ${formatMoney(data.amount, data.currency)}`;
  const bookedText = data.status === "completed"
    ? formatShortDate(data.executionDate)
    : "Nezaúčtované";

  doc.setFontSize(8);
  doc.text("Suma", MARGIN + 4, y + 7);
  doc.setFontSize(18);
  doc.text(amountText, MARGIN + 4, y + 17);

  doc.setFontSize(8);
  doc.text("Stav pohybu", 112, y + 7);
  doc.setFontSize(11);
  doc.text(STATUS[data.status] ?? data.status, 112, y + 17);

  doc.setFontSize(8);
  doc.text("Dátum zúčtovania", 152, y + 7);
  doc.setFontSize(11);
  doc.text(bookedText, 152, y + 17);

  y += summaryH + 8;

  // ==========================================================
  // PLATITEĽ A PRÍJEMCA — DVA STĹPCE
  // ==========================================================

  const boxW = 80;
  const boxH = 40;
  const boxY = y;
  const recipientBank = getBankByIban(data.counterpartyIban);
  const recipientBankLine = recipientBank
    ? `${recipientBank.name} • ${recipientBank.swift}`
    : "Neuvedené";

  for (const boxX of [MARGIN, 110]) {
    doc.setFillColor(255, 255, 255);
    doc.rect(boxX, boxY, boxW, boxH, "F");
    doc.setDrawColor(220, 220, 220);
    doc.setLineWidth(0.2);
    doc.rect(boxX, boxY, boxW, boxH, "S");
  }

  // Platiteľ (ľavý stĺpec)
  doc.setFontSize(8);
  doc.text("PLATITEĽ", MARGIN + 4, boxY + 7);
  doc.setFontSize(11);
  doc.text(
    doc.splitTextToSize(data.clientName ?? "Neuvedené", boxW - 8) as string[],
    MARGIN + 4,
    boxY + 14
  );
  doc.setFontSize(8);
  doc.text("IBAN", MARGIN + 4, boxY + 22);
  doc.setFontSize(9);
  doc.text(
    data.accountIban ? formatIban(data.accountIban) : "Neuvedené",
    MARGIN + 4,
    boxY + 28
  );
  doc.setFontSize(8);
  doc.text(data.accountName ?? "Neuvedené", MARGIN + 4, boxY + 35);

  // Príjemca (pravý stĺpec)
  doc.setFontSize(8);
  doc.text("PRÍJEMCA", 114, boxY + 7);
  doc.setFontSize(11);
  doc.text(
    doc.splitTextToSize(data.counterpartyName || "Neuvedené", boxW - 8) as string[],
    114,
    boxY + 14
  );
  doc.setFontSize(8);
  doc.text("IBAN", 114, boxY + 22);
  doc.setFontSize(9);
  doc.text(
    data.counterpartyIban ? formatIban(data.counterpartyIban) : "Neuvedené",
    114,
    boxY + 28
  );
  doc.setFontSize(8);
  doc.text(
    doc.splitTextToSize(recipientBankLine, boxW - 8) as string[],
    114,
    boxY + 35
  );

  y = boxY + boxH + 10;

  // ==========================================================
  // DETAILY PLATBY — TABUĽKA
  // ==========================================================

  y = sectionHeading("Detaily platby", y);

  const rows: [string, string][] = [
    ["Typ platby:", txTypeLabel(data.txType, data.direction)],
    [
      "Dátum spracovania:",
      data.status === "completed"
        ? formatShortDate(data.bookedAt)
        : "Nezaúčtované",
    ],
    [
      "Dátum zúčtovania:",
      data.status === "completed"
        ? formatShortDate(data.executionDate)
        : "Nezaúčtované",
    ],
    ["Dátum splatnosti:", formatShortDate(data.executionDate)],
    ["Variabilný symbol:", data.variableSymbol ?? ""],
    ["Špecifický symbol:", data.specificSymbol ?? ""],
    ["Konštantný symbol:", data.constantSymbol ?? ""],
    ["Referencia platiteľa:", data.payerReference ?? ""],
    ["Informácia pre príjemcu:", data.message ?? ""],
    ["Identifikátor transakcie:", data.id],
    ["Poplatok za spracovanie:", "—"],
    ["Zadané cez:", "Internet banking Tatra banka"],
  ];

  doc.setFontSize(9);

  rows.forEach(([label, value], index) => {
    const lines = doc.splitTextToSize(
      value || "—",
      100
    ) as string[];

    const height = Math.max(
      7,
      lines.length * 4.5 + 2
    );

    if (y + height > 253) {
      footer();
      doc.addPage();
      doc.setFontSize(9);
      y = 25;
    }

    if (index % 2 === 0) {
      doc.setFillColor(245, 245, 245);
      doc.rect(MARGIN, y - 4.5, CONTENT_WIDTH, height, "F");
    }

    doc.setTextColor(0, 0, 0);
    doc.text(label, MARGIN + 4, y);
    doc.text(lines, 86, y);

    y += height;
  });

  y += 6;

  // ==========================================================
  // POTVRDENIE A POZNÁMKA
  // ==========================================================

  if (y + 20 > 253) {
    footer();
    doc.addPage();
    doc.setFontSize(9);
    y = 25;
  }

  doc.setFontSize(9);

  if (data.status === "completed") {
    const confirmLines = doc.splitTextToSize(
      "Tatra banka, a.s. týmto potvrdzuje, že platba uvedená v tomto dokumente bola spracovaná a zaúčtovaná v súlade s údajmi vyššie.",
      CONTENT_WIDTH
    ) as string[];
    doc.text(confirmLines, MARGIN, y);
    y += confirmLines.length * 5 + 4;
  }

  doc.setFontSize(8);

  const noteLines = doc.splitTextToSize(
    "Tento dokument bol vygenerovaný elektronicky a nevyžaduje podpis ani pečiatku.",
    CONTENT_WIDTH
  ) as string[];

  doc.text(noteLines, MARGIN, y);

  // ==========================================================
  // UKONČENIE PDF
  // ==========================================================

  footer();

  return doc;
}

// ============================================================
// EXPORT PDF DO ZARIADENIA
// ============================================================

export async function generatePaymentPdf(
  data: TransactionPdfData
) {
  const font = await loadFont();

  const doc = await buildPaymentPdf(data, font);

  doc.save(`potvrdenie-platby-${data.id}.pdf`);
}
