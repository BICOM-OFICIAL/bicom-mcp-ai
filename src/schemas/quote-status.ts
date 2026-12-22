// Zod input schemas + tipos de respuesta de los tools de estado de cotizaciones.
//
// Endpoints:
//   GET /api/quotes/:id -> estado de una cotizacion y la venta en que se convirtio
//   GET /api/quotes     -> listado con filtros (cliente, estado, fechas)
//   POST /api/quotes/:id/ionix-payment -> la deja Aceptada con el pago de un link
//
// El estado sigue la regla del ERP: si la cotizacion ya se facturo
// (consolidate = 1) es "Facturada"; si no, el estado que el usuario fijo a mano.

import { z } from "zod";

export type QuoteStatus = "Pendiente" | "Aceptada" | "Rechazada" | "Facturada";

export interface QuoteSale {
  movement_id: number;
  folio: number | null;
  concept_code: string;
  invoice_date: string | null;
  total: number;
}

export interface QuoteStatusView {
  id: number;
  folio: number | null;
  quote_date: string | null;
  date_expiration: string | null;
  total: number;
  status: QuoteStatus;
  state: string;
  open: boolean;
  expired: boolean;
  customer_supplier_id: number;
  customer_rut: string;
  customer_name: string;
  seller_id: number | null;
  sale: QuoteSale | null;
}

export interface QuoteStatusResponse {
  data: QuoteStatusView;
}

export interface QuoteStatusList {
  data: QuoteStatusView[];
  total: number;
  limit: number;
  offset: number;
}

export const QUOTE_STATUS_FILTERS = [
  "abierta",
  "pendiente",
  "aceptada",
  "rechazada",
  "facturada",
] as const;

export const getQuoteStatusInput = {
  quote_id: z.number().int().positive().describe("Id interno de la cotizacion (no el folio)."),
};

export const confirmQuotePaymentInput = {
  quote_id: z.number().int().positive().describe("Id interno de la cotizacion (no el folio)."),
  payment_link_id: z
    .number()
    .int()
    .positive()
    .describe("Id del link de pago ya pagado (ver get_payment_link o list_payment_links)."),
};

export const listQuotesInput = {
  customer_rut: z
    .string()
    .max(20)
    .optional()
    .describe("RUT del cliente, con o sin puntos (ej 76.123.456-7)."),
  status: z
    .enum(QUOTE_STATUS_FILTERS)
    .optional()
    .describe(
      "Filtra por estado. 'abierta' = ni facturada, ni rechazada, ni vencida: las que hay que retomar con el cliente.",
    ),
  date_from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Fecha de cotizacion desde, YYYY-MM-DD."),
  date_to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Fecha de cotizacion hasta, YYYY-MM-DD."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Cuantas traer (1-100, 20 por defecto)."),
  offset: z.number().int().min(0).optional().describe("Desde cual (paginacion)."),
};
