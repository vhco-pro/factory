// A receipt is observed only in a native user message, never in an assistant or tool echo.
export function nativeReceiptObserved(line: string, marker: string, reply: string) {
  if (!line.includes(marker)) return false;
  try {
    const { type, payload } = JSON.parse(line);
    const text = type === "event_msg" && payload.type === "user_message" ? payload.message :
      type === "response_item" && payload.type === "message" && payload.role === "user" && Array.isArray(payload.content) ?
        payload.content.map((part: { text?: string }) => part.text ?? "").join("\n") : undefined;
    return typeof text === "string" && text.split("\n").includes(marker) && text.startsWith(reply + "\n");
  } catch { return false; }
}
