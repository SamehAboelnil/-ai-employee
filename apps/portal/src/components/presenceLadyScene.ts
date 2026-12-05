import * as THREE from "three";
import type { PresenceState } from "@/lib/api";

/** Cool-mist palette — AE-66 tokens (no purple). */
const SKIN = 0xe0b090;
const SKIN_SHADOW = 0xc99272;
const HAIR = 0x2f2622;
const BLOUSE = 0x1f5f8b;
const BLOUSE_DEEP = 0x164a6d;
const INK = 0x152033;
const DESK = 0x5a5360;
const WALL = 0xe8eef4;
const SCREEN_ON = 0xb9d2e4;
const SCREEN_PAUSE = 0xd4c9b4;

type SceneHandles = {
  dispose: () => void;
  setState: (state: PresenceState) => void;
  setReducedMotion: (reduced: boolean) => void;
};

function std(
  color: number,
  opts: { rough?: number; metal?: number } = {},
) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: opts.rough ?? 0.62,
    metalness: opts.metal ?? 0.04,
  });
}

/**
 * Cool-mist 3D lady employee at a desk (procedural, strip-scale).
 * Working = lean + typing; Idle = breath; Paused = still.
 */
export function mountPresenceLadyScene(
  canvas: HTMLCanvasElement,
  initialState: PresenceState,
): SceneHandles {
  const width = canvas.clientWidth || 240;
  const height = canvas.clientHeight || 128;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "low-power",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();

  // Front three-quarter — face + typing readable at strip scale
  const camera = new THREE.PerspectiveCamera(30, width / height, 0.1, 40);
  camera.position.set(1.55, 1.45, 2.85);
  camera.lookAt(-0.05, 0.95, 0);

  scene.add(new THREE.AmbientLight(0xf3f6f9, 0.55));
  const key = new THREE.DirectionalLight(0xffffff, 1.15);
  key.position.set(2.8, 4.2, 3.2);
  key.castShadow = true;
  key.shadow.mapSize.set(512, 512);
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 12;
  key.shadow.camera.left = -3;
  key.shadow.camera.right = 3;
  key.shadow.camera.top = 3;
  key.shadow.camera.bottom = -2;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xd7e4f0, 0.55);
  fill.position.set(-3, 2, 1.5);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xcfe8de, 0.4);
  rim.position.set(-1, 2.5, -3);
  scene.add(rim);

  // Room
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(7, 3.4), std(WALL, { rough: 0.95 }));
  wall.position.set(0, 1.4, -1.5);
  wall.receiveShadow = true;
  scene.add(wall);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(7, 4),
    std(0xdfe5ec, { rough: 0.92 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0;
  floor.receiveShadow = true;
  scene.add(floor);

  const windowPane = new THREE.Mesh(
    new THREE.PlaneGeometry(1.05, 0.9),
    std(0xc5d8e8, { rough: 0.4 }),
  );
  windowPane.position.set(1.35, 1.65, -1.48);
  scene.add(windowPane);
  const mullionV = new THREE.Mesh(
    new THREE.BoxGeometry(0.03, 0.9, 0.02),
    std(0xb8c3d1, { rough: 0.7 }),
  );
  mullionV.position.copy(windowPane.position);
  mullionV.position.z += 0.02;
  scene.add(mullionV);
  const mullionH = new THREE.Mesh(
    new THREE.BoxGeometry(1.05, 0.03, 0.02),
    std(0xb8c3d1, { rough: 0.7 }),
  );
  mullionH.position.copy(windowPane.position);
  mullionH.position.z += 0.02;
  scene.add(mullionH);

  // Desk
  const desk = new THREE.Mesh(
    new THREE.BoxGeometry(2.5, 0.07, 1.05),
    std(DESK, { rough: 0.55 }),
  );
  desk.position.set(0.15, 0.72, 0.2);
  desk.castShadow = true;
  desk.receiveShadow = true;
  scene.add(desk);

  const deskLegGeo = new THREE.BoxGeometry(0.07, 0.7, 0.07);
  const deskLegMat = std(0x4a3c30, { rough: 0.7 });
  for (const [x, z] of [
    [-0.95, 0.55],
    [1.15, 0.55],
    [-0.95, -0.15],
    [1.15, -0.15],
  ] as const) {
    const leg = new THREE.Mesh(deskLegGeo, deskLegMat);
    leg.position.set(x, 0.35, z);
    scene.add(leg);
  }

  const keyboard = new THREE.Mesh(
    new THREE.BoxGeometry(0.58, 0.025, 0.22),
    std(INK, { rough: 0.45 }),
  );
  keyboard.position.set(0.02, 0.77, 0.38);
  scene.add(keyboard);

  const mug = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.045, 0.1, 12),
    std(0xd7e4f0, { rough: 0.5 }),
  );
  mug.position.set(0.85, 0.82, 0.35);
  scene.add(mug);

  // Monitor
  const monitor = new THREE.Group();
  monitor.position.set(0.78, 0.76, 0.0);
  monitor.rotation.y = -0.42;
  const bezel = new THREE.Mesh(
    new THREE.BoxGeometry(0.7, 0.5, 0.045),
    std(0x1a2330, { rough: 0.4 }),
  );
  bezel.position.y = 0.4;
  bezel.castShadow = true;
  monitor.add(bezel);
  const screenMat = std(SCREEN_ON, { rough: 0.28, metal: 0.12 });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.4), screenMat);
  screen.position.set(0, 0.4, 0.025);
  monitor.add(screen);
  // Soft UI lines on screen
  const lineMat = std(0x1f5f8b, { rough: 0.5 });
  for (let i = 0; i < 3; i++) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.38 - i * 0.08, 0.018), lineMat);
    line.position.set(-0.05, 0.48 - i * 0.08, 0.028);
    monitor.add(line);
  }
  const standNeck = new THREE.Mesh(
    new THREE.BoxGeometry(0.07, 0.2, 0.05),
    std(0x3a465c),
  );
  standNeck.position.y = 0.1;
  monitor.add(standNeck);
  const standBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.03, 0.16),
    std(0x3a465c),
  );
  standBase.position.y = 0.02;
  monitor.add(standBase);
  scene.add(monitor);

  // Chair
  const chair = new THREE.Group();
  chair.position.set(-0.22, 0, -0.12);
  const seat = new THREE.Mesh(
    new THREE.BoxGeometry(0.52, 0.06, 0.48),
    std(0x4a5566, { rough: 0.7 }),
  );
  seat.position.set(0, 0.48, 0.08);
  seat.castShadow = true;
  chair.add(seat);
  const back = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.62, 0.06),
    std(0x3f4a5a, { rough: 0.7 }),
  );
  back.position.set(0, 0.86, -0.14);
  back.castShadow = true;
  chair.add(back);
  const chairPole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04, 0.05, 0.42, 10),
    std(0x3a465c, { rough: 0.55, metal: 0.25 }),
  );
  chairPole.position.set(0, 0.24, 0.05);
  chair.add(chairPole);
  const chairBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.24, 0.04, 12),
    std(0x3a465c, { rough: 0.55, metal: 0.25 }),
  );
  chairBase.position.set(0, 0.03, 0.05);
  chair.add(chairBase);
  scene.add(chair);

  // —— Lady (seated) ——
  const skinMat = std(SKIN, { rough: 0.48 });
  const skinDeepMat = std(SKIN_SHADOW, { rough: 0.52 });
  const blouseMat = std(BLOUSE, { rough: 0.5 });
  const blouseDeepMat = std(BLOUSE_DEEP, { rough: 0.52 });
  const hairMat = std(HAIR, { rough: 0.82 });

  const lady = new THREE.Group();
  lady.position.set(-0.2, 0.48, 0.08);
  lady.rotation.y = 0.35;
  scene.add(lady);

  const root = new THREE.Group();
  lady.add(root);

  // Hips / lower torso under desk edge
  const hips = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 14, 12),
    blouseDeepMat,
  );
  hips.scale.set(1.15, 0.7, 0.95);
  hips.position.y = 0.08;
  root.add(hips);

  const torso = new THREE.Group();
  torso.position.y = 0.22;
  root.add(torso);

  const chest = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.145, 0.32, 6, 14),
    blouseMat,
  );
  chest.scale.set(1.08, 1, 0.7);
  chest.position.y = 0.18;
  chest.castShadow = true;
  torso.add(chest);

  const collar = new THREE.Mesh(
    new THREE.TorusGeometry(0.075, 0.018, 8, 20, Math.PI * 1.15),
    std(0xeef3f8, { rough: 0.55 }),
  );
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, 0.38, 0.045);
  torso.add(collar);

  const neck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.038, 0.044, 0.14, 12),
    skinMat,
  );
  neck.position.y = 0.46;
  torso.add(neck);

  const head = new THREE.Group();
  head.position.y = 0.6;
  torso.add(head);

  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.1, 22, 18), skinMat);
  skull.scale.set(0.88, 1.0, 0.9);
  skull.castShadow = true;
  head.add(skull);

  // Face — open forehead, clear eyes (no heavy fringe mask)
  const eyeGeo = new THREE.SphereGeometry(0.013, 10, 8);
  const eyeWhite = std(0xf8fafc, { rough: 0.35 });
  const irisMat = std(0x2f3d52, { rough: 0.35 });
  for (const x of [-0.028, 0.028]) {
    const white = new THREE.Mesh(eyeGeo, eyeWhite);
    white.position.set(x, 0.012, 0.09);
    white.scale.set(1, 0.72, 0.5);
    head.add(white);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.007, 8, 8), irisMat);
    iris.position.set(x, 0.012, 0.096);
    head.add(iris);
  }

  const nose = new THREE.Mesh(
    new THREE.ConeGeometry(0.012, 0.028, 8),
    skinDeepMat,
  );
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, -0.006, 0.098);
  head.add(nose);

  const mouth = new THREE.Mesh(
    new THREE.SphereGeometry(0.015, 8, 8),
    std(0xc47a72, { rough: 0.4 }),
  );
  mouth.scale.set(1.45, 0.3, 0.5);
  mouth.position.set(0, -0.04, 0.09);
  head.add(mouth);

  // Soft bob — crown + back + sides; light side-swept fringe above eyes
  const hairCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.108, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.58),
    hairMat,
  );
  hairCap.position.set(0, 0.02, -0.015);
  head.add(hairCap);

  // Side-swept fringe kept high so eyes stay readable at strip scale
  const fringe = new THREE.Mesh(
    new THREE.SphereGeometry(0.05, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.4),
    hairMat,
  );
  fringe.scale.set(1.05, 0.22, 0.4);
  fringe.position.set(0.025, 0.072, 0.04);
  head.add(fringe);

  for (const x of [-1, 1]) {
    const side = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.042, 0.16, 4, 10),
      hairMat,
    );
    side.position.set(0.095 * x, -0.05, -0.01);
    side.rotation.z = -0.18 * x;
    head.add(side);
  }

  const hairBack = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.09, 0.18, 4, 12),
    hairMat,
  );
  hairBack.position.set(0, -0.06, -0.08);
  head.add(hairBack);

  // Arms as world-oriented segments (shoulder → elbow → hand), updated each frame
  type ArmRig = {
    side: 1 | -1;
    upper: THREE.Mesh;
    fore: THREE.Mesh;
    hand: THREE.Mesh;
  };

  function makeArmMeshes(side: 1 | -1): ArmRig {
    const upper = new THREE.Mesh(
      new THREE.CylinderGeometry(0.038, 0.042, 1, 10),
      blouseDeepMat,
    );
    upper.castShadow = true;
    scene.add(upper);
    const fore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.036, 1, 10),
      skinMat,
    );
    fore.castShadow = true;
    scene.add(fore);
    const hand = new THREE.Mesh(
      new THREE.SphereGeometry(0.04, 10, 8),
      skinMat,
    );
    hand.scale.set(1.2, 0.7, 1.4);
    hand.castShadow = true;
    scene.add(hand);
    return { side, upper, fore, hand };
  }

  const armL = makeArmMeshes(-1);
  const armR = makeArmMeshes(1);

  const _shoulder = new THREE.Vector3();
  const _elbow = new THREE.Vector3();
  const _hand = new THREE.Vector3();
  const _mid = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);

  function placeSegment(
    mesh: THREE.Mesh,
    from: THREE.Vector3,
    to: THREE.Vector3,
  ) {
    const len = from.distanceTo(to);
    mesh.scale.set(1, Math.max(0.04, len), 1);
    mesh.position.copy(from).add(to).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(
      _up,
      _mid.copy(to).sub(from).normalize(),
    );
  }

  function placeArm(
    arm: ArmRig,
    handLocal: THREE.Vector3,
    elbowLift: number,
  ) {
    // Shoulder in world space from torso
    _shoulder.set(0.17 * arm.side, 0.34, 0.04);
    torso.localToWorld(_shoulder);

    // Hand target in lady/root space → world (keyboard area)
    _hand.copy(handLocal);
    root.localToWorld(_hand);

    // Elbow out to the side + slightly up for a natural bend
    _elbow.copy(_shoulder).add(_hand).multiplyScalar(0.5);
    _elbow.x += 0.14 * arm.side;
    _elbow.y += elbowLift;
    _elbow.z += 0.02;

    placeSegment(arm.upper, _shoulder, _elbow);
    placeSegment(arm.fore, _elbow, _hand);
    arm.hand.position.copy(_hand);
    arm.hand.rotation.set(0.4, 0.2 * arm.side, 0);
  }

  let state: PresenceState = initialState;
  let reducedMotion = false;
  let raf = 0;
  let last = performance.now();
  let t = 0;

  const resize = () => {
    const w = canvas.clientWidth || 240;
    const h = canvas.clientHeight || 128;
    if (w < 2 || h < 2) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  };
  const ro =
    typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => resize())
      : null;
  ro?.observe(canvas);

  /** Hand targets in root-local space (keyboard sits ~ ahead of hips). */
  const handIdleL = new THREE.Vector3(-0.08, 0.28, 0.42);
  const handIdleR = new THREE.Vector3(0.14, 0.28, 0.44);
  const handWorkL = new THREE.Vector3(-0.06, 0.27, 0.46);
  const handWorkR = new THREE.Vector3(0.16, 0.27, 0.48);
  const handPauseL = new THREE.Vector3(-0.16, 0.34, 0.28);
  const handPauseR = new THREE.Vector3(0.18, 0.34, 0.28);
  const _tmpHand = new THREE.Vector3();

  const poseIdle = (breath = 0, headYaw = 0) => {
    root.position.y = breath * 0.01;
    torso.rotation.x = 0.1 + breath * 0.02;
    head.rotation.set(0.06, 0.18 + headYaw, 0);
    lady.updateMatrixWorld(true);
    placeArm(armL, handIdleL, 0.1);
    placeArm(armR, handIdleR, 0.1);
    screenMat.color.setHex(SCREEN_ON);
  };

  const poseWorking = (phase: number) => {
    const lean = 0.18 + Math.sin(phase * 1.4) * 0.05;
    root.position.y = 0;
    torso.rotation.x = lean;
    head.rotation.set(0.16, 0.34 + Math.sin(phase * 1.1) * 0.08, 0);
    lady.updateMatrixWorld(true);

    // Amplified typing so motion reads at ~128px strip height
    const tap = Math.sin(phase * 12);
    const tap2 = Math.sin(phase * 10 + 1.1);
    _tmpHand.copy(handWorkL);
    _tmpHand.y += tap2 * 0.045;
    _tmpHand.x += tap2 * 0.05;
    _tmpHand.z += Math.abs(tap2) * 0.02;
    placeArm(armL, _tmpHand, 0.14 + tap2 * 0.03);
    _tmpHand.copy(handWorkR);
    _tmpHand.y += tap * 0.05;
    _tmpHand.x += tap * 0.055;
    _tmpHand.z += Math.abs(tap) * 0.02;
    placeArm(armR, _tmpHand, 0.14 + tap * 0.03);

    const pulse = 0.82 + Math.sin(phase * 3.8) * 0.18;
    screenMat.color.setRGB(
      (((SCREEN_ON >> 16) & 255) / 255) * pulse,
      (((SCREEN_ON >> 8) & 255) / 255) * pulse,
      ((SCREEN_ON & 255) / 255) * pulse,
    );
  };

  const posePaused = () => {
    root.position.y = 0;
    torso.rotation.x = 0.05;
    head.rotation.set(-0.02, -0.22, 0);
    lady.updateMatrixWorld(true);
    placeArm(armL, handPauseL, 0.08);
    placeArm(armR, handPauseR, 0.08);
    screenMat.color.setHex(SCREEN_PAUSE);
  };

  const tick = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!reducedMotion) t += dt;

    if (state === "paused") {
      posePaused();
    } else if (reducedMotion) {
      if (state === "working") poseWorking(0.4);
      else poseIdle(0, 0.05);
    } else if (state === "working") {
      poseWorking(t);
    } else {
      poseIdle(Math.sin(t * 1.9), Math.sin(t * 0.65) * 0.06);
    }

    renderer.render(scene, camera);
    raf = requestAnimationFrame(tick);
  };

  raf = requestAnimationFrame(tick);

  return {
    setState(next) {
      state = next;
    },
    setReducedMotion(next) {
      reducedMotion = next;
    },
    dispose() {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      renderer.dispose();
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry?.dispose();
        const m = mesh.material;
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else (m as THREE.Material | undefined)?.dispose();
      });
    },
  };
}
