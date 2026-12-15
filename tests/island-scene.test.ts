// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { Ray, Raycaster, Vector3, type Object3D, type OrthographicCamera, type Scene } from "three";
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
    // A six-bed dormitory has enough floor for the occupants, but not for a seventh bed.
    room.sync([-2.2, 0, 2.2].flatMap((x, column) => [-1.85, .95].map((z, row) => ({
      id: `dorm-${column}-${row}`, kind: "bed" as const, x, z, rotation: 0,
    }))), 0);
    expect(room.getPlacement("bed", { x: 0, z: 2.8 })).toBeNull();
  } finally {
    room.dispose();
  }
  expect(room.group.getObjectByName("rug (piece-7)")).toBeUndefined();
});

test("island scene releases movement on blur and preserves outdoor position across home visits", () => {
  boundary.render.mockClear();
  boundary.dispose.mockClear();
  boundary.resize.mockClear();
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
    scene.interact();
    expect(onInteract).not.toHaveBeenCalled();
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

    scene.setPlayer(PLAYER_START);
    const grass = scene.getDecorationPosition();
    expect(grass).not.toBeNull();
    expect(Math.hypot(grass!.x - PLAYER_START.x, grass!.z - PLAYER_START.z)).toBeGreaterThan(1);
    const lawnDecor = { id: "bench", kind: "bench" as const, ...grass! };
    scene.sync({ ...snap, decorations: [lawnDecor] });
    const alternative = scene.getDecorationPosition();
    expect(alternative).not.toBeNull();
    expect(Math.hypot(alternative!.x - lawnDecor.x, alternative!.z - lawnDecor.z)).toBeGreaterThanOrEqual(2);
    scene.setPlayer({ x: 80, z: 80 });
    expect(scene.getDecorationPosition()).toBeNull();
    scene.setPlayer(PLAYER_START);

    hits.mockReturnValue([]);
    const floor = vi.spyOn(Ray.prototype, "intersectPlane");
    floor.mockImplementation((_plane, point) => point.set(1.2, 0, 4.2));
    pointer("pointerdown");
    pointer("pointerup");
    step(20);
    expect(scene.getPlayerPosition().x).toBeGreaterThan(PLAYER_START.x);
    floor.mockReturnValue(null);
    const beforeMiss = scene.getPlayerPosition();
    pointer("pointerup");
    step(5);
    expect(scene.getPlayerPosition()).toEqual(beforeMiss);

    const home = { ...snap, location: "home" as const, room: [
      { id: "oak", kind: "chair" as const, x: 1, z: -1, rotation: 1 },
      { id: "bed", kind: "bed" as const, x: -2, z: -1, rotation: 0 },
    ] };
    scene.sync(home);
    const insideStart = scene.getPlayerPosition();
    scene.setWaypoint(100, -100);
    step(15);
    expect(scene.getPlayerPosition().z).toBeLessThan(insideStart.z);
    scene.sync(snap);
    scene.sync(home);
    step(1);
    const chair = findObject((object) => object.userData.furnitureId === "oak");
    hits.mockReturnValue(hit(chair));
    pointer("pointermove");
    expect(canvas.style.cursor).toBe("pointer");
    pointer("pointerdown");
    pointer("pointerup");
    expect(onFurnitureSelect).toHaveBeenCalledWith("oak");
    hits.mockReturnValue([]);
    floor.mockImplementation((_plane, point) => point.set(0, 0, 3.1));
    pointer("pointerdown");
    pointer("pointerup");
    step(30);
    expect(onExitHome).toHaveBeenCalledOnce();

    scene.visit("bed");
    step(60);
    expect(onInteract).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "bed" }));
    scene.visit("home-exit");
    step(70);
    expect(onExitHome).toHaveBeenCalledTimes(2);

    const shop = WORLD_ENTITIES.find((entity) => entity.id === "shop")!;
    scene.setPlayer({ x: shop.x + 1, z: shop.z + 3 });
    scene.visit(shop.id);
    expect(scene.getPlayerPosition()).not.toEqual({ x: shop.x + 1, z: shop.z + 3 });
    scene.sync({ ...home, homeLevel: 1 });
    expect(boundary.resize).toHaveBeenCalledWith(800, 600, false);
    scene.sync(snap);
    step(60);
    expect(onInteract).toHaveBeenLastCalledWith(expect.objectContaining({ id: shop.id }));

    const shell = WORLD_ENTITIES.find((entry) => entry.id === "shell-1")!;
    scene.setPlayer({ x: shell.x, z: shell.z });
    step(1);
    onInteract.mockClear();
    input("e", "keydown", true);
    expect(onInteract).not.toHaveBeenCalled();
    input(" ");
    expect(onInteract).toHaveBeenLastCalledWith(expect.objectContaining({ id: shell.id }));
    scene.sync({ ...snap, timeOfDay: "night", decorations: [
      { id: "lantern", kind: "lantern", x: -2, z: 1 },
      { id: "bench", kind: "bench", x: 2, z: 1 },
    ] });
    step(4);
    scene.sync({ ...snap, timeOfDay: "night", decorations: [
      { id: "lantern", kind: "lantern", x: -2, z: 1 },
      { id: "bench", kind: "bench", x: 2, z: 1 },
    ] });
    scene.sync(snap);
    scene.setPlayer(PLAYER_START);
    step(1);
    const butterflyMesh = findObject((object) => object.userData.entityId === butterfly.id);
    hits.mockReturnValue(hit(butterflyMesh));
    scene.setPlayer({ x: butterfly.x, z: butterfly.z + 3 });
    onInteract.mockClear();
    pointer("pointerdown");
    pointer("pointerup");
    expect(onInteract).not.toHaveBeenCalled();
    step(36);
    expect(onInteract).toHaveBeenLastCalledWith(expect.objectContaining({ id: butterfly.id }));
    hits.mockReturnValue(hit(butterflyMesh));
    scene.sync({ ...snap, gathered: [butterfly.id] });
    pointer("pointermove");
    expect(canvas.style.cursor).toBe("default");
    hits.mockReturnValue([]);

    const shortRoute = { x: 2.2, z: 4.2 };
    scene.sync(snap);
    scene.setPlayer(PLAYER_START);
    scene.setWaypoint(shortRoute.x, shortRoute.z);
    scene.sync({ ...snap, decorations: [
      { id: "late-lantern", kind: "lantern", x: PLAYER_START.x + .47, z: PLAYER_START.z },
    ] });
    step(1);
    const aroundLantern = scene.getPlayerPosition();
    expect(aroundLantern.x).toBeGreaterThan(PLAYER_START.x);
    expect(aroundLantern.z).not.toBeCloseTo(PLAYER_START.z);
    expect(Math.hypot(aroundLantern.x - (PLAYER_START.x + .47), aroundLantern.z - PLAYER_START.z)).toBeGreaterThanOrEqual(.42);
    scene.sync(snap);
    step(20);
    expect(scene.getPlayerPosition().x).toBeCloseTo(shortRoute.x, 0);
    scene.setWaypoint(100, 70);
    step(4);
    expect(scene.getPlayerPosition().x).toBeGreaterThan(shortRoute.x - .5);
    // A later yard edit can block the exact route an NPC is already walking.
    const maple = findObject((object) => object.userData.entityId === "mabel");
    scene.setPlayer({ x: -7, z: -2 });
    let previous = maple.position.clone();
    let delta = new Vector3();
    for (let i = 0; i < 120 && delta.lengthSq() < .0001; i++) {
      previous = maple.position.clone();
      step(1);
      delta.set(maple.position.x - previous.x, 0, maple.position.z - previous.z);
    }
    expect(delta.length()).toBeGreaterThan(.01);
    const beforeFence = maple.position.clone();
    const fence = beforeFence.clone().addScaledVector(delta.normalize(), .43);
    scene.sync({ ...snap, decorations: [{ id: "npc-lantern", kind: "lantern", x: fence.x, z: fence.z }] });
    step(1);
    expect(maple.position.x).toBe(beforeFence.x);
    expect(maple.position.z).toBe(beforeFence.z);
    scene.sync(snap);
    scene.setPlayer({ x: 6.85, z: -3.45 });
    const bridgeFrom = scene.getPlayerPosition();
    input("ArrowLeft");
    step(2);
    input("ArrowLeft", "keyup");
    expect(scene.getPlayerPosition().x).toBeLessThan(bridgeFrom.x);
    input("ArrowRight");
    step(2);
    input("ArrowRight", "keyup");
    expect(scene.getPlayerPosition().x).toBeCloseTo(bridgeFrom.x, 1);
    input("ArrowDown");
    step(2);
    input("ArrowDown", "keyup");
    expect(scene.getPlayerPosition().z).toBeGreaterThan(bridgeFrom.z);
  } finally {
    scene.destroy();
    surface.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
  expect(boundary.dispose).toHaveBeenCalledOnce();
  const renders = boundary.render.mock.calls.length;
  step(1); // Even a frame already queued by the browser must never draw after disposal.
  expect(boundary.render).toHaveBeenCalledTimes(renders);
  expect(surface.querySelector("canvas")).toBeNull();
});
