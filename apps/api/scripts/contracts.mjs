// Writes the published API and live-event definitions from the code itself, so they cannot drift from it.
// Requests come from the Zod schemas the server validates with; responses from what controllers return.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as shared from "@persend/shared";
import ts from "typescript";
import { z } from "zod";

const root = fileURLToPath(new URL("..", import.meta.url));
const VERSION = "1";

export function generate() {
  const config = ts.getParsedCommandLineOfConfigFile(`${root}tsconfig.json`, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
  const program = ts.createProgram(config.fileNames, config.options);
  const checker = program.getTypeChecker();
  const schemas = {};
  const problems = [];

  const fromShared = (symbol) => symbol?.declarations?.some((d) => /[\\/]packages[\\/]shared[\\/]/.test(d.getSourceFile().fileName));
  const merge = (list) => (list.length === 1 ? list[0] : { anyOf: list });

  function schema(type, seen = new Set()) {
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return {};
    const alias = type.aliasSymbol?.name;
    if (alias && /Json/.test(alias)) return {};
    if (type.isUnion()) {
      const parts = type.types.filter((t) => !(t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)));
      const nullable = parts.some((t) => t.flags & ts.TypeFlags.Null);
      const rest = parts.filter((t) => !(t.flags & ts.TypeFlags.Null));
      let out;
      if (rest.every((t) => t.flags & ts.TypeFlags.BooleanLiteral) && rest.length === 2) out = { type: "boolean" };
      else if (rest.every((t) => t.isStringLiteral())) out = { type: "string", enum: rest.map((t) => t.value).sort() };
      else {
        const booleans = rest.filter((t) => t.flags & ts.TypeFlags.BooleanLiteral);
        const others = rest.filter((t) => !(t.flags & ts.TypeFlags.BooleanLiteral)).map((t) => schema(t, seen));
        out = merge([...others, ...(booleans.length ? [{ type: "boolean" }] : [])]);
      }
      return nullable ? merge([out, { type: "null" }]) : out;
    }
    if (type.flags & ts.TypeFlags.Null) return { type: "null" };
    if (type.isStringLiteral()) return { type: "string", const: type.value };
    if (type.isNumberLiteral()) return { type: "number", const: type.value };
    if (type.flags & (ts.TypeFlags.StringLike)) return { type: "string" };
    if (type.flags & (ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike)) return { type: "number" };
    if (type.flags & ts.TypeFlags.BooleanLike) return { type: "boolean" };
    const symbol = type.getSymbol();
    if (symbol?.name === "Date") return { type: "string", format: "date-time" };
    if (checker.isArrayType(type)) return { type: "array", items: schema(checker.getTypeArguments(type)[0], seen) };
    if (checker.isTupleType(type)) return { type: "array", items: merge(checker.getTypeArguments(type).map((t) => schema(t, seen))) };

    const named = fromShared(symbol) && type.symbol.flags & ts.SymbolFlags.Interface && !checker.getTypeArguments(type).length ? symbol.name : null;
    if (named && schemas[named]) return { $ref: `#/components/schemas/${named}` };
    if (seen.has(type) || seen.size > 12) return {};
    const inner = new Set(seen).add(type);
    const out = { type: "object" };
    if (named) schemas[named] = out;
    const properties = {};
    const required = [];
    for (const p of checker.getPropertiesOfType(type)) {
      const t = checker.getTypeOfSymbol(p);
      if (t.getCallSignatures().length) continue;
      properties[p.name] = schema(t, inner);
      if (!(p.flags & ts.SymbolFlags.Optional)) required.push(p.name);
    }
    if (Object.keys(properties).length) out.properties = properties;
    if (required.length) out.required = required.sort();
    const index = type.getStringIndexType();
    if (index) out.additionalProperties = schema(index, inner);
    return named ? { $ref: `#/components/schemas/${named}` } : out;
  }

  const input = (s) => {
    const { $schema, ...out } = z.toJSONSchema(s, { io: "input", unrepresentable: "any" });
    return out;
  };

  const decorators = (node) => (ts.getDecorators(node) ?? []).map((d) => {
    const call = ts.isCallExpression(d.expression) ? d.expression : null;
    return { name: (call ? call.expression : d.expression).getText(), args: call ? [...call.arguments] : [] };
  });
  const text = (node) => (node && ts.isStringLiteralLike(node) ? node.text : "");

  const paths = {};
  const visit = (node) => {
    if (!ts.isClassDeclaration(node)) return;
    const onClass = decorators(node);
    const controller = onClass.find((d) => d.name === "Controller");
    if (!controller) return;
    for (const member of node.members.filter(ts.isMethodDeclaration)) {
      const marks = decorators(member);
      const verb = marks.find((d) => ["Get", "Post", "Put", "Patch", "Delete"].includes(d.name));
      if (!verb) continue;
      const method = verb.name.toLowerCase();
      const path = `/${[text(controller.args[0]), text(verb.args[0])].filter(Boolean).join("/")}`.replace(/:(\w+)/g, "{$1}");
      const open = [...onClass, ...marks].some((d) => d.name === "Public");
      const operation = { operationId: `${node.name.text.replace(/Controller$/, "")}_${member.name.getText()}`, tags: [node.name.text.replace(/Controller$/, "")] };
      const parameters = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ name, in: "path", required: true, schema: { type: "string" } }));

      for (const parameter of member.parameters) {
        for (const d of decorators(parameter)) {
          if (d.name === "Query") {
            const name = text(d.args[0]);
            if (name) parameters.push({ name, in: "query", required: false, schema: { type: "string" } });
          }
          const pipe = d.args.find((a) => ts.isNewExpression(a) && a.expression.getText() === "Zod");
          if (!pipe) continue;
          const source = pipe.arguments[0].getText();
          let body;
          try {
            // Our own source text, such as "teamInput.partial()", evaluated against the shared schemas.
            body = input(new Function(...Object.keys(shared), `return ${source};`)(...Object.values(shared)));
          } catch {
            problems.push(`${operation.operationId}: ${source} must be built from schemas in @persend/shared`);
            continue;
          }
          if (d.name === "Query") {
            for (const [name, s] of Object.entries(body.properties ?? {})) parameters.push({ name, in: "query", required: body.required?.includes(name) ?? false, schema: s });
          } else operation.requestBody = { required: true, content: { "application/json": { schema: body } } };
        }
        if (decorators(parameter).some((d) => d.name === "UploadedFile")) {
          operation.requestBody = { required: true, content: { "multipart/form-data": { schema: { type: "object", properties: { file: { type: "string", format: "binary" } }, required: ["file"] } } } };
        }
      }

      const declared = checker.getReturnTypeOfSignature(checker.getSignatureFromDeclaration(member));
      const result = checker.getAwaitedType(declared) ?? declared;
      const empty = result.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never) || (result.isUnion() && result.types.every((t) => t.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)));
      const code = marks.find((d) => d.name === "HttpCode")?.args[0].getText() ?? (method === "post" ? "201" : "200");
      operation.responses = {
        [code]: empty ? { description: "Success" } : { description: "Success", content: { "application/json": { schema: schema(result) } } },
        default: { description: "Error", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
      };
      if (parameters.length) operation.parameters = parameters;
      operation.security = path.startsWith("/external") ? [{ apiKey: [] }] : open ? [] : [{ bearer: [] }, { cookie: [] }];
      const permission = text(marks.find((d) => d.name === "RequirePermission")?.args[0]);
      if (permission) operation["x-permission"] = permission;
      (paths[path] ??= {})[method] = operation;
    }
  };
  for (const file of program.getSourceFiles()) if (file.fileName.includes("/apps/api/src/")) ts.forEachChild(file, visit);

  // Live events: payload types come from the interface the server's emit calls are checked against.
  const declarations = program.getSourceFiles().filter((f) => /packages\/shared\/.*realtime\.d\.ts$/.test(f.fileName));
  const payloads = declarations.flatMap((f) => f.statements).find((s) => ts.isInterfaceDeclaration(s) && s.name.text === "ServerEventPayloads");
  if (!payloads) problems.push("ServerEventPayloads not found; build the shared package first");
  const server = Object.fromEntries((payloads?.members ?? []).map((m) => [m.name.text, schema(checker.getTypeFromTypeNode(m.type))]));
  const missing = shared.SERVER_EVENTS.filter((e) => !server[e]);
  if (missing.length) problems.push(`events without a payload type: ${missing}`);
  if (problems.length) throw new Error(problems.join("\n"));

  schemas.Error = { type: "object", required: ["error"], properties: { error: { type: "object", required: ["code", "message"], properties: { code: { type: "string" }, message: { type: "string" }, details: {} } } } };
  const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  // Rich text is checked by hand-written code, so its shape is named here.
  for (const methods of Object.values(paths)) {
    for (const operation of Object.values(methods)) {
      const body = operation.requestBody?.content?.["application/json"]?.schema;
      if (body?.properties?.content && !Object.keys(body.properties.content).length) body.properties.content = { $ref: "#/components/schemas/RichNode" };
    }
  }
  const openapi = {
    openapi: "3.1.0",
    info: { title: "PerSend API", version: VERSION },
    servers: [{ url: "/api/v1" }],
    paths: sorted(paths),
    components: {
      schemas: sorted(schemas),
      securitySchemes: {
        bearer: { type: "http", scheme: "bearer", description: "Access token from POST /auth/token" },
        cookie: { type: "apiKey", in: "cookie", name: "ps_access", description: "Browsers; writes also send x-csrf-token" },
        apiKey: { type: "http", scheme: "bearer", description: "Organization API key, for /external only" },
      },
    },
  };
  const events = {
    version: VERSION,
    transport: "Socket.IO, WebSocket only. Native apps pass { auth: { token: accessToken } }.",
    envelope: { id: "uuid", organizationId: "uuid", at: "date-time", data: "per event" },
    client: Object.fromEntries(Object.entries(shared.clientEvents).map(([name, s]) => [name, input(s)])),
    server: sorted(server),
    schemas: sorted(schemas),
  };
  const write = (o) => `${JSON.stringify(o, null, 1)}\n`;
  return { "openapi.json": write(openapi), "events.json": write(events) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  for (const [name, content] of Object.entries(generate())) {
    writeFileSync(`${root}contract/${name}`, content);
    console.log(`${name}: ${readFileSync(`${root}contract/${name}`, "utf8").length} bytes`);
  }
}
