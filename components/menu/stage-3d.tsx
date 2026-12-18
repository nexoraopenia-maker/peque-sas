"use client";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { burgerLayers, doughOf, pizzaItems, sizeScaleOf, type VisualChoice } from "@/lib/menu/composition";
import { buildModel } from "./three/models";
import { createRenderer, createScene, shadowFloor } from "./three/scene";

/**
 * Vista 3D del plato (hamburguesa y pizza): geometría sencilla propia de PequesSaaS que se gira y acerca, y que cambia con cada elección. Se descarga solo cuando
 * el cliente pide «3D» (arrastra `three` consigo);
 * si algo falla —sin WebGL, contexto perdido— avisa con `onFail` y la pantalla vuelve a la vista 2.5D sin interrumpir el pedido.
 * Son modelos generados por código para mostrar la composición: NO son fotografías ni escaneos del plato real.
 */
type Props = { template: "BURGER" | "PIZZA"; choices: VisualChoice[]; label: string; onFail: () => void };
type Scene3D = { dish: THREE.Group; cache: Map<string, THREE.Group>; controls: OrbitControls };

function disposeTree(root: THREE.Object3D): void {
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry.dispose();
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) material.dispose();
  });
}

/** Modelos ya construidos (no se rehace la geometría en cada toque): se devuelve una copia lista para colocar. */
function model(cache: Map<string, THREE.Group>, key: string, variant?: "top" | "bottom"): THREE.Group | null {
  const id = `${key}:${variant ?? ""}`;
  let found = cache.get(id);
  if (!found) {
    const built = buildModel(key, variant);
    if (!built) return null;
    cache.set(id, (found = built));
  }
  return found.clone();
}

function compose(scene: Scene3D, template: "BURGER" | "PIZZA", choices: VisualChoice[]): void {
  const { dish, cache } = scene;
  dish.clear();
  const size = sizeScaleOf(choices);
  if (template === "BURGER") {
    const { layers, height } = burgerLayers(choices);
    for (const layer of layers) {
      const variant = layer.key === "bun-top" ? "top" : layer.key === "bun-bottom" ? "bottom" : undefined;
      const object = model(cache, layer.sprite.replace(/-(top|bottom)$/, ""), variant);
      if (!object) continue;
      const holder = new THREE.Group();
      holder.add(object);
      holder.position.y = layer.y;
      dish.add(holder);
    }
    dish.scale.setScalar(size);
    dish.position.y = (-height / 2) * size;
    return;
  }
  const dough = model(cache, doughOf(choices));
  if (dough) dish.add(dough);
  let level = 0.145;
  for (const item of pizzaItems(choices)) {
    const object = model(cache, item.preset);
    if (!object) continue;
    if (item.kind === "cover") {
      if (item.half) {
        // media pizza: se recorta la cubierta por el eje central
        const plane = new THREE.Plane(new THREE.Vector3(item.half === "LEFT" ? -1 : 1, 0, 0), 0);
        object.traverse((node) => {
          if (!(node instanceof THREE.Mesh)) return;
          const material = (node.material as THREE.Material).clone();
          material.clippingPlanes = [plane];
          node.material = material;
        });
      }
    } else {
      level += 0.00035;
      object.position.set(item.x, level, item.z);
      object.rotation.y = -item.rotation;
      object.scale.setScalar(item.scale);
    }
    dish.add(object);
  }
  dish.scale.setScalar(size);
  dish.position.y = -0.1 * size;
}

/** Botones de zoom, para quien no puede pellizcar la pantalla. */
function zoomBy(controls: OrbitControls, factor: number): void {
  const camera = controls.object;
  const offset = camera.position.clone().sub(controls.target);
  offset.setLength(THREE.MathUtils.clamp(offset.length() * factor, controls.minDistance, controls.maxDistance));
  camera.position.copy(controls.target).add(offset);
  controls.autoRotate = false;
}

export default function Stage3D({ template, choices, label, onFail }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene3D | null>(null);
  const fail = useRef(onFail);
  useEffect(() => { fail.current = onFail; }, [onFail]);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = createRenderer(); } catch { fail.current(); return; }
    renderer.localClippingEnabled = true;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));       // más de 2x no se nota y calienta el teléfono
    const canvas = renderer.domElement;
    canvas.style.cssText = "width:100%;height:100%;touch-action:none";
    canvas.setAttribute("aria-hidden", "true");
    container.appendChild(canvas);

    const stage = createScene(renderer);
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
    const pizza = template === "PIZZA";
    camera.position.set(0, pizza ? 4.6 : 2.1, pizza ? 4.4 : 5.4);
    const controls = new OrbitControls(camera, canvas);
    controls.enablePan = false; controls.enableDamping = true; controls.minDistance = 3.2; controls.maxDistance = 9; controls.maxPolarAngle = Math.PI * 0.52;
    controls.autoRotate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    controls.autoRotateSpeed = 1.4;
    controls.addEventListener("start", () => { controls.autoRotate = false; });

    const dish = new THREE.Group();
    stage.add(dish, shadowFloor(template === "BURGER" ? -0.95 : -0.12));
    scene.current = { dish, cache: new Map(), controls };

    const resize = () => {
      const { clientWidth: width, clientHeight: height } = container;
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    const lost = (event: Event) => { event.preventDefault(); fail.current(); };
    canvas.addEventListener("webglcontextlost", lost);
    renderer.setAnimationLoop(() => { controls.update(); renderer.render(stage, camera); });

    return () => {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      canvas.removeEventListener("webglcontextlost", lost);
      controls.dispose();
      const built = scene.current;
      if (built) for (const cached of built.cache.values()) disposeTree(cached);
      disposeTree(dish);
      stage.environment?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      scene.current = null;
    };
  }, [template]);

  useEffect(() => { if (scene.current) compose(scene.current, template, choices); }, [template, choices]);

  return (
    <div className="relative aspect-square w-full" data-testid="stage-3d">
      <div ref={host} role="img" aria-label={label} className="absolute inset-0 cursor-grab active:cursor-grabbing" />
      <div className="absolute right-2 bottom-2 flex gap-1">
        {([["Alejar", "−", 1.2], ["Acercar", "+", 0.83]] as const).map(([name, sign, factor]) => (
          <button key={name} type="button" aria-label={name} onClick={() => { if (scene.current) zoomBy(scene.current.controls, factor); }} className="size-11 rounded-full bg-white/10 text-xl font-bold text-white backdrop-blur">{sign}</button>
        ))}
      </div>
    </div>
  );
}
