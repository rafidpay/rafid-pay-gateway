// Rafid Pay gateway: public Render (onrender.com) -> Cloudflare Worker origin.
// Why: *.dev domains (workers.dev / pages.dev) do not open for Olivia in Yemen,
// while render.com does. The platform itself stays on Cloudflare untouched.
// Zero dependencies, Node >= 18 (global fetch).
import http from "node:http";

const ORIGIN = (process.env.ORIGIN || "https://rafid-pay.rafidpay.workers.dev").replace(/\/$/, "");
const PORT = process.env.PORT || 10000;
const HOP = new Set(["connection","keep-alive","proxy-authenticate","proxy-authorization",
  "te","trailer","transfer-encoding","upgrade","host","content-length","accept-encoding"]);

const WAKE_PAGE = `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>رافد باي</title>
<body style="font-family:system-ui;background:#fdfaf3;color:#063f31;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:24px">
<div><h1 style="font-size:34px;margin:0 0 10px">رافد باي</h1>
<p style="font-size:18px">المنصة تستيقظ الآن، لحظات ونحوّلك تلقائياً…</p></div>
<script>setTimeout(()=>location.reload(),4000)</script></body></html>`;

const server = http.createServer(async (req, res) => {
  if (req.url === "/__gateway_health") {
    res.writeHead(200, { "content-type": "text/plain" });
    return res.end("ok");
  }
  const publicOrigin = `https://${req.headers.host}`;
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k)) headers[k] = v;
  headers["x-forwarded-host"] = req.headers.host;
  headers["x-forwarded-proto"] = "https";
  if (req.socket.remoteAddress) headers["x-forwarded-for"] = req.socket.remoteAddress;

  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);

  let upstream;
  try {
    upstream = await fetch(ORIGIN + req.url, {
      method: req.method,
      headers,
      body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
      redirect: "manual",
      signal: AbortSignal.timeout(55000),
    });
  } catch {
    res.writeHead(503, { "content-type": "text/html; charset=utf-8", "retry-after": "5" });
    return res.end(WAKE_PAGE);
  }

  const out = {};
  upstream.headers.forEach((v, k) => { if (!HOP.has(k) && k !== "content-encoding") out[k] = v; });
  if (out.location) out.location = out.location.replaceAll(ORIGIN, publicOrigin);
  const setCookie = upstream.headers.getSetCookie?.() || [];
  if (setCookie.length) out["set-cookie"] = setCookie;

  const type = upstream.headers.get("content-type") || "";
  const buf = Buffer.from(await upstream.arrayBuffer());
  // Generated links inside pages/JSON (pay, invite, reset) carry the .dev origin;
  // rewrite them to the public gateway origin so customers never see a blocked link.
  const payload = /text\/html|application\/json|text\/plain/.test(type)
    ? Buffer.from(buf.toString("utf8").replaceAll(ORIGIN, publicOrigin), "utf8")
    : buf;
  out["content-length"] = payload.length;
  res.writeHead(upstream.status, out);
  res.end(req.method === "HEAD" ? undefined : payload);
});

server.listen(PORT, () => console.log(`rafid gateway on :${PORT} -> ${ORIGIN}`));
