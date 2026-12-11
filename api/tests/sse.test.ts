import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Response } from "express";
import { EventStream } from "../src/common/utils/sse.js";
test("SSE waits for drain, escapes data, cancels a blocked write on close and removes listeners", async () => {
  const res = Object.assign(new EventEmitter(), {
    frames: [] as string[],
    destroyed: false,
    writableEnded: false,
    write(s: string) {
      this.frames.push(s);
      return false;
    },
    end() {
      this.writableEnded = true;
    },
  });
  const s = new EventStream(res as unknown as Response);
  let sent = false;
  const first = s.send("answer", { content: "one\n\nevent: fake" }).then(() => {
    sent = true;
  });
  await Promise.resolve();
  assert.equal(sent, false);
  res.emit("drain");
  await first;
  assert.equal(
    res.frames[0],
    'event: answer\ndata: {"content":"one\\n\\nevent: fake"}\n\n',
  );
  const blocked = s.send("done", {});
  res.destroyed = true;
  res.emit("close");
  await assert.rejects(blocked);
  await assert.rejects(s.send("done", {}));
  assert.equal(res.frames.length, 2);
  s.end();
  assert.equal(res.listenerCount("error"), 0);
  assert.equal(res.listenerCount("drain"), 0);
});
