// MCP tools de links de pago (cobro con Ionix: Webpay o Fintoc):
//   create_payment_link -> POST /api/ionix/payment-links
//   get_payment_link    -> GET  /api/ionix/payment-links/:id
//   list_payment_links  -> GET  /api/ionix/payment-links
//
// El link no se asocia a ninguna venta ni documento: es solo el cobro. La
// empresa tiene que tener habilitado Ionix (si no, la API responde 409
// IONIX_NOT_ENABLED).

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BicomApiClient } from "../client/bicom-api.js";
import { formatCLP } from "../formatters/currency.js";
import { tableToMarkdown } from "../formatters/markdown.js";
import type { PaymentLink, PaymentLinkList, PaymentLinkStatus } from "../schemas/payment-links.js";
import {
  createPaymentLinkInput,
  getPaymentLinkInput,
  listPaymentLinksInput,
} from "../schemas/payment-links.js";
import { safeRender } from "./_helpers.js";

const PATH = "/api/ionix/payment-links";

// gateway_id del endpoint: 0 = el cliente elige, 1 = Webpay, 2 = Fintoc.
const GATEWAY_IDS = { any: 0, webpay: 1, fintoc: 2 } as const;

const STATUS_LABELS: Record<PaymentLinkStatus, string> = {
  PENDING: "⏳ Pendiente de pago",
  PAID: "✅ Pagado",
  CANCELED: "❌ Rechazado, cancelado o vencido",
  REFUNDED: "↩️ Reembolsado",
  ERROR: "⚠️ Error al crear la orden en Ionix",
};

const statusLabel = (s: string): string => STATUS_LABELS[s as PaymentLinkStatus] ?? s;

export function registerPaymentLinks(server: McpServer, api: BicomApiClient): void {
  server.tool(
    "create_payment_link",
    "Crea un link de pago (Webpay o Fintoc, via Ionix) para cobrarle a un cliente y devuelve la URL para enviarsela. COBRA DINERO REAL: antes de llamarlo, muestra al usuario el monto, el titulo y el cliente, y pide confirmacion explicita. No se asocia a ninguna venta ni documento. Para saber si se pago, usa get_payment_link.",
    createPaymentLinkInput,
    async (args) =>
      safeRender(async () => {
        const customer =
          args.customer_name || args.customer_email || args.customer_phone
            ? {
                name: args.customer_name,
                email: args.customer_email,
                phone: args.customer_phone,
              }
            : undefined;
        const link = await api.post<PaymentLink>(PATH, {
          amount: args.amount,
          title: args.title,
          description: args.description,
          gateway_id: GATEWAY_IDS[args.gateway ?? "any"],
          customer,
          external_reference: args.external_reference,
        });
        const lines = [
          "## 🔗 Link de pago creado",
          `- **Id:** ${link.id}`,
          `- **Monto:** ${formatCLP(link.amount)}`,
          `- **Titulo:** ${link.title ?? args.title}`,
        ];
        if (link.customer_name || link.customer_email) {
          lines.push(
            `- **Cliente:** ${[link.customer_name, link.customer_email].filter(Boolean).join(" · ")}`,
          );
        }
        if (link.external_reference) lines.push(`- **Referencia:** ${link.external_reference}`);
        lines.push(`- **Estado:** ${statusLabel(link.status)}`);
        lines.push("");
        lines.push(`**URL de pago:** ${link.url ?? "_(Ionix no entrego la URL)_"}`);
        lines.push("");
        lines.push(`_Para saber si se pago, consulta get_payment_link con id=${link.id}._`);
        return lines.join("\n");
      }),
  );

  server.tool(
    "get_payment_link",
    "Estado de un link de pago: pendiente, pagado, rechazado, reembolsado o con error. Si sigue pendiente, BICOM le pregunta a Ionix el estado actual. Cuando esta pagado informa el medio, el codigo de autorizacion y la fecha del pago.",
    getPaymentLinkInput,
    async ({ id }) =>
      safeRender(async () => renderLink(await api.get<PaymentLink>(`${PATH}/${id}`))),
  );

  server.tool(
    "list_payment_links",
    "Lista los links de pago de la empresa, del mas nuevo al mas antiguo. Se puede filtrar por estado o por la referencia usada al crearlos. Muestra el estado guardado: para el estado al minuto de un link pendiente, usa get_payment_link.",
    listPaymentLinksInput,
    async (args) =>
      safeRender(async () =>
        renderList(
          await api.get<PaymentLinkList>(PATH, {
            status: args.status,
            external_reference: args.external_reference,
            page: args.page,
            limit: args.limit,
          }),
        ),
      ),
  );
}

function renderLink(l: PaymentLink): string {
  const lines = [`## 🔗 Link de pago ${l.id}: ${l.title ?? ""}`.trimEnd()];
  lines.push(`- **Estado:** ${statusLabel(l.status)}`);
  lines.push(`- **Monto:** ${formatCLP(l.amount)}`);
  if (l.customer_name || l.customer_email || l.customer_phone) {
    lines.push(
      `- **Cliente:** ${[l.customer_name, l.customer_email, l.customer_phone].filter(Boolean).join(" · ")}`,
    );
  }
  if (l.external_reference) lines.push(`- **Referencia:** ${l.external_reference}`);
  if (l.created_at) lines.push(`- **Creado:** ${l.created_at}`);
  if (l.status === "PAID" || l.payed_at) {
    if (l.payed_at) lines.push(`- **Pagado:** ${l.payed_at}`);
    if (l.gateway_name) lines.push(`- **Medio:** ${l.gateway_name}`);
    if (l.authorization_code) lines.push(`- **Codigo de autorizacion:** ${l.authorization_code}`);
    if (l.card_last4) lines.push(`- **Tarjeta:** **** ${l.card_last4}`);
  }
  if (l.status === "PENDING" && l.url) lines.push(`- **URL de pago:** ${l.url}`);
  if (l.requires_review) {
    lines.push("");
    lines.push(
      "**⚠️ Requiere revision:** el pago no se debe dar por bueno sin revisarlo (por ejemplo, Ionix cobro un monto distinto al pedido).",
    );
  }
  return lines.join("\n");
}

function renderList(d: PaymentLinkList): string {
  const lines = [`## 🔗 Links de pago (${d.total})`];
  lines.push("");
  lines.push(
    tableToMarkdown(
      d.data,
      [
        { key: "id", label: "Id", align: "right" },
        { key: "created_at", label: "Creado" },
        { key: "title", label: "Titulo" },
        { key: "amount", label: "Monto", format: (v) => formatCLP(v as number), align: "right" },
        { key: "status", label: "Estado", format: (v) => statusLabel(String(v)) },
        { key: "external_reference", label: "Referencia" },
      ],
      "_No hay links de pago que coincidan con el filtro._",
    ),
  );
  const shown = (d.page - 1) * d.limit + d.data.length;
  if (shown < d.total) {
    lines.push("");
    lines.push(`_Mostrando ${shown} de ${d.total}. Pide la pagina ${d.page + 1} para ver mas._`);
  }
  return lines.join("\n");
}
