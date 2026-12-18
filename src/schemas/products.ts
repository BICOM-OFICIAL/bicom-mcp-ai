// Zod input schemas + tipos de respuesta de los tools de catalogo de productos.
//
// Endpoints:
//   GET /api/products              -> listado paginado (sin stock)
//   GET /api/products/:id          -> ficha de un producto
//   GET /api/products/code/:code   -> ficha por codigo (409 AMBIGUOUS_CODE si hay varios activos)

import { z } from "zod";

export interface ProductRef {
  id: number;
  description: string;
}

export interface ProductTaxInfo {
  id: number;
  code: string;
  description: string;
  value: number;
  type: string;
}

export interface ProductCustomField {
  name: string;
  value: string | null;
}

export interface ProductSheet {
  id: number;
  code: string;
  barcode: string | null;
  description: string;
  measurement_unit: ProductRef;
  group: ProductRef | null;
  sub_group: ProductRef | null;
  price_net: number;
  price_brute: number;
  price_lastpur: number;
  stock_min: number;
  stock_max: number;
  stock_rep: number;
  weight: number | null;
  is_active: boolean;
  is_inventory: boolean;
  is_visible_pos: boolean;
  is_kit: boolean;
  is_ecommerce: boolean;
  img_one: string | null;
  has_iva: boolean;
  taxes: ProductTaxInfo[];
  custom_fields: ProductCustomField[];
  created_at: string | null;
  updated_at: string | null;
}

export interface ProductSheetResponse {
  data: ProductSheet;
}

export interface ProductList {
  data: ProductSheet[];
  total: number;
  limit: number;
  offset: number;
}

export const getProductInput = {
  product_id: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Id interno del producto. Usalo si lo conoces; si no, pasa code."),
  code: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .optional()
    .describe("Codigo exacto del producto (SKU). Busca entre los productos activos."),
};

export const listProductsInput = {
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .describe("Texto que debe aparecer en el codigo, codigo de barras o descripcion."),
  active: z
    .enum(["activos", "inactivos", "todos"])
    .optional()
    .describe("Que productos traer: 'activos' (por defecto), 'inactivos' o 'todos'."),
  group_id: z.number().int().positive().optional().describe("Id del grupo (familia)."),
  sub_group_id: z.number().int().positive().optional().describe("Id del subgrupo."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Cuantos traer (1-100, 20 por defecto)."),
  offset: z.number().int().min(0).optional().describe("Desde cual (paginacion)."),
};

export const ACTIVE_PARAM: Record<"activos" | "inactivos" | "todos", string> = {
  activos: "1",
  inactivos: "0",
  todos: "all",
};
