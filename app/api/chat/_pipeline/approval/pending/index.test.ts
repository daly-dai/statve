import { afterEach, describe, expect, it, vi } from "vitest";
import { toolApprovals } from "@/lib/toolApproval";
import type { ToolCallContent } from "@/lib/types";
import type { StreamFrame } from "../../frames";
import { askUserApproval } from "./index";

function makeCall(id: string): ToolCallContent {
  return { type: "toolCall", id, name: "write_file", arguments: { path: "a" } };
}

afterEach(() => {
  vi.useRealTimers();
  toolApprovals.clear();
});

describe("askUserApproval —— 挂起、超时、用户决定与取消", () => {
  it("挂起时发确认帧并登记；用户决定后清理，定时器不再触发", async () => {
    vi.useFakeTimers();
    const frames: StreamFrame[] = [];
    const call = makeCall("pending-normal");
    let grantCount = 0;

    const promise = askUserApproval({
      call,
      sessionId: "s1",
      send: (frame) => frames.push(frame),
      grant: () => {
        grantCount++;
      },
      timeoutMs: 100,
    });

    expect(frames).toEqual([
      {
        type: "tool_permission_request",
        toolCallId: "pending-normal",
        toolName: "write_file",
        args: { path: "a" },
      },
    ]);
    expect(toolApprovals.has("pending-normal")).toBe(true);
    expect(toolApprovals.get("pending-normal")?.toolName).toBe("write_file");
    expect(toolApprovals.get("pending-normal")?.sessionId).toBe("s1");
    expect(toolApprovals.get("pending-normal")?.allowForSession).toBe(true);

    toolApprovals.get("pending-normal")?.grant?.();
    toolApprovals.get("pending-normal")?.resolve("approved");
    await expect(promise).resolves.toBe("approved");
    expect(grantCount).toBe(1);
    expect(toolApprovals.has("pending-normal")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("没人回应：超时自动拒绝并清理挂起表", async () => {
    vi.useFakeTimers();
    const call = makeCall("pending-timeout");
    const promise = askUserApproval({
      call,
      sessionId: "s1",
      send: () => undefined,
      timeoutMs: 100,
    });

    expect(toolApprovals.has("pending-timeout")).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    await expect(promise).resolves.toBe("timeout");
    expect(toolApprovals.has("pending-timeout")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("run 级取消：清挂起表、清定时器、移除取消监听，结果为 denied", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const removeListener = vi.spyOn(controller.signal, "removeEventListener");
    const send = vi.fn();
    const call = makeCall("pending-abort");

    const promise = askUserApproval({
      call,
      sessionId: "s1",
      send,
      signal: controller.signal,
      timeoutMs: 100,
    });

    expect(send).toHaveBeenCalledTimes(1);
    expect(toolApprovals.has("pending-abort")).toBe(true);
    expect(vi.getTimerCount()).toBe(1);

    controller.abort();
    await expect(promise).resolves.toBe("denied");
    expect(toolApprovals.has("pending-abort")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(removeListener).toHaveBeenCalledWith("abort", expect.any(Function));

    // 取消之后，那个已经失效的定时器不能再触发任何事
    await vi.advanceTimersByTimeAsync(1000);
    expect(toolApprovals.size).toBe(0);
  });

  it("进入挂起前已经取消：不发帧、不登记、不装定时器", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    controller.abort();
    const send = vi.fn();

    const outcome = await askUserApproval({
      call: makeCall("pending-already-aborted"),
      sessionId: "s1",
      send,
      signal: controller.signal,
      timeoutMs: 100,
    });

    expect(outcome).toBe("denied");
    expect(send).not.toHaveBeenCalled();
    expect(toolApprovals.has("pending-already-aborted")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("danger 卡：allowForSession 为 false（越界只能按一次）", async () => {
    vi.useFakeTimers();
    const promise = askUserApproval({
      call: makeCall("pending-danger"),
      sessionId: "s1",
      send: () => undefined,
      danger: { kind: "outside-workspace", targets: ["C:\\outside.txt"] },
      timeoutMs: 100,
    });
    const pending = toolApprovals.get("pending-danger");
    expect(pending?.allowForSession).toBe(false);
    expect(pending?.sessionId).toBe("s1");
    pending?.resolve("denied");
    await expect(promise).resolves.toBe("denied");
  });
});
