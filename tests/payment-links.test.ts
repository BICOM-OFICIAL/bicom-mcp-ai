import { type Server, createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { BicomApiClient } from "../src/client/bicom-api.js";
import type { PaymentLink } from "../src/schemas/payment-links.js";
import { registerPaymentLinks } from "../src/tools/payment-links.js";

const PENDING: PaymentLink = {
  id: 42,
  type: "whatsapp",
  ionix_order_id: "7034",
  url: "https://pagos.example/checkout/7034",
  amount: 25000,
  title: "Pedido 123",
  description: "Pedido 123",
  status: "PENDING",
  gateway_name: null,
  authorization_code: null,
  card_last4: null,
  payed_at: null,
  requires_review: false,
  created_at: "2026-12-07 10:15:02",
  customer_name: "Juan Perez",
  customer_email: "juan@correo.cl",
  customer_phone: null,
  external_reference: "conv-abc",
};

const PAID: PaymentLink = {
  ...PENDING,
  status: "PAID",
  gateway_name: "Transbank",
  authorization_code: "1213",
  card_last4: "6623",
  payed_at: "2026-12-07 10:18:44",
};

interface Seen {
  method: string;
  url: URL;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

let http: Server;
let client: Client;
let seen: Seen[];

beforeAll(async () => {
  http = createHttpServer((req, res) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
    });
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://x");
      const body = raw ? JSON.parse(raw) : undefined;
      seen.push({ method: req.method ?? "", url, headers: req.headers, body });
      res.setHeader("Content-Type", "application/json");
      const reply = (status: number, payload: unknown) => {
        res.statusCode = status;
        res.end(JSON.stringify(payload));
      };
      if (req.method === "POST" && url.pathname === "/api/ionix/payment-links") {
        if (body.title === "sin-ionix") {
          return reply(409, {
            error: {
              code: "IONIX_NOT_ENABLED",
              message: "La empresa no tiene configurado el pago con Ionix",
            },
          });
        }
        return reply(201, { ...PENDING, amount: body.amount, title: body.title });
      }
      if (url.pathname === "/api/ionix/payment-links/42") return reply(200, PAID);
      if (url.pathname === "/api/ionix/payment-links") {
        return reply(200, {
          data: [PAID, { ...PENDING, id: 41, external_reference: null }],
          page: 1,
          limit: 2,
          total: 5,
        });
      }
      reply(404, {});
    });
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const api = new BicomApiClient(
    `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    "test-token",
  );
  const server = new McpServer({ name: "test", version: "0.0.0" });
  registerPaymentLinks(server, api);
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

async function call(name: string, args: Record<string, unknown>): Promise<string> {
  const res = await callRaw(name, args);
  expect(res.isError).toBeFalsy();
  return res.text;
}

describe("create_payment_link", () => {
  it("posts the link with an idempotency key and returns the url", async () => {
    const text = await call("create_payment_link", {
      amount: 25000,
      title: "Pedido 123",
      gateway: "webpay",
      customer_email: "juan@correo.cl",
      external_reference: "conv-abc",
    });
    expect(seen).toHaveLength(1);
    expect(seen[0].method).toBe("POST");
    expect(seen[0].headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[0].body).toEqual({
      amount: 25000,
      title: "Pedido 123",
      gateway_id: 1,
      customer: { email: "juan@correo.cl" },
      external_reference: "conv-abc",
    });
    expect(text).toContain("https://pagos.example/checkout/7034");
    expect(text).toContain("$25.000");
    expect(text).toContain("id=42");
  });

  it("lets the customer choose the gateway and omits an empty customer", async () => {
    await call("create_payment_link", { amount: 1000, title: "Abono" });
    expect(seen[0].body).toEqual({ amount: 1000, title: "Abono", gateway_id: 0 });
  });

  it("rejects an amount below the Ionix minimum before calling the API", async () => {
    const res = await callRaw("create_payment_link", { amount: 500, title: "Chico" });
    expect(res.isError).toBe(true);
    expect(seen).toHaveLength(0);
  });

  it("explains when Ionix is not enabled", async () => {
    const res = await callRaw("create_payment_link", { amount: 5000, title: "sin-ionix" });
    expect(res.isError).toBe(true);
    expect(res.text).toContain("IONIX_NOT_ENABLED");
    expect(res.text).toContain("soporte BICOM");
  });
});

describe("get_payment_link", () => {
  it("shows the payment details when paid", async () => {
    const text = await call("get_payment_link", { id: 42 });
    expect(seen[0].url.pathname).toBe("/api/ionix/payment-links/42");
    expect(text).toContain("Pagado");
    expect(text).toContain("Transbank");
    expect(text).toContain("1213");
    expect(text).toContain("**** 6623");
    expect(text).not.toContain("URL de pago");
  });
});

describe("list_payment_links", () => {
  it("forwards the filters and says there are more pages", async () => {
    const text = await call("list_payment_links", { status: "PAID", limit: 2 });
    expect(seen[0].url.searchParams.get("status")).toBe("PAID");
    expect(seen[0].url.searchParams.get("limit")).toBe("2");
    expect(seen[0].url.searchParams.has("external_reference")).toBe(false);
    expect(text).toContain("Links de pago (5)");
    expect(text).toContain("| 42 |");
    expect(text).toContain("Mostrando 2 de 5");
  });
});
