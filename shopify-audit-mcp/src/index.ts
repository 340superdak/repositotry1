#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerTools } from "./tools.js";
import { registerSeoTools } from "./seoTools.js";

const server = new McpServer({
  name: "shopify-audit-mcp",
  version: "0.1.0",
});

registerTools(server);
registerSeoTools(server);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("shopify-audit-mcp server running on stdio");
}

main().catch((err) => {
  console.error("Fatal error starting shopify-audit-mcp:", err);
  process.exit(1);
});
