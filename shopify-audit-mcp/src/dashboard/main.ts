#!/usr/bin/env node
import { createDashboardServer } from "./server.js";

// Local web dashboard for the SEO audit: review and approve agent tasks, see
// rankings. Binds to localhost by default. To reach it from another machine,
// set DASHBOARD_HOST and DASHBOARD_TOKEN, ideally behind HTTPS.

const host = process.env.DASHBOARD_HOST ?? "127.0.0.1";
const port = Number(process.env.DASHBOARD_PORT ?? 4300);
const token = process.env.DASHBOARD_TOKEN || undefined;
const loopback = ["127.0.0.1", "localhost", "::1"].includes(host);

if (!loopback && !token) {
  console.error(
    `Refusing to listen on ${host} without DASHBOARD_TOKEN: anyone who can reach it could ` +
      "approve agent tasks. Set DASHBOARD_TOKEN, or leave DASHBOARD_HOST unset for localhost only."
  );
  process.exit(1);
}

const server = createDashboardServer({ token, storeName: process.env.DASHBOARD_STORE_NAME });
server.listen(port, host, () => {
  const shownHost = host.includes(":") ? `[${host}]` : host;
  const url = `http://${shownHost}:${port}/${token ? "#token=<DASHBOARD_TOKEN>" : ""}`;
  console.log(`SEO dashboard running at ${url}`);
});
