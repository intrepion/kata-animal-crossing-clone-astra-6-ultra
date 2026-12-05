import { expect, test, vi } from "vitest";
import { chime, setAmbient } from "../src/audio";

test("the ambient tune starts immediately, advances once per tick, and stops when muted", () => {
  const resume = vi.fn();
  const frequencies: number[] = [];
  const create = vi.fn();
  vi.useFakeTimers();
  vi.stubGlobal("AudioContext", class {
    state = "suspended";
    currentTime = 1;
    destination = {};
    constructor() { create(); }
    async resume() { resume(); this.state = "running"; }
    createOscillator() {
      const frequency = { value: 0 };
      return { frequency, connect() {}, start() { frequencies.push(frequency.value); }, stop() {} };
    }
    createGain() {
      return {
        gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
      };
    }
  });
  try {
    setAmbient(false);
    expect(create).not.toHaveBeenCalled();
    setAmbient(true);
    expect(frequencies).toEqual([261.63]);
    vi.advanceTimersByTime(2200);
    expect(frequencies).toEqual([261.63, 392]);
    setAmbient(true);
    vi.advanceTimersByTime(2200);
    expect(frequencies).toEqual([261.63, 392, 261.63, 392]);
    setAmbient(false);
    vi.advanceTimersByTime(4400);
    expect(frequencies).toHaveLength(4);
    chime();
    expect(frequencies.slice(-3)).toEqual([523.25, 659.25, 783.99]);
    expect(resume).toHaveBeenCalledOnce();
  } finally {
    setAmbient(false);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
