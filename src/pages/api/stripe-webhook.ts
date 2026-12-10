import type { APIRoute } from "astro";
import { Resend } from "resend";
import Stripe from "stripe";
import { deleteOrder, loadOrder } from "../../lib/orderStorage";
import { buildWarrantyEmail } from "../../lib/warrantyEmail";

export const prerender = false;

const WARRANTY_SLUG = "activacion-garantia-telematica";

// Stripe chiama questo indirizzo quando un pagamento riesce, anche se il
// cliente ha già chiuso la pagina: la mail a REVO non dipende dal browser.
// Risposta 500 = Stripe riprova più tardi (per 3 giorni); 200 = fatto.
export const POST: APIRoute = async ({ request }) => {
  const secret = import.meta.env.STRIPE_SECRET_KEY;
  const webhookSecret = import.meta.env.STRIPE_WEBHOOK_SECRET;
  const resendKey = import.meta.env.RESEND_API_KEY;
  if (!secret || !webhookSecret || !resendKey) {
    return new Response("Webhook no configurado", { status: 500 });
  }

  const stripe = new Stripe(secret);
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      await request.text(),
      request.headers.get("stripe-signature") ?? "",
      webhookSecret
    );
  } catch {
    return new Response("Firma no válida", { status: 400 });
  }

  if (event.type !== "payment_intent.succeeded") {
    return new Response("Ignorado", { status: 200 });
  }

  // Rilegge il pagamento da Stripe: l'evento può essere vecchio (reinvio).
  const intent = await stripe.paymentIntents.retrieve(event.data.object.id);
  if (intent.metadata.slug !== WARRANTY_SLUG) {
    return new Response("Ignorado", { status: 200 });
  }
  // Già inviata in un tentativo precedente: niente seconda mail.
  if (intent.metadata.order_email === "sent") {
    return new Response("Ya enviado", { status: 200 });
  }

  // Errore di lettura (non "dati assenti") -> 500, così Stripe riprova.
  let stored: Awaited<ReturnType<typeof loadOrder>>;
  try {
    stored = await loadOrder(intent.id);
  } catch (err) {
    console.error("Blob load error:", err);
    return new Response("Error al leer los datos", { status: 500 });
  }
  if (!stored) console.error(`Datos del pedido no encontrados para ${intent.id}`);

  const mail = buildWarrantyEmail({
    order: stored?.order ?? null,
    contents: stored?.contents ?? new Map(),
    reference: stored?.order.reference || intent.metadata.reference || "SENZA RIFERIMENTO",
    fallbackName: intent.metadata.customer_name ?? "",
    fallbackEmail: intent.metadata.customer_email || intent.receipt_email || "",
    payment: { id: intent.id, amountCents: intent.amount_received, paidAt: new Date(event.created * 1000) },
  });

  const { error } = await new Resend(resendKey).emails.send(
    {
      from: import.meta.env.ORDER_EMAIL_FROM || "onboarding@resend.dev",
      to: import.meta.env.ORDER_EMAIL_TO,
      replyTo: mail.replyTo,
      subject: mail.subject,
      html: mail.html,
      attachments: mail.attachments,
    },
    // Due avvisi Stripe quasi contemporanei: Resend ne spedisce uno solo (per 24 ore).
    { idempotencyKey: `garanzia/${intent.id}` }
  );
  if (error) {
    console.error("Resend error (webhook):", error);
    return new Response("Error al enviar el correo", { status: 500 });
  }

  // Segna su Stripe che la mail è partita (blocca i reinvii anche dopo 24 ore).
  try {
    await stripe.paymentIntents.update(intent.id, { metadata: { order_email: "sent" } });
  } catch (err) {
    console.error("Stripe metadata error:", err);
  }
  // I dati non servono più. Se la cancellazione fallisce, Vercel li elimina comunque dopo 3 giorni.
  try {
    await deleteOrder(intent.id);
  } catch (err) {
    console.error("Blob delete error:", err);
  }

  return new Response("OK", { status: 200 });
};
