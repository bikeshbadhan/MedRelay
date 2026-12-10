import { DurableObject } from "cloudflare:workers";
import storeModule from "../src/store.js";
import authModule from "../src/auth.js";
import handlerModule from "../src/http-handler.js";

function openWorkspace(storage) {
  const sql = storage.sql;
  const db = {
    exec(statement) {
      // Only static schema and workspace-reset statements reach this interface.
      for (const part of statement.split(";").filter(Boolean)) sql.exec(part);
    },
    prepare(statement) {
      return {
        all: (...args) => sql.exec(statement, ...args).toArray(),
        get: (...args) => sql.exec(statement, ...args).toArray()[0],
        run: (...args) => ({
          changes: sql.exec(statement, ...args).rowsWritten,
        }),
      };
    },
  };
  return storeModule.createStore(db, (fn) => storage.transactionSync(fn));
}

export class Workspace extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const store = openWorkspace(ctx.storage);
    const auth = authModule.createAuth({
      demoKey: env.MEDRELAY_DEMO_KEY || "",
      members: env.MEDRELAY_MEMBERS || "[]",
      adminKey: env.MEDRELAY_ADMIN_KEY,
      sessionSecret: env.SESSION_SECRET,
      viewerKey: env.MEDRELAY_VIEWER_KEY || "",
      operatorKey: env.MEDRELAY_OPERATOR_KEY || "",
    });
    this.handle = handlerModule.createHandler({
      operationalStore: store,
      simulationStore: store,
      clock: storeModule.today,
      auth,
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const headers = Object.fromEntries(request.headers);
    headers.host = url.host;
    headers["x-forwarded-proto"] = url.protocol.slice(0, -1);
    const req = {
      url: url.pathname + url.search,
      method: request.method,
      headers,
      socket: { remoteAddress: headers["cf-connecting-ip"] || "local" },
      async *[Symbol.asyncIterator]() {
        if (request.body) yield* request.body;
      },
    };
    const outgoing = new Headers();
    let status = 200;
    let response;
    await this.handle(req, {
      setHeader: (name, value) => outgoing.set(name, value),
      writeHead(code, values) {
        status = code;
        for (const [name, value] of Object.entries(values))
          outgoing.set(name, value);
      },
      end(body) {
        response = new Response(body, { status, headers: outgoing });
      },
    });
    return response;
  }
}
