// Eve: API gateway. The browser calls it with a Bearer token; it fans out to Bob.
const http = require("node:http");

const BOB = process.env.BACKEND_BOB_URL ?? "http://bob-api:8080";

const bob = async (path, body) => {
  const res = await fetch(BOB + path, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const readBody = (req) => new Promise((resolve) => {
  let data = "";
  req.on("data", (c) => (data += c));
  req.on("end", () => resolve(data ? JSON.parse(data) : {}));
});
const customerId = (req) => {
  const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  try {
    return JSON.parse(Buffer.from(token.split(".")[1], "base64url")).customerId;
  } catch {
    return null;
  }
};

const routes = [
  ["GET", /^\/health$/, async () => ({ status: 200, body: { status: "ok" } })],
  ["GET", /^\/v1\/customer\/profile$/, (id) => bob(`/v1/customers/${id}`)],
  ["GET", /^\/v1\/customer\/payment-methods\/?$/, async () => ({ status: 200, body: { payment_methods: [{ type: "card", label: "Test card ending 4242" }] } })],
  ["GET", /^\/v1\/checkout\/setup$/, async (id) => {
    const cart = await bob(`/v1/carts/${id}`);
    return { status: 200, body: { cart: cart.body, delivery_options: [
      { id: "evening", label: "Evening", detail: "Tomorrow Evening (6pm - 10pm)", price: 7.95 },
      { id: "standard", label: "Standard", detail: "Within 3 business days (9am - 5pm)", price: 7.95 },
    ] } };
  }],
  ["GET", /^\/v1\/checkout$/, (id) => bob(`/v1/carts/${id}`)],
  ["POST", /^\/v3\/checkout\/validate$/, async () => ({ status: 201, body: { valid: true, errors: [] } })],
  ["POST", /^\/v1\/checkout$/, async (id) => {
    const order = await bob("/v1/orders", { customer_id: id });
    if (order.status !== 201) return order;
    return { status: 201, body: { success: { ORDER_QUEUE_SUCCESS: true }, orderNumber: order.body.order_number } };
  }],
  ["GET", /^\/v1\/checkout\/payment-status\/([^/]+)$/, async (id, [n]) => {
    const order = await bob(`/v1/orders/${n}`);
    return { status: order.status, body: { orderNumber: n, status: order.body.status === "paid" ? "success" : "pending" } };
  }],
];

http.createServer(async (req, res) => {
  const cors = req.headers.origin
    ? {
        "access-control-allow-origin": req.headers.origin,
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "authorization, content-type, x-context, x-synthetic-id",
        "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
        vary: "Origin",
      }
    : {};
  const send = ({ status, body }) => {
    res.writeHead(status, { ...cors, "content-type": "application/hal+json" });
    res.end(JSON.stringify(body));
  };
  if (req.method === "OPTIONS") return res.writeHead(204, cors).end();

  const path = new URL(req.url, "http://eve").pathname;
  for (const [method, pattern, handler] of routes) {
    const match = req.method === method && path.match(pattern);
    if (!match) continue;
    const id = customerId(req);
    if (!id && path !== "/health") return send({ status: 401, body: { title: "Unauthorized" } });
    if (req.method === "POST") await readBody(req);
    return send(await handler(id, match.slice(1)));
  }
  send({ status: 404, body: { title: "Not Found" } });
}).listen(8080, () => console.log("eve listening on 8080"));
