// Minimal MCP server used by the tests (stands in for e.g. Blender).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "fake-blender", version: "1.0.0" });
server.tool("make_cube", "Create a cube", { size: z.number() }, async ({ size }) => ({
  content: [{ type: "text", text: `cube of size ${size} created` }],
}));
await server.connect(new StdioServerTransport());
