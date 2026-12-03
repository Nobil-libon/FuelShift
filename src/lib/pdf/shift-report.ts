import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { Role } from "@/lib/auth/profile";
import {
  classifyDiscrepancy,
  discrepancyLabel,
  formatLitres,
  formatMoneyInr,
  formatUtcTimestamp,
  shortUuid,
  summarizeReadingsByProduct,
} from "@/lib/shifts/presentation";
import type { AuditDto, ShiftDetailDto } from "@/types/contracts";

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const MARGIN_X = 40;
const TOP_START_Y = A4_HEIGHT - 44;
const BOTTOM_LIMIT_Y = 54;
const CONTENT_WIDTH = A4_WIDTH - MARGIN_X * 2;

const COLOR_TEAL = rgb(0.059, 0.463, 0.431); // #0f766e
const COLOR_TEAL_LIGHT = rgb(0.941, 0.992, 0.980);
const COLOR_DARK = rgb(0.059, 0.090, 0.165); // #0f172a
const COLOR_MUTED = rgb(0.392, 0.455, 0.545); // #64748b
const COLOR_BORDER = rgb(0.820, 0.859, 0.902); // #cbd5e1
const COLOR_HEADER_BG = rgb(0.961, 0.973, 0.984); // #f5f8fb
const COLOR_WARN_BG = rgb(0.996, 0.949, 0.949);
const COLOR_WARN_TEXT = rgb(0.600, 0.106, 0.106);

export interface ShiftPdfInput {
  detail: ShiftDetailDto;
  auditItems: ReadonlyArray<AuditDto>;
  attendantDisplay: string;
  reviewerDisplay: string | null;
  viewerRole: Role;
  generatedAtIso?: string;
}

/** Sanitizes arbitrary text so standard WinAnsi PDF fonts never throw encoding errors. */
export function sanitizePdfText(input: string | null | undefined): string {
  if (!input) return "—";
  return input
    .replace(/\u20B9/g, "INR ")
    .replace(/\u2192/g, "->")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\r?\n/g, " ")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "?")
    .replace(/\s+/g, " ")
    .trim();
}

function wrapTextToWidth(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const safe = sanitizePdfText(text);
  if (!safe) return ["—"];
  const words = safe.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = "";
    }
    // Hard-break oversized single tokens cleanly so nothing overflows column bounds
    if (font.widthOfTextAtSize(word, size) <= maxWidth) {
      current = word;
    } else {
      let chunk = "";
      for (const ch of word) {
        if (font.widthOfTextAtSize(chunk + ch, size) <= maxWidth) {
          chunk += ch;
        } else {
          if (chunk) lines.push(chunk);
          chunk = ch;
        }
      }
      current = chunk;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : ["—"];
}

function fitTextSingleLine(text: string, font: PDFFont, size: number, maxWidth: number): string {
  const safe = sanitizePdfText(text);
  if (font.widthOfTextAtSize(safe, size) <= maxWidth) return safe;
  let truncated = safe;
  while (truncated.length > 1 && font.widthOfTextAtSize(`${truncated}...`, size) > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return `${truncated}...`;
}

export async function buildShiftPdfDocument(input: ShiftPdfInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const { shift, readings, collections } = input.detail;
  const generatedIso = input.generatedAtIso ?? new Date().toISOString();

  pdf.setTitle(`FuelShift Shift #${shift.shift_number} Report`);
  pdf.setAuthor("FuelShift");
  pdf.setSubject(`Shift #${shift.shift_number} Operations & Reconciliation Report`);

  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdf.embedFont(StandardFonts.Courier);

  const pages: PDFPage[] = [];
  let page = pdf.addPage([A4_WIDTH, A4_HEIGHT]);
  pages.push(page);
  let y = TOP_START_Y;

  function drawContinuationHeader(targetPage: PDFPage) {
    targetPage.drawText("FUELSHIFT", {
      x: MARGIN_X,
      y: A4_HEIGHT - 28,
      size: 9,
      font: fontBold,
      color: COLOR_TEAL,
    });
    targetPage.drawText(`Shift #${shift.shift_number} Report (Continued) · Status: ${shift.status}`, {
      x: MARGIN_X + 68,
      y: A4_HEIGHT - 28,
      size: 8.5,
      font: fontRegular,
      color: COLOR_MUTED,
    });
    targetPage.drawLine({
      start: { x: MARGIN_X, y: A4_HEIGHT - 34 },
      end: { x: A4_WIDTH - MARGIN_X, y: A4_HEIGHT - 34 },
      thickness: 0.75,
      color: COLOR_BORDER,
    });
  }

  function ensureSpace(requiredHeight: number, onNewPage?: () => void) {
    if (y - requiredHeight >= BOTTOM_LIMIT_Y) return;
    page = pdf.addPage([A4_WIDTH, A4_HEIGHT]);
    pages.push(page);
    drawContinuationHeader(page);
    y = TOP_START_Y - 12;
    if (onNewPage) onNewPage();
  }

  // Page 1 Header / Branding
  page.drawRectangle({
    x: MARGIN_X,
    y: y - 48,
    width: CONTENT_WIDTH,
    height: 54,
    color: COLOR_TEAL_LIGHT,
    borderColor: COLOR_TEAL,
    borderWidth: 1,
  });
  page.drawText("FUELSHIFT", {
    x: MARGIN_X + 12,
    y: y - 14,
    size: 11,
    font: fontBold,
    color: COLOR_TEAL,
  });
  page.drawText("Shift Operations & Reconciliation Report", {
    x: MARGIN_X + 12,
    y: y - 31,
    size: 14,
    font: fontBold,
    color: COLOR_DARK,
  });
  page.drawText(`Generated: ${sanitizePdfText(formatUtcTimestamp(generatedIso))} IST`, {
    x: MARGIN_X + 12,
    y: y - 43,
    size: 8,
    font: fontRegular,
    color: COLOR_MUTED,
  });

  const badgeLabel = `SHIFT #${shift.shift_number} · ${shift.status} · v${shift.version}`;
  const badgeWidth = Math.max(145, fontBold.widthOfTextAtSize(badgeLabel, 9) + 18);
  page.drawRectangle({
    x: A4_WIDTH - MARGIN_X - badgeWidth - 10,
    y: y - 27,
    width: badgeWidth,
    height: 20,
    color: COLOR_TEAL,
  });
  page.drawText(badgeLabel, {
    x: A4_WIDTH - MARGIN_X - badgeWidth - 1,
    y: y - 20,
    size: 8.5,
    font: fontBold,
    color: rgb(1, 1, 1),
  });

  y -= 66;

  // Shift Metadata & Timestamps Grid
  const metaRows: Array<[string, string, string, string]> = [
    [
      "Attendant",
      input.attendantDisplay,
      "Reviewer",
      input.reviewerDisplay ?? (shift.reviewed_by ? shortUuid(shift.reviewed_by) : "—"),
    ],
    [
      "Opened (IST)",
      formatUtcTimestamp(shift.opened_at),
      "Submitted (IST)",
      formatUtcTimestamp(shift.submitted_at),
    ],
    [
      "Reviewed (IST)",
      formatUtcTimestamp(shift.reviewed_at),
      "Shift ID",
      shift.id,
    ],
  ];

  const metaBoxHeight = metaRows.length * 22 + 12;
  page.drawRectangle({
    x: MARGIN_X,
    y: y - metaBoxHeight,
    width: CONTENT_WIDTH,
    height: metaBoxHeight,
    color: rgb(1, 1, 1),
    borderColor: COLOR_BORDER,
    borderWidth: 0.75,
  });

  let metaY = y - 16;
  for (const [k1, v1, k2, v2] of metaRows) {
    page.drawText(`${k1}:`, { x: MARGIN_X + 10, y: metaY, size: 8.5, font: fontBold, color: COLOR_MUTED });
    page.drawText(fitTextSingleLine(v1, fontRegular, 8.5, 175), {
      x: MARGIN_X + 78,
      y: metaY,
      size: 8.5,
      font: fontRegular,
      color: COLOR_DARK,
    });
    page.drawText(`${k2}:`, { x: MARGIN_X + 262, y: metaY, size: 8.5, font: fontBold, color: COLOR_MUTED });
    page.drawText(fitTextSingleLine(v2, fontRegular, 8.5, 178), {
      x: MARGIN_X + 328,
      y: metaY,
      size: 8.5,
      font: fontRegular,
      color: COLOR_DARK,
    });
    metaY -= 22;
  }
  y -= metaBoxHeight + 16;

  // Section 1: Nozzle-wise Snapshotted Readings Table (Multi-page with repeated headers)
  const readingCols = [
    { label: "Nozzle", width: 58, align: "left" as const },
    { label: "Product", width: 58, align: "left" as const },
    { label: "Opening (L)", width: 78, align: "right" as const },
    { label: "Closing (L)", width: 78, align: "right" as const },
    { label: "Litres Sold", width: 74, align: "right" as const },
    { label: "Price/L (INR)", width: 76, align: "right" as const },
    { label: "Sales (INR)", width: 93, align: "right" as const },
  ];

  function drawSectionHeading(title: string) {
    page.drawText(title, {
      x: MARGIN_X,
      y,
      size: 11,
      font: fontBold,
      color: COLOR_DARK,
    });
    y -= 14;
  }

  function drawReadingsTableHeader() {
    const headerHeight = 20;
    page.drawRectangle({
      x: MARGIN_X,
      y: y - headerHeight,
      width: CONTENT_WIDTH,
      height: headerHeight,
      color: COLOR_HEADER_BG,
      borderColor: COLOR_BORDER,
      borderWidth: 0.75,
    });
    let colX = MARGIN_X;
    for (const col of readingCols) {
      const textWidth = fontBold.widthOfTextAtSize(col.label, 8);
      const tx = col.align === "right" ? colX + col.width - textWidth - 6 : colX + 6;
      page.drawText(col.label, { x: tx, y: y - 13, size: 8, font: fontBold, color: COLOR_DARK });
      colX += col.width;
    }
    y -= headerHeight;
  }

  ensureSpace(56);
  drawSectionHeading(`Nozzle Meter Readings & Snapshots (${readings.length})`);
  drawReadingsTableHeader();

  if (readings.length === 0) {
    ensureSpace(22, drawReadingsTableHeader);
    page.drawRectangle({
      x: MARGIN_X,
      y: y - 22,
      width: CONTENT_WIDTH,
      height: 22,
      borderColor: COLOR_BORDER,
      borderWidth: 0.5,
    });
    page.drawText("No nozzle reading snapshots recorded.", {
      x: MARGIN_X + 8,
      y: y - 14,
      size: 8.5,
      font: fontRegular,
      color: COLOR_MUTED,
    });
    y -= 22;
  } else {
    readings.forEach((r, idx) => {
      const rowHeight = 19;
      ensureSpace(rowHeight, () => {
        drawSectionHeading("Nozzle Meter Readings & Snapshots (Continued)");
        drawReadingsTableHeader();
      });

      page.drawRectangle({
        x: MARGIN_X,
        y: y - rowHeight,
        width: CONTENT_WIDTH,
        height: rowHeight,
        color: idx % 2 === 1 ? rgb(0.988, 0.992, 0.996) : rgb(1, 1, 1),
        borderColor: COLOR_BORDER,
        borderWidth: 0.5,
      });

      const cells = [
        r.code,
        r.product,
        r.opening,
        r.closing ?? "—",
        r.litres ?? "—",
        `INR ${r.price}`,
        formatMoneyInr(r.sales),
      ];
      let colX = MARGIN_X;
      cells.forEach((cell, cIdx) => {
        const col = readingCols[cIdx];
        const useMono = cIdx >= 2;
        const font = useMono ? fontMono : cIdx === 0 ? fontBold : fontRegular;
        const safe = fitTextSingleLine(cell, font, 8, col.width - 10);
        const w = font.widthOfTextAtSize(safe, 8);
        const tx = col.align === "right" ? colX + col.width - w - 6 : colX + 6;
        page.drawText(safe, { x: tx, y: y - 13, size: 8, font, color: COLOR_DARK });
        colX += col.width;
      });
      y -= rowHeight;
    });
  }

  y -= 14;

  // Section 2: Product Totals (Petrol & Diesel) + Collections + Reconciliation
  const productTotals = summarizeReadingsByProduct(readings);
  const discKind = classifyDiscrepancy(shift.discrepancy);
  const discStatusText = discrepancyLabel(discKind, shift.flagged);

  ensureSpace(155);
  drawSectionHeading("Product Sales Totals, Collections & Reconciliation");

  // Product summary bar
  const prodHeight = 42;
  page.drawRectangle({
    x: MARGIN_X,
    y: y - prodHeight,
    width: CONTENT_WIDTH,
    height: prodHeight,
    color: COLOR_HEADER_BG,
    borderColor: COLOR_BORDER,
    borderWidth: 0.75,
  });
  page.drawText("Total Petrol Sales:", {
    x: MARGIN_X + 10,
    y: y - 16,
    size: 8.5,
    font: fontBold,
    color: COLOR_TEAL,
  });
  page.drawText(
    `INR ${productTotals.petrolSales} (${formatLitres(productTotals.petrolLitres)})`,
    { x: MARGIN_X + 10, y: y - 30, size: 9, font: fontMono, color: COLOR_DARK },
  );
  page.drawText("Total Diesel Sales:", {
    x: MARGIN_X + 268,
    y: y - 16,
    size: 8.5,
    font: fontBold,
    color: rgb(0.706, 0.325, 0.035),
  });
  page.drawText(
    `INR ${productTotals.dieselSales} (${formatLitres(productTotals.dieselLitres)})`,
    { x: MARGIN_X + 268, y: y - 30, size: 9, font: fontMono, color: COLOR_DARK },
  );
  y -= prodHeight + 10;

  // Two side-by-side summary panels: Collections (left) and Reconciliation (right)
  const panelWidth = (CONTENT_WIDTH - 12) / 2;
  const panelHeight = 96;
  ensureSpace(panelHeight + 12);

  // Left: Collections
  page.drawRectangle({
    x: MARGIN_X,
    y: y - panelHeight,
    width: panelWidth,
    height: panelHeight,
    color: rgb(1, 1, 1),
    borderColor: COLOR_BORDER,
    borderWidth: 0.75,
  });
  page.drawText("COLLECTIONS", {
    x: MARGIN_X + 10,
    y: y - 16,
    size: 8.5,
    font: fontBold,
    color: COLOR_MUTED,
  });
  const colLines: Array<[string, string, boolean]> = collections
    ? [
        ["Cash", `INR ${collections.cash}`, false],
        ["UPI", `INR ${collections.upi}`, false],
        ["Card", `INR ${collections.card}`, false],
        ["Total Collections", `INR ${collections.total}`, true],
      ]
    : [["Status", "No collection channels recorded", false]];
  let ly = y - 34;
  for (const [label, val, bold] of colLines) {
    page.drawText(label, {
      x: MARGIN_X + 10,
      y: ly,
      size: 8.5,
      font: bold ? fontBold : fontRegular,
      color: COLOR_DARK,
    });
    const vw = fontMono.widthOfTextAtSize(val, 8.5);
    page.drawText(val, {
      x: MARGIN_X + panelWidth - vw - 10,
      y: ly,
      size: 8.5,
      font: fontMono,
      color: COLOR_DARK,
    });
    ly -= 16;
  }

  // Right: Reconciliation
  const rightX = MARGIN_X + panelWidth + 12;
  page.drawRectangle({
    x: rightX,
    y: y - panelHeight,
    width: panelWidth,
    height: panelHeight,
    color: shift.flagged ? COLOR_WARN_BG : rgb(1, 1, 1),
    borderColor: shift.flagged ? COLOR_WARN_TEXT : COLOR_BORDER,
    borderWidth: 0.75,
  });
  page.drawText("RECONCILIATION", {
    x: rightX + 10,
    y: y - 16,
    size: 8.5,
    font: fontBold,
    color: shift.flagged ? COLOR_WARN_TEXT : COLOR_MUTED,
  });
  const recLines: Array<[string, string, boolean]> = [
    ["Total Sales", formatMoneyInr(shift.total_sales), false],
    ["Total Collections", formatMoneyInr(shift.total_collections), false],
    ["Discrepancy Threshold", `INR ${shift.threshold}`, false],
    ["Discrepancy", formatMoneyInr(shift.discrepancy), true],
    ["Flagged Status", shift.flagged === null ? "PENDING" : shift.flagged ? "FLAGGED" : "WITHIN THRESHOLD", true],
  ];
  let ry = y - 32;
  for (const [label, val, bold] of recLines) {
    page.drawText(label, {
      x: rightX + 10,
      y: ry,
      size: 8,
      font: bold ? fontBold : fontRegular,
      color: shift.flagged && bold ? COLOR_WARN_TEXT : COLOR_DARK,
    });
    const vw = fontMono.widthOfTextAtSize(val, 8);
    page.drawText(val, {
      x: rightX + panelWidth - vw - 10,
      y: ry,
      size: 8,
      font: fontMono,
      color: shift.flagged && bold ? COLOR_WARN_TEXT : COLOR_DARK,
    });
    ry -= 14;
  }

  y -= panelHeight + 8;
  page.drawText(`Reconciliation Outcome: ${sanitizePdfText(discStatusText)}`, {
    x: MARGIN_X,
    y: y - 4,
    size: 8.5,
    font: fontRegular,
    color: COLOR_MUTED,
  });
  y -= 20;

  // Section 3: Manager Review Remark (if present)
  if (shift.review_remark) {
    const remarkLines = wrapTextToWidth(shift.review_remark, fontRegular, 8.5, CONTENT_WIDTH - 20);
    const boxHeight = remarkLines.length * 12 + 28;
    ensureSpace(boxHeight + 8);
    page.drawRectangle({
      x: MARGIN_X,
      y: y - boxHeight,
      width: CONTENT_WIDTH,
      height: boxHeight,
      color: COLOR_HEADER_BG,
      borderColor: COLOR_BORDER,
      borderWidth: 0.75,
    });
    page.drawText("Manager Review Remark:", {
      x: MARGIN_X + 10,
      y: y - 15,
      size: 8.5,
      font: fontBold,
      color: COLOR_DARK,
    });
    let remY = y - 29;
    for (const line of remarkLines) {
      page.drawText(line, { x: MARGIN_X + 10, y: remY, size: 8.5, font: fontRegular, color: COLOR_DARK });
      remY -= 12;
    }
    y -= boxHeight + 14;
  }

  // Section 4: Audit Timeline Table (Multi-page with repeated headers)
  const auditCols = [
    { label: "Event", width: 48 },
    { label: "Timestamp (IST)", width: 112 },
    { label: "Action", width: 112 },
    { label: "Actor / Kind", width: 92 },
    { label: "Details / Remark", width: 151 },
  ];

  function drawAuditHeader() {
    const headerHeight = 20;
    page.drawRectangle({
      x: MARGIN_X,
      y: y - headerHeight,
      width: CONTENT_WIDTH,
      height: headerHeight,
      color: COLOR_HEADER_BG,
      borderColor: COLOR_BORDER,
      borderWidth: 0.75,
    });
    let colX = MARGIN_X;
    for (const col of auditCols) {
      page.drawText(col.label, { x: colX + 5, y: y - 13, size: 8, font: fontBold, color: COLOR_DARK });
      colX += col.width;
    }
    y -= headerHeight;
  }

  ensureSpace(56);
  drawSectionHeading(`Shift Audit Timeline (${input.auditItems.length})`);
  drawAuditHeader();

  if (input.auditItems.length === 0) {
    ensureSpace(22, drawAuditHeader);
    page.drawRectangle({
      x: MARGIN_X,
      y: y - 22,
      width: CONTENT_WIDTH,
      height: 22,
      borderColor: COLOR_BORDER,
      borderWidth: 0.5,
    });
    page.drawText("No audit entries available for this role.", {
      x: MARGIN_X + 8,
      y: y - 14,
      size: 8.5,
      font: fontRegular,
      color: COLOR_MUTED,
    });
    y -= 22;
  } else {
    input.auditItems.forEach((ev, idx) => {
      const detailText = ev.remark
        ? ev.remark
        : `${ev.entity_type} #${ev.entity_id.slice(0, 8)}`;
      const wrappedDetail = wrapTextToWidth(detailText, fontRegular, 7.5, auditCols[4].width - 10);
      const rowHeight = Math.max(19, wrappedDetail.length * 10 + 9);

      ensureSpace(rowHeight, () => {
        drawSectionHeading("Shift Audit Timeline (Continued)");
        drawAuditHeader();
      });

      page.drawRectangle({
        x: MARGIN_X,
        y: y - rowHeight,
        width: CONTENT_WIDTH,
        height: rowHeight,
        color: idx % 2 === 1 ? rgb(0.988, 0.992, 0.996) : rgb(1, 1, 1),
        borderColor: COLOR_BORDER,
        borderWidth: 0.5,
      });

      const actorText =
        ev.actor_kind === "ADMIN"
          ? `ADMIN: ${ev.operator_ref ?? "Operator"}`
          : `APP: ${shortUuid(ev.actor_id)}`;
      const fixedCells = [
        `#${ev.id}`,
        formatUtcTimestamp(ev.created_at),
        ev.action,
        actorText,
      ];

      let colX = MARGIN_X;
      fixedCells.forEach((val, cIdx) => {
        const col = auditCols[cIdx];
        const safe = fitTextSingleLine(val, fontRegular, 7.5, col.width - 8);
        page.drawText(safe, {
          x: colX + 5,
          y: y - 12,
          size: 7.5,
          font: cIdx === 2 ? fontBold : fontRegular,
          color: COLOR_DARK,
        });
        colX += col.width;
      });

      let detailY = y - 12;
      for (const line of wrappedDetail) {
        page.drawText(line, {
          x: colX + 5,
          y: detailY,
          size: 7.5,
          font: fontRegular,
          color: COLOR_DARK,
        });
        detailY -= 10;
      }

      y -= rowHeight;
    });
  }

  // Stamp footer & Page X of Y across every page
  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    p.drawLine({
      start: { x: MARGIN_X, y: 36 },
      end: { x: A4_WIDTH - MARGIN_X, y: 36 },
      thickness: 0.5,
      color: COLOR_BORDER,
    });
    p.drawText("FuelShift — Generated from persisted server records", {
      x: MARGIN_X,
      y: 24,
      size: 7.5,
      font: fontRegular,
      color: COLOR_MUTED,
    });
    const pageStr = `Page ${idx + 1} of ${totalPages}`;
    const pw = fontRegular.widthOfTextAtSize(pageStr, 7.5);
    p.drawText(pageStr, {
      x: A4_WIDTH - MARGIN_X - pw,
      y: 24,
      size: 7.5,
      font: fontRegular,
      color: COLOR_MUTED,
    });
  });

  return pdf.save();
}
