// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { Raycaster, Vector3, type Object3D, type OrthographicCamera, type Scene } from "three";
import { HomeInterior } from "../src/game/interior";
import { IslandScene } from "../src/game/scene";
import type { FurnitureKind, SceneSnapshot } from "../src/game/types";
import { PLAYER_START, WORLD_ENTITIES } from "../src/game/world";

const boundary = vi.hoisted(() => ({
  render: vi.fn<(scene: Scene, camera: OrthographicCamera) => void>(),
  resize: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock("three", async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  WebGLRenderer: class {
    domElement = document.createElement("canvas");
    shadowMap = {};
    setSize = boundary.resize;
    setPixelRatio() {}
    render = boundary.render;
    dispose = boundary.dispose;
  },
  Clock: class { getDelta() { return 0.04; } },
}));

const homePieces: FurnitureKind[] = ["bed", "table", "chair", "plant", "radio", "lamp", "bookshelf", "rug"];

test("the cottage builds each furnishing, changes footprint on upgrade, and preserves rug access", () => {
  const room = new HomeInterior();
  try {
    expect(room.collides(4.35, 0)).toBe(true);
    const placements = homePieces.map((kind, index) => ({
      id: "piece-" + index, kind, x: -2 + index % 4 * 1.25,
      z: index < 4 ? -2.3 : 1.4, rotation: index % 4,
    }));
    room.sync(placements, 1);
    for (const p of placements) {
      const mesh = room.group.getObjectByName(p.kind + " (" + p.id + ")");
      expect(mesh?.userData.furnitureId).toBe(p.id);
      expect(mesh?.rotation.y).toBeCloseTo(p.rotation * Math.PI / 2);
    }
    expect(room.collides(-2, -2.3)).toBe(true);
    const rug = placements.at(-1)!;
    expect(room.collides(rug.x, rug.z)).toBe(false);
    expect(room.collides(4.35, 0)).toBe(false);
    const spot = room.getPlacement("chair", { x: 0, z: 2 });
    expect(spot).not.toBeNull();
    expect(room.collides(spot!.x, spot!.z)).toBe(false);
    const original = room.group.getObjectByName("bed (piece-0)");
    room.sync(placements, 1);
    expect(room.group.getObjectByName("bed (piece-0)")).toBe(original);
    room.sync([rug], 0);
    expect(room.group.getObjectByName("bed (piece-0)")).toBeUndefined();
  } finally {
    room.dispose();
  }
  expect(room.group.getObjectByName("rug (piece-7)")).toBeUndefined();
});

test("island scene releases movement on blur and preserves outdoor position across home visits", () => {
  const surface = document.createElement("div");
  Object.defineProperties(surface, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
  document.body.appendChild(surface);
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frame = callback; return 1; });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect() {}, fillText() {},
  } as unknown as CanvasRenderingContext2D);
  const onNear = vi.fn(), onInteract = vi.fn(), onMove = vi.fn(), onReady = vi.fn();
  const onFurnitureSelect = vi.fn(), onExitHome = vi.fn();
  const scene = new IslandScene(surface, { onNear, onMove, onInteract, onReady, onFurnitureSelect, onExitHome });
  const step = (count: number) => { for (let i = 0; i < count; i++) frame?.(i * 40); };
  const snap: SceneSnapshot = { gathered: [], decorations: [], tool: "hand", timeOfDay: "day", paused: false };
  const input = (key: string, type = "keydown", repeat = false) =>
    window.dispatchEvent(new KeyboardEvent(type, { key, repeat, cancelable: true }));
  try {
    expect(onReady).toHaveBeenCalledOnce();
    expect(surface.querySelector("canvas")?.getAttribute("aria-label")).toContain("WASD");
    expect(boundary.resize).toHaveBeenCalledWith(800, 600, false);
    scene.setCamera("close");
    const start = scene.getPlayerPosition();
    expect(start).toEqual(PLAYER_START);
    input("w"); step(4);
    expect(scene.getPlayerPosition().z).toBeLessThan(start.z);
    window.dispatchEvent(new Event("blur"));
    const afterBlur = scene.getPlayerPosition();
    step(4);
    expect(scene.getPlayerPosition()).toEqual(afterBlur);
    scene.sync({ ...snap, paused: true });
    expect(input("s")).toBe(true);
    step(8);
    expect(scene.getPlayerPosition()).toEqual(afterBlur);
    scene.sync(snap);
    const flower = { id: "flower-1", kind: "flowers" as const, x: 2.5, z: 3 };
    scene.sync({ ...snap, decorations: [flower], gathered: ["peach-1", "fish-1"], timeOfDay: "sunset", tool: "rod" });
    scene.sync({ ...snap, timeOfDay: "night", tool: "net" });
    scene.sync({ ...snap, timeOfDay: "day", tool: "shovel" });

    const tree = WORLD_ENTITIES.find((entity) => entity.id === "peach-1")!;
    scene.setPlayer({ x: tree.x, z: tree.z + 1 });
    const outside = scene.getPlayerPosition();
    scene.interact();
    expect(onInteract).toHaveBeenLastCalledWith(expect.objectContaining({ id: tree.id }));
    scene.playAction("shake", tree);
    step(20);
    scene.sync({ ...snap, location: "home", homeLevel: 1 });
    expect(scene.getPlayerPosition()).not.toEqual(outside);
    expect(scene.getDecorationPosition()).toBeNull();
    expect(scene.getFurniturePosition("chair")).not.toBeNull();
    scene.setWaypoint(500, -500);
    step(15);
    expect(Math.abs(scene.getPlayerPosition().x)).toBeLessThan(5);
    scene.sync(snap);
    expect(scene.getPlayerPosition()).toEqual(outside);
    expect(scene.getFurniturePosition("chair")).toBeNull();
    scene.setCamera("wide");
    step(3);
    const fish = WORLD_ENTITIES.find((entity) => entity.id === "fish-1")!;
    const butterfly = WORLD_ENTITIES.find((entity) => entity.id === "butterfly-1")!;
    const heldCatch = () => {
      let held = false;
      boundary.render.mock.calls.at(-1)![0].traverse((object) => {
        if (object.userData.held) held = true;
      });
      return held;
    };
    scene.playAction("cast", fish);
    step(30);
    scene.playAction("bite", fish);
    step(4);
    scene.playAction("catch", fish);
    step(2);
    expect(heldCatch()).toBe(true);
    scene.playAction("net", butterfly);
    step(25);
    expect(heldCatch()).toBe(false);
    scene.playAction("catch", butterfly);
    step(2);
    expect(heldCatch()).toBe(true);
    scene.playAction("dig");
    step(30);
    expect(heldCatch()).toBe(false);
    scene.playAction("cast");
    step(4);
    scene.sync({ ...snap, paused: true });
    scene.sync(snap);
    scene.playAction("pickup", tree);
    step(30);

    scene.setPlayer({ x: Number.NaN, z: Number.NaN });
    expect(scene.getPlayerPosition()).toEqual(PLAYER_START);
    scene.setWaypoint(Number.NaN, 0);
    scene.visit("unlisted");
    const oldMoveCalls = onMove.mock.calls.length;
    scene.setWaypoint(1, 4);
    step(20);
    expect(onMove.mock.calls.length).toBeGreaterThan(oldMoveCalls);
    expect(boundary.render).toHaveBeenCalled();

    const canvas = surface.querySelector("canvas")!;
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, top: 0, left: 0, bottom: 600, right: 800,
      width: 800, height: 600, toJSON() { return {}; },
    });
    const pointer = (type: string, x = 400, button = 0) => canvas.dispatchEvent(
      new MouseEvent(type, { clientX: x, clientY: 300, button, bubbles: true }),
    );
    const renderScene = boundary.render.mock.calls.at(-1)![0];
    const hit = (object: Object3D) => [{ object, distance: 1, point: new Vector3() }];
    const hits = vi.spyOn(Raycaster.prototype, "intersectObjects").mockReturnValue([]);
    const findObject = (test: (object: Object3D) => boolean) => {
      let found: Object3D | undefined;
      renderScene.traverse((object) => { if (!found && test(object)) found = object; });
      return found!;
    };
    pointer("pointermove");
    expect(canvas.style.cursor).toBe("default");
    const treeMesh = findObject((object) => object.userData.entityId === tree.id);
    expect(treeMesh).toBeTruthy();
    hits.mockReturnValue(hit(treeMesh));
    pointer("pointermove");
    expect(canvas.style.cursor).toBe("pointer");
    scene.setPlayer({ x: tree.x, z: tree.z + 1 });
    onInteract.mockClear();
    pointer("pointerdown");
    pointer("pointerup", 414);
    pointer("pointerup", 400, 2);
    expect(onInteract).not.toHaveBeenCalled();
    pointer("pointerup");
    step(6);
    expect(onInteract).toHaveBeenLastCalledWith(expect.objectContaining({ id: tree.id }));

    scene.sync({ ...snap, location: "home", room: [{ id: "oak", kind: "chair", x: 1, z: -1, rotation: 1 }] });
    step(1);
    const chair = findObject((object) => object.userData.furnitureId === "oak");
    hits.mockReturnValue(hit(chair));
    pointer("pointermove");
    expect(canvas.style.cursor).toBe("pointer");
    pointer("pointerdown");
    pointer("pointerup");
    expect(onFurnitureSelect).toHaveBeenCalledWith("oak");
    hits.mockReturnValue([]);
    scene.visit("home-exit");
    step(30);
    expect(onExitHome).toHaveBeenCalledOnce();
  } finally {
    scene.destroy();
    surface.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
  expect(boundary.dispose).toHaveBeenCalledOnce();
  expect(surface.querySelector("canvas")).toBeNull();
});
