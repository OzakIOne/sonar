import { afterEach, describe, expect, test, vi } from "vitest";
import { AUDIO_STALL_TIMEOUT_MS, createConnectivity } from "./connectivity.ts";

class FakeWindow {
  private readonly handlers = new Map<string, Set<EventListenerOrEventListenerObject>>();

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    let group = this.handlers.get(type);
    if (group === undefined) {
      group = new Set();
      this.handlers.set(type, group);
    }
    group.add(listener);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    this.handlers.get(type)?.delete(listener);
  }

  emit(type: string): void {
    for (const listener of this.handlers.get(type) ?? []) {
      if (typeof listener === "function") listener(new Event(type));
      else listener.handleEvent(new Event(type));
    }
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createConnectivity", () => {
  test("tracks offline and online window events and increments epoch on each transition", () => {
    const win = new FakeWindow();
    const monitor = createConnectivity({ window: win, navigator: { onLine: true } });

    expect(monitor.online()).toBe(true);
    expect(monitor.epoch()).toBe(1);

    win.emit("offline");
    expect(monitor.online()).toBe(false);
    expect(monitor.epoch()).toBe(2);

    win.emit("online");
    expect(monitor.online()).toBe(true);
    expect(monitor.epoch()).toBe(3);

    monitor.dispose();
  });

  test("marks offline after 3 s audio stall even when navigator.onLine stays true (captive portal)", () => {
    vi.useFakeTimers();
    const win = new FakeWindow();
    const monitor = createConnectivity({
      window: win,
      navigator: { onLine: true },
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });

    monitor.reportAudioStallStart();
    vi.advanceTimersByTime(AUDIO_STALL_TIMEOUT_MS - 1);
    expect(monitor.online()).toBe(true);

    vi.advanceTimersByTime(1);
    expect(monitor.online()).toBe(false);
    expect(monitor.state().reason).toBe("audio");
    expect(monitor.epoch()).toBe(2);

    monitor.reportAudioProgress();
    expect(monitor.online()).toBe(true);
    expect(monitor.epoch()).toBe(3);

    monitor.dispose();
  });

  test("cancels stall timer when audio progress arrives before 3 s", () => {
    vi.useFakeTimers();
    const win = new FakeWindow();
    const monitor = createConnectivity({
      window: win,
      navigator: { onLine: true },
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });

    monitor.reportAudioStallStart();
    vi.advanceTimersByTime(1500);
    monitor.reportAudioProgress();
    vi.advanceTimersByTime(5000);

    expect(monitor.online()).toBe(true);
    expect(monitor.epoch()).toBe(1);

    monitor.dispose();
  });

  test("marks offline immediately on audio error even when navigator.onLine is true", () => {
    const win = new FakeWindow();
    const monitor = createConnectivity({ window: win, navigator: { onLine: true } });

    monitor.reportAudioError();
    expect(monitor.online()).toBe(false);
    expect(monitor.state().reason).toBe("audio");

    monitor.dispose();
  });
});
