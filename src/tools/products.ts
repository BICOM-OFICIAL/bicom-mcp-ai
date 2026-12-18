// MCP tools de catalogo de productos:
//   get_product   -> GET /api/products/:id o /api/products/code/:code
//   list_products -> GET /api/products
//
// La ficha trae datos maestros, precios, impuestos y campos personalizados,
// sin stock: para stock estan search_products y get_product_stock.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BicomApiClient } from "../client/bicom-api.js";
import { ApiError } from "../client/errors.js";
import { formatCLP, formatInt } from "../formatters/currency.js";
import { tableToMarkdown } from "../formatters/markdown.js";
import type { ProductList, ProductSheet, ProductSheetResponse } from "../schemas/products.js";
import { ACTIVE_PARAM, getProductInput, listProductsInput } from "../schemas/products.js";
import { safeRender } from "./_helpers.js";

const PATH = "/api/products";
const CANDIDATES = 10;

export function registerProducts(server: McpServer, api: BicomApiClient): void {
  server.tool(
    "get_product",
    "Ficha de un producto: codigo, codigo de barras, unidad, grupo y subgrupo, precio neto, precio con IVA, precio de ultima compra, impuestos (IVA, ILA, etc.), si esta activo y los campos personalizados de la empresa. No trae stock (para eso, get_product_stock). Recibe product_id o code; si el codigo esta repetido, lista los productos para elegir.",
    getProductInput,
    async ({ product_id, code }) =>
      safeRender(async () => {
        if (product_id != null) {
          try {
            return renderSheet((await api.get<ProductSheetResponse>(`${PATH}/${product_id}`)).data);
          } catch (e) {
            if (e instanceof ApiError && e.code === "NOT_FOUND") {
              return `_No existe un producto con id ${product_id}. Busca el producto con list_products._`;
            }
            throw e;
          }
        }
        if (!code) return "_Indica product_id o code del producto._";
        try {
          const res = await api.get<ProductSheetResponse>(
            `${PATH}/code/${encodeURIComponent(code)}`,
          );
          return renderSheet(res.data);
        } catch (e) {
          if (e instanceof ApiError && e.code === "AMBIGUOUS_CODE") {
            return renderCandidates(
              code,
              await api.get<ProductList>(PATH, { search: code, limit: CANDIDATES }),
            );
          }
          if (e instanceof ApiError && e.code === "NOT_FOUND") {
            return `_No hay un producto activo con el codigo "${code}". Prueba con list_products (search) o search_products._`;
          }
          throw e;
        }
      }),
  );

  server.tool(
    "list_products",
    "Catalogo de productos con codigo, descripcion, grupo, precio con IVA e impuestos. Filtra por texto (codigo, codigo de barras o descripcion), grupo, subgrupo y por activos/inactivos. Incluye productos sin inventario (servicios). No trae stock: para buscar con stock y costo, search_products.",
    listProductsInput,
    async (args) =>
      safeRender(async () =>
        renderList(
          await api.get<ProductList>(PATH, {
            search: args.search,
            active: args.active ? ACTIVE_PARAM[args.active] : undefined,
            group_id: args.group_id,
            sub_group_id: args.sub_group_id,
            limit: args.limit ?? 20,
            offset: args.offset,
          }),
        ),
      ),
  );
}

const yesNo = (v: boolean): string => (v ? "Si" : "No");

export function taxesLabel(p: Pick<ProductSheet, "taxes">): string {
  if (p.taxes.length === 0) return "Exento";
  return p.taxes.map((t) => `${t.code} ${t.value}%`).join(", ");
}

function renderSheet(p: ProductSheet): string {
  const lines = [`## 🏷️ ${p.description} (${p.code})`];
  if (!p.is_active) lines.push("_⚠️ Producto inactivo._");
  lines.push(`- **Id interno:** ${p.id}`);
  if (p.barcode) lines.push(`- **Codigo de barras:** ${p.barcode}`);
  lines.push(`- **Unidad:** ${p.measurement_unit.description || "—"}`);
  const family = [p.group?.description, p.sub_group?.description].filter(Boolean).join(" / ");
  if (family) lines.push(`- **Grupo / subgrupo:** ${family}`);
  lines.push(`- **Precio neto:** ${formatCLP(p.price_net)}`);
  lines.push(`- **Precio con impuestos:** ${formatCLP(p.price_brute)}`);
  lines.push(`- **Ultima compra (neto):** ${formatCLP(p.price_lastpur)}`);
  lines.push(`- **Impuestos:** ${taxesLabel(p)}`);
  lines.push(
    `- **Inventariable:** ${yesNo(p.is_inventory)} · **Kit:** ${yesNo(p.is_kit)} · **Visible en POS:** ${yesNo(p.is_visible_pos)} · **E-commerce:** ${yesNo(p.is_ecommerce)}`,
  );
  if (p.stock_min || p.stock_max) {
    lines.push(
      `- **Stock critico / maximo configurado:** ${formatInt(p.stock_min)} / ${formatInt(p.stock_max)}`,
    );
  }
  for (const f of p.custom_fields) {
    if (f.value) lines.push(`- **${f.name}:** ${f.value}`);
  }
  return lines.join("\n");
}

function renderList(d: ProductList): string {
  const lines = [`## 🏷️ Productos (${formatInt(d.total)})`, ""];
  lines.push(
    tableToMarkdown(
      d.data.map((p) => ({
        ...p,
        family: [p.group?.description, p.sub_group?.description].filter(Boolean).join(" / "),
        tax: taxesLabel(p),
        state: p.is_active ? "" : "Inactivo",
      })),
      [
        { key: "id", label: "Id", align: "right" },
        { key: "code", label: "Codigo" },
        { key: "description", label: "Descripcion" },
        { key: "family", label: "Grupo" },
        {
          key: "price_brute",
          label: "Precio c/imp.",
          format: (v) => formatCLP(v as number),
          align: "right",
        },
        { key: "tax", label: "Impuestos" },
        { key: "state", label: "Estado" },
      ],
      "_No hay productos que coincidan con el filtro._",
    ),
  );
  const shown = d.offset + d.data.length;
  if (shown < d.total) {
    lines.push("");
    lines.push(`_Mostrando ${shown} de ${d.total}. Pide offset=${shown} para ver mas._`);
  }
  return lines.join("\n");
}

function renderCandidates(code: string, d: ProductList): string {
  // La busqueda es "contiene": deja solo los de codigo exacto, si los hay.
  const wanted = code.trim().toLowerCase();
  const exact = d.data.filter((p) => p.code.trim().toLowerCase() === wanted);
  const rows = exact.length > 0 ? exact : d.data;
  const lines = [`## 🔎 Hay varios productos activos con el codigo "${code}"`];
  lines.push("Indica el id interno para ver la ficha:");
  lines.push("");
  lines.push(
    tableToMarkdown(rows, [
      { key: "id", label: "Id", align: "right" },
      { key: "code", label: "Codigo" },
      { key: "description", label: "Descripcion" },
      {
        key: "price_brute",
        label: "Precio c/imp.",
        format: (v) => formatCLP(v as number),
        align: "right",
      },
    ]),
  );
  return lines.join("\n");
}
