// MCP tools de estado de cotizaciones:
//   get_quote_status -> GET /api/quotes/:id
//   list_quotes      -> GET /api/quotes
//   confirm_quote_payment -> POST /api/quotes/:id/ionix-payment
//
// Dicen si una cotizacion sigue abierta, se rechazo, vencio o se convirtio en
// venta (y en cual). El estado lo fija el ERP: Facturada cuando se convirtio en
// factura o boleta; si no, Pendiente / Aceptada / Rechazada segun el usuario.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BicomApiClient } from "../client/bicom-api.js";
import { formatCLP } from "../formatters/currency.js";
import { tableToMarkdown } from "../formatters/markdown.js";
import type {
  QuoteStatusList,
  QuoteStatusResponse,
  QuoteStatusView,
} from "../schemas/quote-status.js";
import {
  confirmQuotePaymentInput,
  getQuoteStatusInput,
  listQuotesInput,
} from "../schemas/quote-status.js";
import { safeRender } from "./_helpers.js";

const PATH = "/api/quotes";

export function statusLabel(q: Pick<QuoteStatusView, "status" | "expired">): string {
  if (q.expired) return `⌛ ${q.status}, vencida`;
  switch (q.status) {
    case "Facturada":
      return "✅ Facturada";
    case "Aceptada":
      return "👍 Aceptada";
    case "Rechazada":
      return "❌ Rechazada";
    default:
      return "⏳ Pendiente";
  }
}

export function registerQuoteStatus(server: McpServer, api: BicomApiClient): void {
  server.tool(
    "get_quote_status",
    "Estado de una cotizacion por su id interno: pendiente, aceptada, rechazada, vencida o facturada. Si se facturo, indica la factura o boleta en que se convirtio (folio, fecha y total).",
    getQuoteStatusInput,
    async ({ quote_id }) =>
      safeRender(async () =>
        renderQuote((await api.get<QuoteStatusResponse>(`${PATH}/${quote_id}`)).data),
      ),
  );

  server.tool(
    "confirm_quote_payment",
    "Marca como Aceptada una cotizacion que se pago con un link de pago y le deja una nota con el pago. MODIFICA LA COTIZACION: antes de llamarlo, muestra al usuario la cotizacion y el link, y pide confirmacion explicita. BICOM revisa que el link este pagado y que el monto sea el total de la cotizacion. No la factura, y no cambia las que ya estan facturadas o rechazadas.",
    confirmQuotePaymentInput,
    async ({ quote_id, payment_link_id }) =>
      safeRender(async () => {
        const res = await api.post<QuoteStatusResponse>(`${PATH}/${quote_id}/ionix-payment`, {
          payment_link_id,
        });
        return `${renderQuote(res.data)}\n\n_Pago del link ${payment_link_id} registrado en la cotizacion. Falta facturarla en BICOM._`;
      }),
  );

  server.tool(
    "list_quotes",
    "Lista cotizaciones de la mas nueva a la mas antigua, con su estado. Filtra por RUT del cliente, por estado ('abierta' = las que siguen vigentes sin facturar ni rechazar) y por rango de fechas. Sirve para ver que le quedo pendiente a un cliente.",
    listQuotesInput,
    async (args) =>
      safeRender(async () =>
        renderList(
          await api.get<QuoteStatusList>(PATH, {
            customer_rut: args.customer_rut,
            status: args.status,
            date_from: args.date_from,
            date_to: args.date_to,
            limit: args.limit,
            offset: args.offset,
          }),
        ),
      ),
  );
}

function renderQuote(q: QuoteStatusView): string {
  const title = q.folio != null ? `folio ${q.folio}` : `id ${q.id}`;
  const lines = [`## 📋 Cotizacion ${title}`];
  lines.push(`- **Estado:** ${statusLabel(q)}`);
  if (q.customer_name || q.customer_rut) {
    lines.push(`- **Cliente:** ${[q.customer_name, q.customer_rut].filter(Boolean).join(" · ")}`);
  }
  lines.push(`- **Total:** ${formatCLP(q.total)}`);
  if (q.quote_date) lines.push(`- **Fecha:** ${q.quote_date}`);
  if (q.date_expiration) lines.push(`- **Vence:** ${q.date_expiration}`);
  if (q.sale) {
    const doc = [q.sale.concept_code, q.sale.folio != null ? `folio ${q.sale.folio}` : ""]
      .filter(Boolean)
      .join(" ");
    const date = q.sale.invoice_date ? ` del ${q.sale.invoice_date}` : "";
    const name = doc || `movimiento ${q.sale.movement_id}`;
    lines.push(`- **Venta:** ${name}${date} por ${formatCLP(q.sale.total)}`);
  }
  lines.push(`- **Id interno:** ${q.id}`);
  return lines.join("\n");
}

function renderList(d: QuoteStatusList): string {
  const lines = [`## 📋 Cotizaciones (${d.total})`, ""];
  lines.push(
    tableToMarkdown(
      d.data.map((q) => ({ ...q, label: statusLabel(q), sale_folio: q.sale?.folio ?? "" })),
      [
        { key: "id", label: "Id", align: "right" },
        { key: "folio", label: "Folio", align: "right" },
        { key: "quote_date", label: "Fecha" },
        { key: "customer_name", label: "Cliente" },
        { key: "total", label: "Total", format: (v) => formatCLP(v as number), align: "right" },
        { key: "label", label: "Estado" },
        { key: "date_expiration", label: "Vence" },
        { key: "sale_folio", label: "Venta (folio)", align: "right" },
      ],
      "_No hay cotizaciones que coincidan con el filtro._",
    ),
  );
  const shown = d.offset + d.data.length;
  if (shown < d.total) {
    lines.push("");
    lines.push(`_Mostrando ${shown} de ${d.total}. Pide offset=${shown} para ver mas._`);
  }
  return lines.join("\n");
}
