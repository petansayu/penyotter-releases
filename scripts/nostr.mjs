// お知らせの投稿に使う Nostr の部分: 鍵の読み取り、署名、リレーとのやり取り。
import { createHash } from "node:crypto";
import { schnorr } from "@noble/curves/secp256k1.js";
import { bech32 } from "@scure/base";

const hex = (bytes) => Buffer.from(bytes).toString("hex");
const unhex = (text) => Uint8Array.from(Buffer.from(text, "hex"));

/** nsec から秘密鍵を読む。失敗しても、入力した値をエラーに含めない。 */
export function secretKey(nsec) {
  try {
    const { prefix, bytes } = bech32.decodeToBytes(nsec.trim());
    if (prefix === "nsec" && bytes.length === 32 && schnorr.getPublicKey(bytes)) return bytes;
  } catch {
    // 下で、値を含まないエラーにする。
  }
  throw new Error("秘密鍵を読めません。nsec1 で始まる値を登録してください");
}

export const publicKey = (secret) => hex(schnorr.getPublicKey(secret));
export const npub = (pubkey) => bech32.encodeFromBytes("npub", unhex(pubkey));

const eventId = (event) =>
  createHash("sha256")
    .update(JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content]))
    .digest("hex");

export function sign(secret, { created_at, kind, tags, content }) {
  const event = { pubkey: publicKey(secret), created_at, kind, tags, content };
  const id = eventId(event);
  return { ...event, id, sig: hex(schnorr.sign(unhex(id), secret)) };
}

export function valid(event) {
  try {
    return event.id === eventId(event) && schnorr.verify(unhex(event.sig), unhex(event.id), unhex(event.pubkey));
  } catch {
    return false;
  }
}

/** つないで first を送り、receive(message, finish) が finish を呼ぶまで待つ。切断と時間切れは失敗にする。 */
function exchange(url, first, receive, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const end = (settle, value) => {
      clearTimeout(timer);
      socket.close();
      settle(value);
    };
    const timer = setTimeout(() => end(reject, new Error("時間内に返事がありません")), timeoutMs);
    socket.onopen = () => socket.send(JSON.stringify(first));
    socket.onerror = () => end(reject, new Error("つながりません"));
    socket.onclose = () => end(reject, new Error("途中で切れました"));
    socket.onmessage = ({ data }) => {
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      if (Array.isArray(message)) receive(message, (value) => end(resolve, value), (reason) => end(reject, new Error(reason)));
    };
  });
}

/** 条件に合うイベントを読む。EOSE まで届いたときだけ成功。 */
export function query(url, filter, timeoutMs = 10_000) {
  const found = [];
  return exchange(
    url,
    ["REQ", "announce", filter],
    ([type, id, value], finish, fail) => {
      if (id !== "announce") return;
      if (type === "EVENT") found.push(value);
      if (type === "EOSE") finish(found);
      if (type === "CLOSED") fail(String(value || "読み込みを断られました"));
    },
    timeoutMs,
  );
}

/** イベントを送る。受理されたときだけ成功。 */
export function publish(url, event, timeoutMs = 10_000) {
  return exchange(
    url,
    ["EVENT", event],
    ([type, id, accepted, reason], finish, fail) => {
      if (type !== "OK" || id !== event.id) return;
      // duplicate は、もう持っているという返事。
      if (accepted || String(reason).startsWith("duplicate:")) finish(true);
      else fail(String(reason || "受理されませんでした"));
    },
    timeoutMs,
  );
}
