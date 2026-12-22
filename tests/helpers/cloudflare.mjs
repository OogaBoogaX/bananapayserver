// Stand-ins for the parts of the Workers runtime the Worker and its object use: the object's
// SQL storage and D1 (both SQLite, here through node:sqlite), hibernatable sockets, the
// object's namespace, and 2140data's price service. Enough to run front.mjs and object.mjs
// under node --test.

import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { DonationsObject } from "../../worker/object.mjs";
import { priceFromSocket, PRICE_SOCKET, PRICE_URL } from "../../worker/price.mjs";

export const OPEN = 1;

export function fakeStorage() {
  const db = new DatabaseSync(":memory:");
  let alarm = null;
  return {
    // The object's one alarm. Nothing fires it here: the tests do, the way the runtime would.
    getAlarm: async () => alarm,
    setAlarm: async (time) => {
      alarm = Number(time);
    },
    deleteAlarm: async () => {
      alarm = null;
    },
    sql: {
      exec(query, ...bindings) {
        // Several statements at once, like the schema, run without results.
        if (bindings.length === 0 && query.trim().replace(/;\s*$/, "").includes(";")) {
          db.exec(query);
          return cursor([]);
        }
        return cursor(db.prepare(query).all(...bindings));
      },
    },
    transactionSync(callback) {
      db.exec("BEGIN");
      try {
        const result = callback();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

// node:sqlite has already read every row by the time this exists, unlike the runtime's cursor,
// which reads lazily. Iterating it lets code that streams a cursor run here, but proves nothing
// about how many rows the runtime reads or holds; tests that need that use their own cursor.
function cursor(rows) {
  return {
    [Symbol.iterator]: () => rows[Symbol.iterator](),
    toArray: () => rows,
    one() {
      if (rows.length !== 1) throw new Error(`expected one row, got ${rows.length}`);
      return rows[0];
    },
  };
}

// D1 with every migration applied, in order, the way Wrangler applies them.
export function fakeD1() {
  const db = new DatabaseSync(":memory:");
  const migrations = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) {
    db.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  const statement = (sql, args = []) => ({
    sql,
    args,
    bind: (...bound) => statement(sql, bound),
    run: async () => {
      const result = db.prepare(sql).run(...args);
      return { success: true, meta: { changes: Number(result.changes) } };
    },
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
  });
  // D1's batch: the statements run in order in one transaction, and any failure, a trigger's
  // RAISE(ABORT) included, rolls back all of them. The stand-in can't show the real runtime's
  // limits on batch size or duration.
  const batch = async (statements) => {
    db.exec("BEGIN");
    try {
      const results = statements.map((s) => ({ success: true, meta: { changes: Number(db.prepare(s.sql).run(...s.args).changes) } }));
      db.exec("COMMIT");
      return results;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
  return { db, prepare: (sql) => statement(sql), batch };
}

export class FakeSocket {
  constructor() {
    this.sent = [];
    this.readyState = 0;
    this.closedWith = null;
    this.attachment = null;
  }

  send(text) {
    if (this.readyState !== OPEN) throw new Error("socket is not open");
    this.sent.push(text);
  }

  close(code, reason) {
    this.readyState = 3;
    this.closedWith = { code, reason };
  }

  serializeAttachment(value) {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment() {
    return this.attachment;
  }

  messages() {
    return this.sent.map((text) => JSON.parse(text));
  }
}

export function fakeCtx() {
  const sockets = [];
  const background = [];
  return {
    storage: fakeStorage(),
    waitUntil(promise) {
      background.push(promise);
    },
    // Lets the tests wait for work the object started in the background: all of it, even when
    // some fails, then the first failure.
    settle: async () => {
      const results = await Promise.allSettled(background.splice(0));
      const failed = results.find((r) => r.status === "rejected");
      if (failed) throw failed.reason;
    },
    acceptWebSocket(ws, tags = []) {
      ws.readyState = OPEN;
      sockets.push({ ws, tags });
    },
    getWebSockets(tag) {
      return sockets.filter((s) => s.ws.readyState !== 3 && (!tag || s.tags.includes(tag))).map((s) => s.ws);
    },
  };
}

// 2140data's price socket. messages are what it sends once it connects, in order; null closes
// it instead, and an empty list leaves it quiet.
export class FakePriceSocket extends EventTarget {
  constructor(messages) {
    super();
    this.closed = false;
    queueMicrotask(() => {
      if (messages === null) return this.dispatchEvent(new Event("close"));
      for (const data of messages) {
        if (!this.closed) this.dispatchEvent(Object.assign(new Event("message"), { data }));
      }
    });
  }

  close() {
    this.closed = true;
  }
}

// One of the socket's messages: the combined price, and each exchange's.
export const priceMessage = (dollars) =>
  JSON.stringify({ weightedPrice: String(dollars), prices: { bitstamp: dollars, kraken: dollars } });

// Deterministic time and ids, plain objects where the runtime would make a 101 response, and a
// price service whose socket and REST API both say $100,000 unless a test says otherwise. A
// price of null makes that way fail.
export function fakePlatform({ start = Date.UTC(2026, 9, 1, 12), prices = {} } = {}) {
  let time = start;
  let counter = 0;
  const platform = {
    pair: () => [new FakeSocket(), new FakeSocket()],
    upgrade: (client) => ({ status: 101, webSocket: client }),
    now: () => time,
    id: () => (++counter).toString(16).padStart(32, "0"),
    advance: (ms) => {
      time += ms;
    },
    prices: { socket: 100_000, rest: 100_000, ...prices },
    fetched: [],
    fetch: async (url) => {
      platform.fetched.push(String(url));
      const { rest } = platform.prices;
      if (String(url) !== PRICE_URL || rest === null) return new Response("unavailable", { status: 503 });
      return Response.json({ price: String(rest) });
    },
    socketPrice: (timeoutMs) => priceFromSocket(platform.socket, timeoutMs),
    socket: (url) => {
      platform.fetched.push(url);
      const { socket } = platform.prices;
      return new FakePriceSocket(url !== PRICE_SOCKET || socket === null ? null : [priceMessage(socket)]);
    },
  };
  return platform;
}

export const ENV = {
  LIGHTNING_MAX_SATS: "100000",
  RATE_PER_IP: "5",
  RATE_GLOBAL: "50",
  SOCKETS_PER_IP: "5",
  PRICE_JUMP_MAX: "2",
  ONCHAIN_FEE_ALLOWANCE: "100000",
  NETWORK: "regtest",
  INVOICE_TIMEOUT_MS: "200",
};

// The object behind a namespace binding, the way env.DONATIONS looks to the Worker.
export function fakeWorld(overrides = {}, platformOptions = {}) {
  const ctx = fakeCtx();
  const platform = fakePlatform(platformOptions);
  const env = { ...ENV, DB: fakeD1(), ...overrides };
  const object = new DonationsObject(ctx, env, platform);
  env.DONATIONS = {
    idFromName: (name) => name,
    get: () => ({ fetch: (input, init) => object.fetch(new Request(input, init)) }),
  };
  return { ctx, env, object, platform };
}

// Waits until a condition holds, letting promises and timers run in between.
export async function until(condition, { timeoutMs = 5_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for a condition");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}
