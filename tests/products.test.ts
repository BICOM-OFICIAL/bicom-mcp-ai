import { type Server, createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { BicomApiClient } from "../src/client/bicom-api.js";
import type { ProductSheet } from "../src/schemas/products.js";
import { registerProducts } from "../src/tools/products.js";

const COCA: ProductSheet = {
  id: 15,
  code: "COCA-15",
  barcode: "7801610001234",
  description: "Coca-Cola 1.5 L",
  measurement_unit: { id: 1, description: "Unidad" },
  group: { id: 3, description: "Bebidas" },
  sub_group: { id: 9, description: "Gaseosas" },
  price_net: 1252,
  price_brute: 1490,
  price_lastpur: 900,
  stock_min: 10,
  stock_max: 100,
  stock_rep: 20,
  weight: null,
  is_active: true,
  is_inventory: true,
  is_visible_pos: true,
  is_kit: false,
  is_ecommerce: false,
  img_one: null,
  has_iva: true,
  taxes: [
    { id: 1, code: "IVA", description: "IVA", value: 19, type: "1" },
    { id: 4, code: "ILA", description: "Bebidas azucaradas", value: 18, type: "1" },
  ],
  custom_fields: [{ name: "Marca", value: "Coca-Cola" }],
  created_at: null,
  updated_at: null,
};

const DUP_A: ProductSheet = { ...COCA, id: 20, code: "DUP", description: "Duplicado A" };
const DUP_B: ProductSheet = { ...COCA, id: 21, code: "DUP", description: "Duplicado B" };
const DUP_OTHER: ProductSheet = { ...COCA, id: 22, code: "DUP-2", description: "Otro" };

let http: Server;
let client: Client;
let seen: URL[];

beforeAll(async () => {
  http = createHttpServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    seen.push(url);
    res.setHeader("Content-Type", "application/json");
    const reply = (status: number, payload: unknown) => {
      res.statusCode = status;
      res.end(JSON.stringify(payload));
    };
    if (url.pathname === "/api/products/15") return reply(200, { data: COCA });
    if (url.pathname === "/api/products/code/COCA%2015") return reply(200, { data: COCA });
    if (url.pathname === "/api/products/code/DUP") {
      return reply(409, {
        error: { code: "AMBIGUOUS_CODE", message: "varios", candidates: [] },
      });
    }
    if (url.pathname === "/api/products") {
      if (url.searchParams.get("search") === "DUP") {
        return reply(200, { data: [DUP_A, DUP_B, DUP_OTHER], total: 3, limit: 10, offset: 0 });
      }
      return reply(200, { data: [COCA], total: 40, limit: 1, offset: 0 });
    }
    reply(404, { error: { code: "NOT_FOUND", message: "Producto no encontrado" } });
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const api = new BicomApiClient(
    `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    "test-token",
  );
  const server = new McpServer({ name: "test", version: "0.0.0" });
  registerProducts(server, api);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(b);
});

afterAll(() => {
  http.close();
});

beforeEach(() => {
  seen = [];
});

async function callRaw(name: string, args: Record<string, unknown>) {
  const res = await client.callTool({ name, arguments: args });
  return { isError: res.isError, text: (res.content as Array<{ text: string }>)[0].text };
}

describe("get_product", () => {
  it("renders the sheet by id with taxes and custom fields", async () => {
    const { isError, text } = await callRaw("get_product", { product_id: 15 });
    expect(isError).toBeFalsy();
    expect(seen[0].pathname).toBe("/api/products/15");
    expect(text).toContain("Coca-Cola 1.5 L (COCA-15)");
    expect(text).toContain("IVA 19%, ILA 18%");
    expect(text).toContain("Bebidas / Gaseosas");
    expect(text).toContain("**Marca:** Coca-Cola");
  });

  it("encodes the code in the path", async () => {
    const { isError } = await callRaw("get_product", { code: "COCA 15" });
    expect(isError).toBeFalsy();
    expect(seen[0].pathname).toBe("/api/products/code/COCA%2015");
  });

  it("lists only the exact-code candidates when the code is repeated", async () => {
    const { isError, text } = await callRaw("get_product", { code: "DUP" });
    expect(isError).toBeFalsy();
    expect(seen[1].searchParams.get("search")).toBe("DUP");
    expect(text).toContain("Duplicado A");
    expect(text).toContain("Duplicado B");
    expect(text).not.toContain("Otro");
  });

  it("explains a missing id", async () => {
    const { isError, text } = await callRaw("get_product", { product_id: 999 });
    expect(isError).toBeFalsy();
    expect(text).toContain("No existe un producto con id 999");
  });

  it("asks for an id or code when none is given", async () => {
    const { text } = await callRaw("get_product", {});
    expect(text).toContain("product_id o code");
    expect(seen).toHaveLength(0);
  });
});

describe("list_products", () => {
  it("maps the filters and paginates", async () => {
    const { isError, text } = await callRaw("list_products", {
      search: "coca",
      active: "todos",
      group_id: 3,
      limit: 1,
    });
    expect(isError).toBeFalsy();
    expect(seen[0].searchParams.get("search")).toBe("coca");
    expect(seen[0].searchParams.get("active")).toBe("all");
    expect(seen[0].searchParams.get("group_id")).toBe("3");
    expect(seen[0].searchParams.get("limit")).toBe("1");
    expect(text).toContain("COCA-15");
    expect(text).toContain("Mostrando 1 de 40");
  });

  it("rejects an unknown active filter before calling the API", async () => {
    const { isError } = await callRaw("list_products", { active: "borrados" });
    expect(isError).toBeTruthy();
    expect(seen).toHaveLength(0);
  });
});
