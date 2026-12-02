import json
from collections import Counter
p = r"C:\Users\navi\.grok\sessions\c%3A%5Cwork-area%5Cpersonal%5Crepos%5Cjira-dashboard\01a22d84-697e-7333-98cf-0035e2ba3f05\updates.jsonl"
kinds = Counter()
texts = []
with open(p, "r", encoding="utf-8", errors="replace") as f:
    for i, line in enumerate(f, 1):
        rec = json.loads(line)
        upd = (rec.get("params") or {}).get("update") or {}
        kind = upd.get("sessionUpdate")
        kinds[kind] += 1
        content = upd.get("content")
        text = ""
        if isinstance(content, dict):
            text = content.get("text") or ""
        elif isinstance(content, str):
            text = content
        if kind in ("user_message_chunk", "agent_message_chunk") and text.strip():
            texts.append((kind, i, text))
print(kinds)
print("---MESSAGES", len(texts))
buf_kind = None
buf = []
def flush():
    global buf
    if buf:
        t = "".join(buf)
        print("\n====", buf_kind, "chars", len(t))
        print(t[:4000])
        if len(t) > 4000:
            print("\n...[tail]...\n")
            print(t[-2000:])
    buf = []
for kind, i, text in texts:
    if kind != buf_kind:
        flush()
        buf_kind = kind
    buf.append(text)
flush()
