// リリースのお知らせを Nostr に投稿する。標準入力に、GitHub の API が返すリリースの JSON を渡す。
//
//   NOSTR_NSEC  お知らせ用アカウントの秘密鍵（nsec1…）。なければ投稿しない。
//   POST        "true" のときだけ投稿する。それ以外は、文面とリレーの状態を出すだけ。
//
// 同じリリースのお知らせがリレーにあれば、新しく作らず、それを送り直す。
// 途中で失敗したときも、やり直して二重に投稿することはない。
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { announcement } from "./announcement.mjs";
import { npub, publicKey, publish, query, secretKey, sign, valid } from "./nostr.mjs";

// GitHub の実行環境からつながるものだけを置く（r.kojira.io などは、日本の外からと思われる接続を断る）。
export const RELAYS = [
  "wss://yabu.me",
  "wss://x.kojira.io",
  "wss://relay.nostr.wirednet.jp",
  "wss://nos.lol",
  "wss://relay.primal.net",
];

async function onEach(relays, work, log) {
  const results = await Promise.allSettled(relays.map(work));
  results.forEach((result, i) =>
    log(`- ${relays[i]}: ${result.status === "fulfilled" ? "OK" : result.reason.message}`),
  );
  return results.filter((result) => result.status === "fulfilled").map((result) => result.value);
}

export async function announce({ release, nsec, post, relays = RELAYS, log = console.log, timeoutMs }) {
  const content = announcement(release);
  log(`${content}\n`);

  const secret = nsec ? secretKey(nsec) : null;
  const author = secret && publicKey(secret);
  log(author ? `投稿するアカウント: ${npub(author)}` : "秘密鍵が登録されていません");

  log("\n読み込み:");
  const filter = { kinds: [1], "#r": [release.html_url], limit: 20, ...(author && { authors: [author] }) };
  const pages = await onEach(relays, (url) => query(url, filter, timeoutMs), log);
  const earlier = pages
    .flat()
    .filter((event) =>
      event.pubkey === author && event.kind === 1 && valid(event) &&
      event.tags.some(([name, value]) => name === "r" && value === release.html_url))
    .sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id))[0];

  if (!secret || !post || release.draft || release.prerelease) {
    log("\n投稿はしていません");
    return null;
  }
  if (!pages.length) throw new Error("どのリレーも読めず、投稿済みかどうかを確かめられないので、投稿しませんでした");

  const event = earlier ?? sign(secret, {
    created_at: Math.floor(Date.now() / 1000),
    kind: 1,
    tags: [["r", release.html_url]],
    content,
  });
  log(earlier ? "\n投稿済みのお知らせがあるので、同じものを送り直します:" : "\n送信:");
  const accepted = await onEach(relays, (url) => publish(url, event, timeoutMs), log);
  log(`\n${accepted.length}/${relays.length} リレーが受理しました（${event.id}）`);
  if (!accepted.length) throw new Error("どのリレーも受理しませんでした");
  return event;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await announce({
      release: JSON.parse(await text(process.stdin)),
      nsec: process.env.NOSTR_NSEC,
      post: process.env.POST === "true",
    });
  } catch (error) {
    console.log(`\n失敗: ${error.message}`);
    process.exitCode = 1;
  }
}
