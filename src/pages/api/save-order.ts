import type { APIRoute } from "astro";
import Stripe from "stripe";
import { serviceCatalog } from "../../data/serviceCatalog";
import { json, parseOrderForm } from "../../lib/orderForm";
import { saveOrder } from "../../lib/orderStorage";

// Schermata 1 dei servizi a pagamento: salva dati e file PRIMA dell'addebito,
// legati al pagamento Stripe. La mail a REVO la manda poi /api/stripe-webhook.
export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const secret = import.meta.env.STRIPE_SECRET_KEY;
  if (!secret) return json({ error: "Pago no configurado." }, 500);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "Solicitud no válida." }, 400);
  }

  const service = serviceCatalog.find((s) => s.slug === String(form.get("slug") || ""));
  if (!service || service.paymentType !== "cart") {
    return json({ error: "Servicio no válido." }, 400);
  }

  const paymentIntentId = String(form.get("paymentIntentId") || "");
  if (!/^pi_[A-Za-z0-9]+$/.test(paymentIntentId)) {
    return json({ error: "El pago no está listo. Recarga la página." }, 400);
  }

  const parsed = parseOrderForm(service, form);
  if ("error" in parsed) return json({ error: parsed.error }, 422);

  const stripe = new Stripe(secret);
  let intent: Stripe.PaymentIntent;
  try {
    intent = await stripe.paymentIntents.retrieve(paymentIntentId);
  } catch (err) {
    console.error("Stripe retrieve error:", err);
    return json({ error: "Este pago ya no es válido. Recarga la página." }, 409);
  }
  // Solo pagamenti di questo servizio e non ancora conclusi.
  if (intent.metadata.slug !== service.slug || ["succeeded", "processing", "canceled"].includes(intent.status)) {
    return json({ error: "Este pago ya no es válido. Recarga la página." }, 409);
  }

  // Lo stesso riferimento anche se il cliente corregge i dati e salva di nuovo.
  const reference = intent.metadata.reference || `REVO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const name = parsed.values.fullName ?? "";
  const email = parsed.values.email ?? "";

  try {
    await saveOrder(
      paymentIntentId,
      { slug: service.slug, reference, savedAt: new Date().toISOString(), values: parsed.values },
      parsed.files.map(({ field, file }) => ({ field: field.name, file }))
    );
  } catch (err) {
    console.error("Blob save error:", err);
    return json({ error: "No se pudieron guardar tus datos. Inténtalo de nuevo." }, 500);
  }

  try {
    // Ricevuta Stripe al cliente; nome e riferimento visibili nella Dashboard Stripe
    // e usati dal webhook se i dati salvati non si trovassero.
    await stripe.paymentIntents.update(paymentIntentId, {
      receipt_email: email || undefined,
      description: name ? `${service.title} · ${name}` : service.title,
      metadata: { slug: service.slug, reference, customer_name: name, customer_email: email },
    });
  } catch (err) {
    console.error("Stripe update error:", err);
    return json({ error: "No se pudo preparar el pago. Inténtalo de nuevo." }, 502);
  }

  return json({ ok: true, reference }, 200);
};
