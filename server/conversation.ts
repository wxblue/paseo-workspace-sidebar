import type { PluginHandlerContext } from "@getpaseo/plugin/server";

type Timeline = ReturnType<PluginHandlerContext["paseo"]["agents"]["ref"]>["timeline"];
type Page = Awaited<ReturnType<Timeline["refetch"]>>;

const MAX_CONTEXT_LENGTH = 3_000;
const MAX_MESSAGES = 10;
const PAGE_SIZE = 80;
const ACKNOWLEDGMENT = /^(?:好(?:的|啊|呀)?|可以|继续(?:吧)?|确认|收到|同意|行|没问题|谢谢|嗯+|ok(?:ay)?|yes|thanks|thank you|go ahead|continue|proceed|confirmed|sounds good|👍)[\s.!?。！？~～]*$/iu;

function conversationExcerpt(newestFirst: string[]) {
  if (!newestFirst.length) return [];
  // Reserve a share for every message, then give unused space to newer requests first.
  const messages = newestFirst.map((text) => Array.from(text.slice(0, MAX_CONTEXT_LENGTH * 2)));
  const share = Math.floor(MAX_CONTEXT_LENGTH / messages.length);
  const reserved = messages.reduce((sum, chars) => sum + Math.min(share, chars.length), 0);
  let extra = MAX_CONTEXT_LENGTH - reserved;
  return messages.map((chars) => {
    const length = Math.min(chars.length, share + extra);
    extra -= Math.max(0, length - share);
    return chars.slice(0, length).join("").trimEnd();
  }).reverse();
}

export async function readConversation(timeline: Timeline, signal: AbortSignal) {
  const messages = new Map<number, string>();
  let cursor: Page["startCursor"] = null;
  while (!signal.aborted) {
    const page = await timeline.refetch({
      direction: cursor ? "before" : "tail",
      cursor: cursor ?? undefined,
      limit: PAGE_SIZE,
    });
    if (page.error || page.staleCursor) throw new Error("Timeline could not be read");
    for (let index = page.entries.length - 1; index >= 0; index--) {
      const { item, seqStart } = page.entries[index];
      if (item.type !== "user_message") continue;
      const text = item.text.trim();
      if (!text || ACKNOWLEDGMENT.test(text)) continue;
      messages.set(seqStart, text);
      if (messages.size === MAX_MESSAGES) break;
    }
    if (messages.size === MAX_MESSAGES || !page.hasOlder || !page.startCursor) break;
    if (cursor && page.startCursor.seq >= cursor.seq) break;
    cursor = page.startCursor;
  }
  return conversationExcerpt([...messages.values()]);
}
