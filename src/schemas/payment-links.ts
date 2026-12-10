// Zod input schemas + TypeScript response types para los tools de links de pago.
//
// Endpoints (bicom-api, cobro con Ionix: Webpay o Fintoc):
//   POST /api/ionix/payment-links       -> crea el link; responde la url de pago
//   GET  /api/ionix/payment-links       -> lista (status, external_reference, page, limit)
//   GET  /api/ionix/payment-links/:id   -> estado; si sigue PENDING la API consulta a Ionix

import { z } from "zod";

// =============================================================================
// Responses
// =============================================================================

export type PaymentLinkStatus = "PENDING" | "PAID" | "CANCELED" | "REFUNDED" | "ERROR";

export interface PaymentLink {
  id: number;
  type: string;
  ionix_order_id: string | null;
  url: string | null;
  amount: number;
  title: string | null;
  description: string | null;
  status: PaymentLinkStatus;
  gateway_name: string | null;
  authorization_code: string | null;
  card_last4: string | null;
  // Hora de Chile, "YYYY-MM-DD HH:MM:SS".
  payed_at: string | null;
  requires_review: boolean;
  created_at: string | null;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  external_reference: string | null;
}

export interface PaymentLinkList {
  data: PaymentLink[];
  page: number;
  limit: number;
  total: number;
}

// =============================================================================
// Inputs
// =============================================================================

export const PAYMENT_LINK_STATUSES = ["PENDING", "PAID", "CANCELED", "REFUNDED", "ERROR"] as const;

export const createPaymentLinkInput = {
  amount: z
    .number()
    .int()
    .min(1000)
    .max(30_000_000)
    .describe("Monto a cobrar en pesos chilenos, sin decimales. Entre 1000 y 30000000."),
  title: z
    .string()
    .min(1)
    .max(100)
    .describe("Titulo que ve el cliente en la pagina de pago (ej 'Pedido 123')."),
  description: z
    .string()
    .max(255)
    .optional()
    .describe("Detalle del cobro (opcional; si se omite se usa el titulo)."),
  gateway: z
    .enum(["any", "webpay", "fintoc"])
    .optional()
    .describe(
      "Medio de pago: 'any' (el cliente elige, por defecto), 'webpay' (tarjetas) o 'fintoc' (transferencia).",
    ),
  customer_name: z.string().max(150).optional().describe("Nombre del cliente (opcional)."),
  customer_email: z
    .string()
    .email()
    .max(150)
    .optional()
    .describe(
      "Email del cliente (opcional). Si se omite se usa el email de contacto de la empresa.",
    ),
  customer_phone: z.string().max(30).optional().describe("Telefono del cliente (opcional)."),
  external_reference: z
    .string()
    .max(150)
    .optional()
    .describe(
      "Referencia propia (pedido, conversacion) para encontrar el link despues con list_payment_links.",
    ),
};

export const getPaymentLinkInput = {
  id: z
    .number()
    .int()
    .positive()
    .describe("Id del link de pago (el que informa create_payment_link o list_payment_links)."),
};

export const listPaymentLinksInput = {
  status: z
    .enum(PAYMENT_LINK_STATUSES)
    .optional()
    .describe(
      "Filtra por estado: PENDING (esperando pago), PAID, CANCELED, REFUNDED o ERROR. Opcional.",
    ),
  external_reference: z
    .string()
    .optional()
    .describe("Filtra por la referencia exacta que se uso al crear el link. Opcional."),
  page: z.number().int().min(1).optional().describe("Pagina, desde 1 (por defecto 1)."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Resultados por pagina, maximo 100 (por defecto 20)."),
};
