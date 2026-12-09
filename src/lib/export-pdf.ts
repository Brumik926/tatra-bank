
import { formatMoney, formatShortDate, formatTime } from "@/lib/format";
import { txTypeLabel } from "@/lib/categories";
import { swiftFromIban } from "@/lib/iban";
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

    doc.line(20, 263, 190, 263);

    doc.text(
      "",
      20,
      269
    );


    doc.text(
      `Vygenerované: ${formatShortDate(generatedAt)} ${formatTime(generatedAt)}`,
      20,
      280
    );

    doc.text(
      `Strana ${doc.getNumberOfPages()}`,
      190,
      280,
      { align: "right" }
    );
  }

  // ==========================================================
  // HLAVIČKA PDF
  // ==========================================================

  doc.setFont("Roboto", "normal");
  doc.setFontSize(22);

  doc.text("Detail pohybu", 20, 26);

  // ==========================================================
  // LOGO TATRA BANKA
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
  const logoX = 190 - logoWidth;
  const logoY = 18;

  doc.addImage(
    logo.data,
    "PNG",
    logoX,
    logoY,
    logoWidth,
    logoHeight
  );

  // ==========================================================
  // INFORMÁCIE O ÚČTE
  // ==========================================================

  doc.setFontSize(10);

  doc.text(
    `IBAN: ${data.accountIban ?? "Neuvedené"}`,
    20,
    35
  );

  const accountLines = doc.splitTextToSize(
    `Názov účtu: ${data.accountName ?? "Neuvedené"}`,
    135
  ) as string[];

  doc.text(accountLines, 20, 41);

  let y = 47 + accountLines.length * 5;

  const ownerLines = doc.splitTextToSize(
    `Majiteľ účtu: ${data.clientName ?? "Neuvedené"}`,
    170
  ) as string[];

  doc.text(ownerLines, 20, y);

  y += ownerLines.length * 5 + 8;

  // ==========================================================
  // DETAILY PLATBY
  // ==========================================================

  const rows: [string, string][] = [
    ["Typ platby:", txTypeLabel(data.txType, data.direction)],
    ["Stav pohybu:", STATUS[data.status] ?? data.status],
    ["Účet:", data.counterpartyIban ?? "Neuvedené"],
    ["SWIFT kód banky:", swiftFromIban(data.counterpartyIban) ?? "Neuvedené"],
    ["Príjemca/Platiteľ:", data.counterpartyName || "Neuvedené"],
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
    [
      "Suma:",
      `${data.direction === "in" ? "+" : "−"} ${formatMoney(data.amount, data.currency)}`,
    ],
    ["Variabilný symbol:", data.variableSymbol ?? ""],
    ["Špecifický symbol:", data.specificSymbol ?? ""],
    ["Konštantný symbol:", data.constantSymbol ?? ""],
    ["Referencia platiteľa:", data.payerReference ?? ""],
    ["Informácia pre príjemcu:", data.message ?? ""],
    ["Popis transakcie:", txTypeLabel(data.txType, data.direction)],
    ["Identifikátor transakcie:", data.id],
    ["Referencia banky platiteľa:", "Neuvedené"],
    ["Pôvodná suma:", formatMoney(data.amount, data.currency)],
    ["Kurz:", "Neuvedené"],
    ["Poplatok za spracovanie:", "Neuvedené"],
    ["Zadané cez:", "Internet banking Tatra banka"],
  ];

  // ==========================================================
  // VYKRESLENIE RIADKOV
  // ==========================================================

  doc.setFontSize(9);

  for (const [label, value] of rows) {
    const lines = doc.splitTextToSize(
      value || "—",
      104
    ) as string[];

    const height = Math.max(
      6,
      lines.length * 4.5 + 2
    );

    if (y + height > 253) {
      footer();
      doc.addPage();
      doc.setFontSize(9);
      y = 25;
    }

    doc.text(label, 20, y);
    doc.text(lines, 86, y);

    y += height;
  }

  // ==========================================================
  // DETAIL VÝPISU
  // ==========================================================

  if (y + 33 > 253) {
    footer();
    doc.addPage();
    y = 25;
  }

  doc.setFontSize(9);

  doc.text("Detail výpisu:", 20, y + 5);

  const statement = doc.splitTextToSize(
    [
      `Pohyb: ${data.id}`,
      `Suma: ${formatMoney(data.amount, data.currency)}; Stav: ${STATUS[data.status] ?? data.status}`,
      `${data.direction === "in" ? "Platiteľ" : "Príjemca"}: ${data.counterpartyName}`,
      `Účet: ${data.counterpartyIban ?? "Neuvedené"}`,
    ].join("\n"),
    104
  ) as string[];

  for (const line of statement) {
    y += 5;

    if (y > 253) {
      footer();
      doc.addPage();
      doc.setFontSize(9);
      y = 25;
    }

    doc.text(line, 86, y);
  }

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
