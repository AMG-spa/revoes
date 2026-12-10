import type { APIRoute } from "astro";
import { Resend } from "resend";
import { serviceCatalog } from "../../data/serviceCatalog";
import { json, parseOrderForm } from "../../lib/orderForm";

// On-demand: gira sul server, non al build.
// Solo per i servizi senza pagamento online: quelli a pagamento salvano i dati
// con /api/save-order e la mail parte dal webhook di Stripe.
export const prerender = false;

const EMAIL_TO = import.meta.env.ORDER_EMAIL_TO;
const EMAIL_FROM = import.meta.env.ORDER_EMAIL_FROM || "onboarding@resend.dev";

export const POST: APIRoute = async ({ request }) => {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "Solicitud no válida." }, 400);
  }

  const service = serviceCatalog.find((s) => s.slug === String(form.get("slug") || ""));
  if (!service || service.paymentType === "cart") {
    return json({ error: "Servicio no válido." }, 400);
  }

  // Código corto para que el cliente lo indique en el concepto de la
  // transferencia bancaria y podamos identificar el pago en el banco.
  const reference = `REVO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  const parsed = parseOrderForm(service, form);
  if ("error" in parsed) {
    return json({ error: parsed.error }, 422);
  }
  const { rows } = parsed;
  const attachments = await Promise.all(
    parsed.files.map(async ({ file }) => ({
      filename: file.name,
      content: Buffer.from(await file.arrayBuffer()).toString("base64"),
    }))
  );

  // Oggetto unico per richiesta -> Gmail non raggruppa più.
  const clientName = rows.find((r) => /nombre/i.test(r.label))?.value ?? "";
  const stamp = new Date().toLocaleString("es-ES", { timeZone: "Europe/Madrid" });
  const subject = `[${reference}] Nueva solicitud · ${service.title}${clientName ? ` · ${clientName}` : ""} · ${stamp}`;

  const apiKey = import.meta.env.RESEND_API_KEY;
  if (!apiKey) {
    return json({ error: "Servicio de email no configurado." }, 500);
  }

  try {
    const resend = new Resend(apiKey);
    const { error } = await resend.emails.send({
      from: EMAIL_FROM,
      to: EMAIL_TO,
      subject,
      html: buildHtml(service.title, stamp, reference, rows),
      attachments,
    });
    if (error) throw error;
  } catch (err) {
    console.error("Resend error:", err);
    return json({ error: "No se pudo enviar la solicitud. Inténtalo de nuevo." }, 500);
  }

  return json({ ok: true, reference }, 200);
};

function esc(v: string) {
  return String(v).replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]!));
}

function buildHtml(title: string, stamp: string, reference: string, rows: { label: string; value: string }[]) {
  const body = rows
    .map(
      (r) =>
        `<tr><td style="padding:8px 16px 8px 0;font-weight:700;vertical-align:top;white-space:nowrap">${esc(
          r.label
        )}</td><td style="padding:8px 0">${esc(r.value)}</td></tr>`
    )
    .join("");

  return `
    <div style="font-family:Arial,sans-serif;color:#111;max-width:640px">
      <h2 style="margin:0 0 4px">${esc(title)}</h2>
      <p style="margin:0 0 16px;color:#666">Solicitud recibida el ${esc(stamp)}</p>
      <div style="margin:0 0 20px;padding:12px 16px;border-radius:6px;background:#fff3e9;border:1px solid #EB6816">
        <span style="font-size:13px;color:#666">Referencia (para identificar el pago si llega por transferencia)</span><br />
        <strong style="font-size:20px;letter-spacing:0.5px">${esc(reference)}</strong>
      </div>
      <table style="border-collapse:collapse;font-size:15px;width:100%">${body}</table>
    </div>
  `;
}
