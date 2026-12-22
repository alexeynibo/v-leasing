
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const heroEl = document.querySelector('.hero');
const canvas = document.getElementById('scene');

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
} catch (e) {
  document.body.classList.add('no-webgl');
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#ffffff');
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;
// Общий свет сцены (как в Spline): Ambient fff, 0.75
scene.add(new THREE.AmbientLight('#ffffff', 0.75));

const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
camera.position.set(0, 0, 11);
camera.lookAt(1.0, 0, 0);

// Градиент сферы: сверху синий, снизу белый
const gradCanvas = document.createElement('canvas');
gradCanvas.width = 4; gradCanvas.height = 1024;
const gradCtx = gradCanvas.getContext('2d');
const gradState = { blue: '#002252', halfWidth: 0.475 };

function drawSphereGradient() {
  const g = gradCtx.createLinearGradient(0, 0, 0, 1024);
  const a = Math.max(0, 0.5 - gradState.halfWidth);
  const b = Math.min(1, 0.5 + gradState.halfWidth);
  g.addColorStop(a, gradState.blue);
  g.addColorStop(b, '#ffffff');
  gradCtx.fillStyle = g;
  gradCtx.fillRect(0, 0, 4, 1024);
}
drawSphereGradient();
const sphereGradient = new THREE.CanvasTexture(gradCanvas);
sphereGradient.colorSpace = THREE.SRGBColorSpace;

const matcapTex = new THREE.TextureLoader().load('matcap.jpg', (t) => {
  const img = t.image;
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d');
  g.filter = 'blur(22px)';
  g.drawImage(img, 0, 0);
  t.image = c;
  t.needsUpdate = true;
});
matcapTex.colorSpace = THREE.SRGBColorSpace;

const sphereUniforms = {
  tGradient: { value: sphereGradient },
  tMatcap: { value: matcapTex },
  uCapScale: { value: 1.14 }, // положение бликов, выбранное ранее
  uCapOffset: { value: new THREE.Vector2(0, 0) }, // смещение блика за курсором
  // Directional Light (как в Spline): fff, 0.7, спереди-справа
  uLightDir: { value: new THREE.Vector3(-0.454, 0.766, 0.454).normalize() },
  uLightIntensity: { value: 0.7 },
  uPenumbra: { value: 0.5 },
};
const sphere = new THREE.Mesh(
  new THREE.SphereGeometry(2.7, 64, 64),
  new THREE.ShaderMaterial({
    uniforms: sphereUniforms,
    vertexShader: /* glsl */`
      varying vec2 vUv;
      varying vec3 vNormalView;
      void main() {
        vUv = uv;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      varying vec2 vUv;
      varying vec3 vNormalView;
      uniform sampler2D tGradient;
      uniform sampler2D tMatcap;
      uniform float uCapScale;
      uniform vec2 uCapOffset;
      uniform vec3 uLightDir;
      uniform float uLightIntensity;
      uniform float uPenumbra;
      void main() {
        vec3 nrm = normalize(vNormalView);
        vec3 base = texture2D(tGradient, vUv).rgb;
        // Directional Light (fff, 0.7) с мягким краем (penumbra)
        float ndl = dot(nrm, normalize(uLightDir));
        float diff = clamp((ndl + uPenumbra * 0.5) / (1.0 + uPenumbra * 0.5), 0.0, 1.0);
        base *= (1.0 + uLightIntensity * 2.2 * diff);
        base += vec3(0.01, 0.03, 0.09) * (1.0 - diff); // синяя тень
        base = min(base, vec3(0.85));

        vec2 capUv = nrm.xy * 0.5 * uCapScale + 0.5 + uCapOffset;
        vec3 cap = texture2D(tMatcap, capUv).rgb;
        // Дубль софтбокса: вторая копия, повёрнутая и чуть больше —
        // блик закручивается спиралью
        vec2 sc = vec2(0.33, 0.63); // центр софтбокса в карте
        vec2 d = capUv - sc;
        float ang = 0.55;
        vec2 d2 = vec2(d.x * cos(ang) - d.y * sin(ang), d.x * sin(ang) + d.y * cos(ang)) * 1.14;
        vec3 cap2 = texture2D(tMatcap, sc + d2).rgb;
        cap = 1.0 - (1.0 - cap) * (1.0 - cap2 * 0.8); // screen-слияние копий
        // Overlay: base < 0.5 → 2·base·cap, иначе → 1−2·(1−base)·(1−cap)
        vec3 lo = 2.0 * base * cap;
        vec3 hi = 1.0 - 2.0 * (1.0 - base) * (1.0 - cap);
        gl_FragColor = vec4(mix(lo, hi, step(0.5, base)), 1.0);
      }
    `,
  })
);
sphere.position.set(3.9, 0.8, -1.2);
scene.add(sphere);

// Шум из сцены Spline: Roughness Map + Bump Map
const noiseTex = new THREE.TextureLoader().load('glass-roughness.jpg');
noiseTex.wrapS = THREE.RepeatWrapping;
noiseTex.wrapT = THREE.RepeatWrapping;
noiseTex.repeat.set(2, 10);

// Стекло (слои Lightning + Glass из Spline) — общий материал брусков
const glassMat = new THREE.MeshPhysicalMaterial({
  color: '#ffffff',
  roughness: 0.55,
  roughnessMap: noiseTex,
  metalness: 0.03,
  transmission: 1.0,
  ior: 1.16,
  thickness: 2.0,
  attenuationColor: '#ffffff',
  attenuationDistance: Infinity,
  bumpMap: noiseTex,
  bumpScale: 0.4,
  side: THREE.DoubleSide,
  envMapIntensity: 1.0,
});

// Текстуры и униформы оболочки
const rainbowTex = new THREE.TextureLoader().load('matcap-rainbow.png');
rainbowTex.colorSpace = THREE.SRGBColorSpace;
const shellUniforms = {
  tScene: { value: null },
  tMatcap: { value: rainbowTex },
  uAmount: { value: 0.64 },
  uFresnel: { value: new THREE.Vector4(0.24, 1.25, 5.56, 1.17) },
  uFresnelAmount: { value: 0.8 },
};

// Оболочка (радужный шар, Overlay 64%) + Fresnel (Overlay 80%)
const shellMat = new THREE.ShaderMaterial({
  uniforms: shellUniforms,
  side: THREE.FrontSide,
  vertexShader: /* glsl */`
    varying vec3 vNormalView;
    void main() {
      vNormalView = normalize(normalMatrix * normal);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    varying vec3 vNormalView;
    uniform sampler2D tScene;
    uniform sampler2D tMatcap;
    uniform float uAmount;
    uniform vec4 uFresnel;
    uniform float uFresnelAmount;
    void main() {
      vec2 screenUv = gl_FragCoord.xy / vec2(textureSize(tScene, 0));
      vec3 dst = texture2D(tScene, screenUv).rgb;
      vec3 nrm = normalize(vNormalView);
      vec3 src = texture2D(tMatcap, nrm.xy * 0.5 * 1.55 + 0.5).rgb; // яркое кольцо маткапа
      vec3 lo = 2.0 * dst * src;
      vec3 hi = 1.0 - 2.0 * (1.0 - dst) * (1.0 - src);
      vec3 ov = mix(lo, hi, step(0.5, dst));
      vec3 col = mix(dst, ov, uAmount);
      float ndv = abs(dot(nrm, vec3(0.0, 0.0, 1.0)));
      float fr = (uFresnel.x + uFresnel.y * pow(1.0 - ndv, uFresnel.w)) * uFresnel.z;
      vec3 rim = vec3(clamp(fr, 0.0, 1.0));
      vec3 flo = 2.0 * col * rim;
      vec3 fhi = 1.0 - 2.0 * (1.0 - col) * (1.0 - rim);
      vec3 fov = mix(flo, fhi, step(0.5, col));
      col = mix(col, fov, uFresnelAmount);
      gl_FragColor = vec4(col, 1.0);
    }
  `,
});

noiseTex.wrapS = THREE.RepeatWrapping;
noiseTex.wrapT = THREE.RepeatWrapping;
noiseTex.repeat.set(2, 10);



// ─── Десять брусков со скруглёнными углами, вплотную друг к другу ───
const bars = [];
const shells = [];
for (let i = 0; i < 10; i++) {
  const bar = new THREE.Mesh(
    new RoundedBoxGeometry(0.62, 60, 0.62, 4, 0.2),
    glassMat
  );
  bar.position.set(-1.06 + i * 0.76, 0, 2.8);
  bar.rotation.z = -Math.PI / 4;
  bar.userData.roll = 0;
  scene.add(bar);
  bars.push(bar);

  const sh = new THREE.Mesh(
    new RoundedBoxGeometry(0.64, 60, 0.64, 4, 0.21),
    shellMat
  );
  sh.position.copy(bar.position);
  sh.rotation.copy(bar.rotation);
  scene.add(sh);
  shells.push(sh);
}

// ─── Интерактив: наведение на брусок поворачивает его на 90° вокруг оси ───
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2(-2, -2);
const mouseNdc = new THREE.Vector2(0, 0); // для вращения сферы
let hoveredBar = null;
const qBase = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI / 4));
const qRoll = new THREE.Quaternion();
const Y_AXIS = new THREE.Vector3(0, 1, 0);

window.addEventListener('pointermove', (e) => {
  pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
  mouseNdc.x = pointer.x;
  mouseNdc.y = pointer.y;
});

const sceneRT = new THREE.WebGLRenderTarget(2, 2);
shellUniforms.tScene.value = sceneRT.texture;

// ─── Ресайз под контейнер ───
function resize() {
  const w = heroEl.clientWidth;
  const h = heroEl.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const dpr = renderer.getPixelRatio();
  sceneRT.setSize(Math.floor(w * dpr), Math.floor(h * dpr));
}
new ResizeObserver(resize).observe(heroEl);
resize();

// ─── Анимация ───
const clock = new THREE.Clock();
const sphereRot = { x: 0, y: 0 };
let lastRenderT = -1;
function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  sphere.position.y = sphereBase.y + Math.sin(t * 0.7) * 0.14;

  // Вращение сферы вслед за курсором (плавный догон) + смещение блика
  const kMouse = Math.min(1, dt * 5);
  sphereRot.y += (mouseNdc.x * 1.0 - sphereRot.y) * kMouse;
  sphereRot.x += (-mouseNdc.y * 0.7 - sphereRot.x) * kMouse;
  sphere.rotation.set(sphereRot.x, sphereRot.y, 0);
  const capOff = sphereUniforms.uCapOffset.value;
  capOff.x += (-mouseNdc.x * 0.2 - capOff.x) * kMouse;
  capOff.y += (-mouseNdc.y * 0.015 - capOff.y) * kMouse;

  // Наведение на брусок: поворот на 90° за ~0.3 с, возврат — медленно
  raycaster.setFromCamera(pointer, camera);
  const hit = glassOff ? [] : raycaster.intersectObjects(bars, false);
  hoveredBar = hit.length ? hit[0].object : null;
  document.body.style.cursor = hoveredBar ? 'pointer' : '';
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const target = bar === hoveredBar ? Math.PI / 2 : 0;
    const k = bar === hoveredBar
      ? Math.min(1, dt / 0.1)   // разгон: ~0.3 с до цели
      : 0.07;                    // возврат: прежний медленный темп
    bar.userData.roll += (target - bar.userData.roll) * k;
    qRoll.setFromAxisAngle(Y_AXIS, bar.userData.roll);
    bar.quaternion.copy(qBase).multiply(qRoll);
    shells[i].quaternion.copy(bar.quaternion);
  }

  // Рендер не чаще 30 кадров/с — вдвое меньше работы GPU.
  // Логика (покачивание, повороты, наведение) считается каждый кадр.
  if (t - lastRenderT >= 1 / 30) {
    lastRenderT = t;
    // Проход 1: сцена без радужной оболочки
    for (const sh of shells) sh.visible = false;
    renderer.setRenderTarget(sceneRT);
    renderer.render(scene, camera);
    // Проход 2: финал с overlay-слоем
    for (const sh of shells) sh.visible = !glassOff;
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
  }

  requestAnimationFrame(tick);
}


const sphereBase = { x: 3.9, y: 0.8, size: 2 };

// ─── Панели настроек (в публичной версии страницы отсутствуют — всё guarded) ───
let glassOff = false;
if (document.getElementById('colorPicker')) {
  const colorPicker = document.getElementById('colorPicker');
  const colorHex = document.getElementById('colorHex');
  const toggleGlassBtn = document.getElementById('toggleGlass');
  toggleGlassBtn.addEventListener('change', () => {
    glassOff = toggleGlassBtn.checked;
    for (const b of bars) b.visible = !glassOff;
  });
  function setBlue(hex) {
    gradState.blue = hex;
    drawSphereGradient();
    sphereGradient.needsUpdate = true;
  }
  colorPicker.addEventListener('input', () => {
    setBlue(colorPicker.value);
    colorHex.value = colorPicker.value;
  });
  colorHex.addEventListener('change', () => {
    let v = colorHex.value.trim();
    if (!v.startsWith('#')) v = '#' + v;
    if (/^#[0-9a-fA-F]{6}$/.test(v)) {
      setBlue(v.toLowerCase());
      colorPicker.value = v.toLowerCase();
    } else {
      colorHex.value = gradState.blue;
    }
  });

  function updateSphere() {
    sphereBase.x = parseFloat(document.getElementById('sphereX').value);
    sphereBase.y = parseFloat(document.getElementById('sphereY').value);
    sphereBase.size = parseFloat(document.getElementById('sphereSize').value);
    document.getElementById('sphereXValue').textContent = sphereBase.x.toFixed(1);
    document.getElementById('sphereYValue').textContent = sphereBase.y.toFixed(1);
    document.getElementById('sphereSizeValue').textContent = sphereBase.size.toFixed(1);
    sphere.scale.setScalar(sphereBase.size / 2.7);
    sphere.position.x = sphereBase.x;
  }
  document.getElementById('sphereX').addEventListener('input', updateSphere);
  document.getElementById('sphereY').addEventListener('input', updateSphere);
  document.getElementById('sphereSize').addEventListener('input', updateSphere);
  updateSphere();

  // Копирование всех параметров
  document.getElementById('copyParams').addEventListener('click', () => {
    const params = [
      'Сцена Восток-Лизинг — параметры',
      'Цвет градиента сферы: ' + gradState.blue,
      'Сфера X: ' + sphereBase.x,
      'Сфера Y: ' + sphereBase.y,
      'Размер сферы: ' + sphereBase.size,
      'Свет: intensity 0.7, azimuth -45°, elevation 50°',
      'Бруски: 10 шт., шаг 0.76, поворот при наведении 90° / 0.3 с',
    ].join('\n');
    navigator.clipboard.writeText(params).then(() => {
      const btn = document.getElementById('copyParams');
      btn.textContent = 'Скопировано';
      setTimeout(() => { btn.textContent = 'Скопировать параметры'; }, 1500);
    });
  });
} else {
  // Публичная версия: сфера с параметрами по умолчанию
  sphere.scale.setScalar(2 / 2.7);
  sphere.position.x = 3.9;
}



tick();
