import { del, get, list, put } from "@vercel/blob";

// Archivio temporaneo degli ordini a pagamento (Vercel Blob, privato).
// Una cartella per pagamento Stripe: ordini/<paymentIntentId>/
//   - order.json con i dati scritti dal cliente
//   - un file per ogni foto/documento caricato
// Vercel cancella da solo ogni file dopo TTL_DAYS giorni (anche gli ordini mai pagati);
// il webhook cancella la cartella appena la mail a REVO è partita.

const TTL_DAYS = 3; // Stripe riprova il webhook per 3 giorni: i dati devono esserci fino ad allora.

export type StoredFile = {
  field: string;
  filename: string;
  contentType: string;
  size: number;
  pathname: string;
};

export type StoredOrder = {
  slug: string;
  reference: string;
  savedAt: string; // ISO
  values: Record<string, string>;
  files: StoredFile[];
};

const folder = (paymentIntentId: string) => `ordini/${paymentIntentId}/`;

// Credenziali dell'archivio.
// - In locale: la chiave BLOB_READ_WRITE_TOKEN del file .env.
// - Su Vercel: l'archivio collegato al progetto crea solo l'ID dell'archivio
//   (BLOB_READ_WRITE_TOKEN_STORE_ID, per il prefisso scelto al collegamento) e
//   nessuna chiave fissa: con lo storeId la libreria si autentica da sola via
//   OIDC, con il token che Vercel fornisce a ogni richiesta.
// Letti a runtime (process.env) oltre che al build (import.meta.env).
function auth(): { token: string } | { storeId: string } {
  const env = (name: string) => import.meta.env?.[name] || process.env[name] || "";
  const token = env("BLOB_READ_WRITE_TOKEN");
  if (token) return { token };
  const storeId = env("BLOB_READ_WRITE_TOKEN_STORE_ID") || env("BLOB_STORE_ID");
  if (storeId) return { storeId };
  throw new Error("Archivio Blob non configurato: manca BLOB_READ_WRITE_TOKEN o lo store id");
}

export async function saveOrder(
  paymentIntentId: string,
  order: Omit<StoredOrder, "files">,
  files: { field: string; file: File }[]
) {
  // Un nuovo salvataggio (il cliente ha corretto i dati) sostituisce il precedente.
  await deleteOrder(paymentIntentId);

  const common = { access: "private" as const, ...auth(), ttlDays: TTL_DAYS, addRandomSuffix: false, allowOverwrite: true };
  const stored = await Promise.all(
    files.map(async ({ field, file }) => {
      const pathname = `${folder(paymentIntentId)}${field}`;
      await put(pathname, file, { ...common, contentType: file.type });
      return { field, filename: file.name, contentType: file.type, size: file.size, pathname };
    })
  );

  // order.json per ultimo: se c'è, ci sono anche tutti i file.
  const data: StoredOrder = { ...order, files: stored };
  await put(`${folder(paymentIntentId)}order.json`, JSON.stringify(data), {
    ...common,
    contentType: "application/json",
  });
}

// null = nessun dato salvato per questo pagamento. Un errore di rete invece
// viene rilanciato, così il webhook risponde 500 e Stripe riprova.
export async function loadOrder(
  paymentIntentId: string
): Promise<{ order: StoredOrder; contents: Map<string, Buffer> } | null> {
  const json = await read(`${folder(paymentIntentId)}order.json`);
  if (!json) return null;
  const order = JSON.parse(json.toString("utf8")) as StoredOrder;

  const contents = new Map<string, Buffer>();
  for (const file of order.files) {
    const buf = await read(file.pathname);
    if (!buf) throw new Error(`File mancante: ${file.pathname}`);
    contents.set(file.pathname, buf);
  }
  return { order, contents };
}

export async function deleteOrder(paymentIntentId: string) {
  const { blobs } = await list({ prefix: folder(paymentIntentId), ...auth() });
  if (blobs.length) await del(blobs.map((b) => b.url), { ...auth() });
}

async function read(pathname: string): Promise<Buffer | null> {
  const res = await get(pathname, { access: "private", ...auth(), useCache: false });
  if (!res || res.statusCode !== 200) return null;
  return Buffer.from(await new Response(res.stream).arrayBuffer());
}
