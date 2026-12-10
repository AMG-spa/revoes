import type { ServiceCatalogItem, ServiceField } from "../data/serviceCatalog";

// Controlli sui dati del form, uguali per tutti i servizi (lato server).
// Il client fa gli stessi controlli prima, ma qui non ci si fida del browser.

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB per file immagine (comunque compressa dal client)
const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024; // 8 MB per documenti non-immagine (es. PDF, mai compressi)
const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf"];

export type ParsedOrder = {
  // Righe "etichetta: valore" come le vede il sito (spagnolo).
  rows: { label: string; value: string }[];
  // Valori scritti dal cliente, per nome del campo.
  values: Record<string, string>;
  files: { field: ServiceField; file: File }[];
};

export function parseOrderForm(service: ServiceCatalogItem, form: FormData): ParsedOrder | { error: string } {
  const rows: ParsedOrder["rows"] = [];
  const values: ParsedOrder["values"] = {};
  const files: ParsedOrder["files"] = [];

  // Validazione per campo: ritorna un messaggio preciso su cosa manca / è errato.
  for (const field of service.fields) {
    const raw = form.get(field.name);

    if (field.type === "file") {
      const file = raw instanceof File && raw.size > 0 ? raw : null;
      if (!file) {
        if (field.required) return { error: `Falta el archivo: ${field.label}` };
        continue;
      }
      const isImage = file.type.startsWith("image/");
      const sizeLimit = isImage ? MAX_BYTES : MAX_DOCUMENT_BYTES;
      if (file.size > sizeLimit) {
        const limitMb = sizeLimit / 1024 / 1024;
        return { error: `El archivo "${field.label}" supera los ${limitMb} MB.` };
      }
      if (!ALLOWED.includes(file.type)) {
        return { error: `Formato no admitido en: ${field.label} (usa imagen o PDF).` };
      }
      files.push({ field, file });
      rows.push({ label: field.label, value: `📎 ${file.name}` });
    } else if (field.type === "choice" || field.type === "modelSelect") {
      const value = typeof raw === "string" ? raw.trim() : "";
      const option = field.options?.find((o) => o.value === value);
      if (!option && field.required) {
        return { error: `Falta el campo: ${field.label}` };
      }
      if (option) values[field.name] = option.internalLabel ?? option.label;
      rows.push({
        label: field.label,
        value: option
          ? `${option.internalLabel ?? option.label} (${option.price.toLocaleString("es-ES", { style: "currency", currency: "EUR" })} + IVA + DEPLACIAMENTO)`
          : "—",
      });
    } else {
      const value = typeof raw === "string" ? raw.trim() : "";
      if (!value && field.required) {
        return { error: `Falta el campo: ${field.label}` };
      }
      if (field.type === "email" && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        return { error: `Email no válido: ${field.label}` };
      }
      values[field.name] = value;
      rows.push({ label: field.label, value: value || "—" });
    }
  }

  return { rows, values, files };
}

export function json(data: unknown, status: number) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
