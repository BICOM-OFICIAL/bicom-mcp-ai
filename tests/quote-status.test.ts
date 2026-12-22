import { type Server, createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { BicomApiClient } from "../src/client/bicom-api.js";
import type { QuoteStatusView } from "../src/schemas/quote-status.js";
import { registerQuoteStatus } from "../src/tools/quote-status.js";

const INVOICED: QuoteStatusView = {
  id: 4567,
  folio: 1203,
  quote_date: "2026-11-03",
  date_expiration: "2026-12-03",
  total: 53550,
  status: "Facturada",
  state: "Facturada",
  open: false,
  expired: false,
  customer_supplier_id: 88,
  customer_rut: "76.123.456-7",
  customer_name: "Comercial Ejemplo SpA",
  seller_id: 3,
  sale: {
    movement_id: 32727,
    folio: 9911,
    concept_code: "F33",
    invoice_date: "2026-11-20",
    total: 53550,
  },
};

const EXPIRED: QuoteStatusView = {
  ...INVOICED,
  id: 4570,
  folio: 1206,
  status: "Pendiente",
  state: "Pendiente",
  expired: true,
  sale: null,
};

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
    if (url.pathname === "/api/quotes/4567") return reply(200, { data: INVOICED });
    if (req.method === "POST" && url.pathname === "/api/quotes/4568/ionix-payment") {
      let raw = "";
      req.on("data", (c) => {
        raw += c;
      });
      req.on("end", () => {
        if (!req.headers["idempotency-key"] || JSON.parse(raw).payment_link_id !== 42) {
          return reply(409, {
            error: { code: "PAYMENT_NOT_PAID", message: "El link de pago no esta pagado" },
          });
        }
        reply(200, { data: { ...EXPIRED, id: 4568, status: "Aceptada", expired: false } });
      });
      return;
    }
    if (url.pathname === "/api/quotes/1") {
      return reply(404, {
        error: { code: "QUOTE_NOT_FOUND", message: "quote_id=1 no encontrado en el tenant" },
      });
    }
    if (url.pathname === "/api/quotes") {
      return reply(200, { data: [EXPIRED, INVOICED], total: 5, limit: 2, offset: 0 });
    }
    reply(404, {});
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const api = new BicomApiClient(
    `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    "test-token",
  );
  const server = new McpServer({ name: "test", version: "0.0.0" });
  registerQuoteStatus(server, api);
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

describe("get_quote_status", () => {
  it("shows the status and the sale the quote turned into", async () => {
    const { isError, text } = await callRaw("get_quote_status", { quote_id: 4567 });
    expect(isError).toBeFalsy();
    expect(seen[0].pathname).toBe("/api/quotes/4567");
    expect(text).toContain("Facturada");
    expect(text).toContain("F33 folio 9911");
    expect(text).toContain("Comercial Ejemplo SpA");
  });

  it("reports a missing quote", async () => {
    const { text } = await callRaw("get_quote_status", { quote_id: 1 });
    expect(text).toContain("NOT_FOUND");
  });
});

describe("confirm_quote_payment", () => {
  it("accepts the quote with the paid link", async () => {
    const { isError, text } = await callRaw("confirm_quote_payment", {
      quote_id: 4568,
      payment_link_id: 42,
    });
    expect(isError).toBeFalsy();
    expect(seen[0].pathname).toBe("/api/quotes/4568/ionix-payment");
    expect(text).toContain("Aceptada");
    expect(text).toContain("Falta facturarla");
  });

  it("reports why the quote was not changed", async () => {
    const { text } = await callRaw("confirm_quote_payment", { quote_id: 4568, payment_link_id: 7 });
    expect(text).toContain("PAYMENT_NOT_PAID");
    expect(text).not.toContain("Aceptada");
  });
});

describe("list_quotes", () => {
  it("passes the filters and marks expired quotes", async () => {
    const { isError, text } = await callRaw("list_quotes", {
      customer_rut: "76123456-7",
      status: "abierta",
      limit: 2,
    });
    expect(isError).toBeFalsy();
    expect(seen[0].searchParams.get("customer_rut")).toBe("76123456-7");
    expect(seen[0].searchParams.get("status")).toBe("abierta");
    expect(seen[0].searchParams.get("limit")).toBe("2");
    expect(text).toContain("vencida");
    expect(text).toContain("Mostrando 2 de 5");
  });

  it("rejects an unknown status before calling the API", async () => {
    const { isError } = await callRaw("list_quotes", { status: "perdida" });
    expect(isError).toBeTruthy();
    expect(seen).toHaveLength(0);
  });
});
