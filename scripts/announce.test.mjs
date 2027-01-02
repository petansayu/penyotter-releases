import assert from "node:assert/strict";
import { after, test } from "node:test";
import { schnorr } from "@noble/curves/secp256k1.js";
import { bech32 } from "@scure/base";
import { WebSocketServer } from "ws";
import { announce } from "./announce.mjs";
import { npub, publicKey, secretKey, sign, valid } from "./nostr.mjs";

// テストのたびに作る鍵。公開のリレーには送らない。
const newNsec = () => bech32.encodeFromBytes("nsec", schnorr.utils.randomSecretKey());
const release = { tag_name: "v9.9.9", html_url: "https://example.com/v9.9.9", body: "テストの版です。" };
const servers = [];
after(() => servers.forEach((server) => server.close()));

/** 手元だけで動くリレー。mode: ok / reject（受理しない）/ closed（読ませない）/ silent（返事をしない） */
async function relay(mode = "ok", events = []) {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  servers.push(server);
  await new Promise((resolve) => server.once("listening", resolve));
  const sent = [];
  server.on("connection", (socket) =>
    socket.on("message", (data) => {
      const [type, value, filter] = JSON.parse(data);
      const reply = (...message) => socket.send(JSON.stringify(message));
      if (mode === "silent") return;
      if (type === "REQ") {
        if (mode === "closed") return reply("CLOSED", value, "auth-required: ログインが必要です");
        events
          .filter((event) => !filter.authors || filter.authors.includes(event.pubkey))
          .forEach((event) => reply("EVENT", value, event));
        reply("EOSE", value);
      } else if (type === "EVENT") {
        sent.push(value);
        if (mode === "ok") events.push(value);
        reply("OK", value.id, mode === "ok", mode === "ok" ? "" : "blocked: 断りました");
      }
    }),
  );
  return { url: `ws://127.0.0.1:${server.address().port}`, sent };
}

function run(relays, options = {}) {
  const lines = [];
  const result = announce({
    release, post: true, relays: relays.map(({ url }) => url), log: (line) => lines.push(line), timeoutMs: 400, ...options,
  });
  return { result, output: () => lines.join("\n") };
}

test("仕様（NIP-19）の例の鍵を読める", () => {
  const secret = secretKey("nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5");
  assert.equal(Buffer.from(secret).toString("hex"), "67dea2ed018072d675f5415ecfaed7d2597555e202d85b3d65ea4e58d2d92ffa");
  assert.equal(npub("7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e"), "npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg");
});

test("鍵を読めないとき、値をエラーに出さない", () => {
  for (const wrong of ["nsec1wrongvalue", "npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg", "a".repeat(64)]) {
    assert.throws(() => secretKey(wrong), (error) => !error.message.includes(wrong) && !error.cause);
  }
});

test("署名したイベントは正しく、書き換えると正しくなくなる", () => {
  const event = sign(secretKey(newNsec()), { created_at: 1, kind: 1, tags: [], content: "改行\n\"引用\" 🐇" });
  assert.ok(valid(event));
  assert.ok(!valid({ ...event, content: "別の文" }));
});

test("受理しないリレーや返事のないリレーがあっても、ほかへ投稿する", async () => {
  const nsec = newNsec();
  const relays = [await relay(), await relay("reject"), await relay("silent")];
  const { result, output } = run(relays, { nsec });
  const event = await result;
  assert.deepEqual(relays[0].sent, [event]);
  assert.ok(valid(event));
  assert.equal(event.pubkey, publicKey(secretKey(nsec)));
  assert.match(event.content, /^ぺにょったー 9\.9\.9 を公開しました/);
  assert.match(output(), /1\/3 リレーが受理/);
  assert.match(output(), /blocked: 断りました/);
  assert.ok(!output().includes(nsec));
});

test("投稿済みなら、同じものをほかのリレーへも送り直す", async () => {
  const nsec = newNsec();
  const [first, second] = [await relay(), await relay()];
  const original = await run([first], { nsec }).result;
  const again = await run([first, second], { nsec, release: { ...release, body: "直した文。" } }).result;
  assert.deepEqual(again, original);
  assert.deepEqual(second.sent, [original]);
});

test("ほかの人や、署名の正しくない投稿は、投稿済みと数えない", async () => {
  const nsec = newNsec();
  const fields = { created_at: 1, kind: 1, tags: [["r", release.html_url]], content: "にせもの" };
  const forged = { ...sign(secretKey(nsec), fields), content: "書き換え" };
  const event = await run([await relay("ok", [sign(secretKey(newNsec()), fields), forged])], { nsec }).result;
  assert.match(event.content, /^ぺにょったー/);
});

test("鍵がない・お試し・下書き・プレリリースでは送らない", async () => {
  const target = await relay();
  const nsec = newNsec();
  for (const options of [
    { nsec: "" }, { nsec, post: false },
    { nsec, release: { ...release, draft: true } }, { nsec, release: { ...release, prerelease: true } },
  ]) {
    const { result, output } = run([target], options);
    assert.equal(await result, null);
    assert.match(output(), /投稿はしていません/);
  }
  assert.deepEqual(target.sent, []);
});

test("どのリレーも読めないときは、二重になるかもしれないので送らない", async () => {
  const target = await relay("closed");
  await assert.rejects(run([target], { nsec: newNsec() }).result, /確かめられない/);
  assert.deepEqual(target.sent, []);
});

test("どのリレーも受理しないときは失敗にする", async () => {
  await assert.rejects(run([await relay("reject")], { nsec: newNsec() }).result, /どのリレーも受理/);
});
