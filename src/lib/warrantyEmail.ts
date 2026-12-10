import type { StoredOrder } from "./orderStorage";

// Mail a REVO per "Activación de la garantía oficial telemática".
// Grafica approvata da REVO: docs/mail-attivazione-garanzia.html (non cambiarla).
// Testi in italiano; i valori scritti dal cliente restano come li ha scritti.

export type WarrantyEmailInput = {
  // null = dati del modulo non trovati: si manda comunque la mail del pagamento con un avviso.
  order: StoredOrder | null;
  contents: Map<string, Buffer>;
  reference: string;
  // Dati salvati su Stripe, usati se mancano quelli del modulo.
  fallbackName: string;
  fallbackEmail: string;
  payment: { id: string; amountCents: number; paidAt: Date };
};

export type EmailAttachment = { filename: string; content: Buffer; contentType: string; contentId?: string };

// Nomi italiani dei campi del form (src/data/serviceCatalog.ts).
const FILE_LABELS: Record<string, string> = {
  labelFile: "Etichetta",
  invoiceFile: "Fattura di acquisto",
  backPhoto: "Retro",
  outsidePhoto: "Esterno",
  widePhoto: "Vista generale",
  installationSketch: "Schizzo",
};

const INLINE_TYPES = ["image/jpeg", "image/png"];
const TZ = "Europe/Madrid";

export function buildWarrantyEmail(input: WarrantyEmailInput) {
  const { order, payment, reference } = input;
  const v = order?.values ?? {};
  const name = v.fullName || input.fallbackName;
  const email = v.email || input.fallbackEmail;
  const amount = (payment.amountCents / 100).toLocaleString("it-IT", { style: "currency", currency: "EUR" });
  const submittedAt = order ? new Date(order.savedAt) : payment.paidAt;

  // Foto: miniatura inline (cid) + originale in allegato. PDF e HEIC: solo allegato, con scheda.
  const attachments: EmailAttachment[] = [];
  const tiles = (order?.files ?? []).map((file, i) => {
    const content = input.contents.get(file.pathname)!;
    const label = FILE_LABELS[file.field] ?? file.field;
    attachments.push({ filename: file.filename, content, contentType: file.contentType });
    if (INLINE_TYPES.includes(file.contentType)) {
      const cid = `foto${i + 1}`;
      attachments.push({ filename: `miniatura-${file.filename}`, content, contentType: file.contentType, contentId: cid });
      return { label, html: `<div style="height:110px;overflow:hidden;border-radius:6px;background:#d9d9d9;"><img src="cid:${cid}" width="180" alt="${esc(label)}" style="display:block;width:100%;height:auto;min-height:110px;border:0;"></div>` };
    }
    const ext = (file.filename.split(".").pop() || "FILE").toUpperCase();
    return {
      label,
      html: `<div style="height:110px;border:1px solid #ddd;border-radius:6px;background:#fafafa;text-align:center;">
            <div style="padding-top:34px;font-size:13px;font-weight:700;color:#b54708;">${esc(ext)}</div>
            <div style="font-size:11px;color:#888;word-break:break-all;padding:0 6px;">${esc(file.filename)} · ${formatSize(file.size)}</div>
          </div>`,
    };
  });

  const subject = `[${reference}] Nuova attivazione garanzia · ${name || payment.id} · ${amount}${order ? "" : " · DATI MANCANTI"}`;

  const html = `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Nuova attivazione della garanzia · ${esc(reference)}</title>
</head>
<body style="margin:0;padding:24px 12px;background:#f2f2f2;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;">
  <tr><td style="padding:32px 32px 0;">
    <h1 style="margin:0 0 6px;font-size:24px;line-height:1.25;">Nuova attivazione della garanzia ufficiale telematica</h1>
    <p style="margin:0 0 18px;font-size:13px;color:#666;">Modulo web · ${esc(formatDate(submittedAt))} alle ore ${esc(formatTime(submittedAt))} · Rif. <strong style="color:#1a1a1a;">${esc(reference)}</strong></p>
    <div style="height:3px;background:#EB6816;"></div>
  </td></tr>
${order ? "" : `
  <tr><td style="padding:24px 32px 0;">
    <p style="margin:0;padding:14px 16px;border-radius:6px;background:#fdecea;border:1px solid #e3a59e;color:#8a1c12;font-size:15px;line-height:1.5;"><strong>⚠ Dati del modulo non trovati.</strong> Il pagamento è stato ricevuto, ma i dati e i file del cliente non sono stati trovati sul server. Contattare il cliente per farseli inviare.</p>
  </td></tr>`}
  <!-- DATI CLIENTE -->
  <tr><td style="padding:24px 32px 0;">
    ${sectionTitle("DATI CLIENTE")}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;">
      ${row("Nome e cognome", esc(name || "—"), { bold: true, first: true })}
      ${order ? row("NIF (DNI/NIE)", esc(v.nif || "—")) : ""}
      ${order ? row("Azienda", esc(v.companyName || "—")) : ""}
      ${order ? row("Telefono", v.phone ? `<a href="tel:${esc(v.phone.replace(/[^\d+]/g, ""))}" style="color:#1a1a1a;">${esc(v.phone)}</a>` : "—") : ""}
      ${row("Email", email ? `<a href="mailto:${esc(email)}" style="color:#1a1a1a;">${esc(email)}</a>` : "—")}
      ${order ? row("Indirizzo", formatAddress(v), { top: true }) : ""}
    </table>
  </td></tr>
${order ? `
  <!-- DATI STUFA -->
  <tr><td style="padding:28px 32px 0;">
    ${sectionTitle("DATI STUFA")}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;">
      ${row("Modello", esc(v.model || "—"), { bold: true, first: true })}
      ${row("Numero di serie", esc(v.serialNumber || "—"))}
      ${row("Luogo di acquisto", esc(v.purchasePlace || "—"))}
    </table>
    <p style="margin:16px 0 6px;font-size:13px;font-weight:700;color:#555;">Descrizione dell'installazione</p>
    <p style="margin:0;padding:12px 14px;background:#f7f7f7;border-left:3px solid #EB6816;font-size:15px;line-height:1.5;">${multiline(v.installationDescription || "—")}</p>
  </td></tr>

  <!-- FOTO E DOCUMENTI -->
  <tr><td style="padding:28px 32px 0;">
    <p style="margin:0 0 12px;font-size:13px;font-weight:700;letter-spacing:.06em;color:#b54708;">FOTO E DOCUMENTI <span style="font-weight:400;color:#888;letter-spacing:0;">· ${tiles.length} file allegati</span></p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${chunk(tiles, 3)
  .map(
    (line, r, all) => `      <tr>
${line
  .map((t, c) => {
    return `        <td width="33%" style="padding:${padding(c, r < all.length - 1)};vertical-align:top;">
          ${t.html}
          <p style="margin:6px 0 0;font-size:12px;color:#444;">${esc(t.label)}</p>
        </td>`;
  })
  .join("\n")}
${line.length < 3 ? `        <td width="${(3 - line.length) * 33}%" colspan="${3 - line.length}"></td>` : ""}
      </tr>`
  )
  .join("\n")}
    </table>
    <p style="margin:10px 0 0;font-size:12px;color:#888;">Le miniature sono le foto reali; gli originali sono allegati alla mail.</p>
  </td></tr>
` : ""}
  <!-- PAGAMENTO -->
  <tr><td style="padding:28px 32px 0;">
    ${sectionTitle("PAGAMENTO")}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;">
      ${row("Stato", `<span style="display:inline-block;padding:4px 10px;border-radius:12px;background:#e7f6ec;color:#1b7a3a;font-weight:700;font-size:13px;">✓ RICEVUTO</span>`, { first: true })}
      ${row("Importo", `${esc(amount)} (IVA inclusa)`, { bold: true })}
      ${row("Data", `${esc(formatDate(payment.paidAt))}, ${esc(formatTime(payment.paidAt))}`)}
      ${row("ID pagamento Stripe", esc(payment.id), { mono: true })}
    </table>
  </td></tr>

  <tr><td style="padding:28px 32px 32px;">
    <p style="margin:0;padding-top:16px;border-top:1px solid #e6e6e6;font-size:13px;color:#777;">Rispondendo a questa email scrivi direttamente al cliente.</p>
  </td></tr>
</table>
</body>
</html>`;

  return { subject, html, attachments, replyTo: email || undefined };
}

function sectionTitle(text: string) {
  return `<p style="margin:0 0 10px;font-size:13px;font-weight:700;letter-spacing:.06em;color:#b54708;">${text}</p>`;
}

function row(label: string, valueHtml: string, opts: { bold?: boolean; first?: boolean; top?: boolean; mono?: boolean } = {}) {
  const cell = "padding:11px 0;border-bottom:1px solid #e6e6e6;";
  const labelStyle = `${cell}color:#555;${opts.first ? "width:42%;" : ""}${opts.top ? "vertical-align:top;" : ""}`;
  const valueStyle = `${cell}${opts.bold ? "font-weight:700;" : ""}${opts.mono ? "font-family:Menlo,Consolas,monospace;font-size:13px;" : ""}`;
  return `<tr><td style="${labelStyle}">${label}</td><td style="${valueStyle}">${valueHtml}</td></tr>`;
}

function padding(col: number, notLastRow: boolean) {
  const bottom = notLastRow ? "12px" : "0";
  return ["0 6px " + bottom + " 0", "0 3px " + bottom, "0 0 " + bottom + " 6px"][col];
}

function formatAddress(v: Record<string, string>) {
  const line2 = [v.postalCode, v.city].filter(Boolean).join(" ") + (v.provinceRegion ? ` (${v.provinceRegion})` : "");
  const lines = [v.address, [line2.trim(), v.countryRegion].filter(Boolean).join(", ")].filter(Boolean);
  return lines.length ? lines.map(esc).join("<br>") : "—";
}

function formatDate(d: Date) {
  return d.toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric", timeZone: TZ });
}

function formatTime(d: Date) {
  return d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
}

function formatSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function chunk<T>(items: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function multiline(text: string) {
  return esc(text).replace(/\r?\n/g, "<br>");
}

function esc(v: string) {
  return String(v).replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" }[c]!));
}
