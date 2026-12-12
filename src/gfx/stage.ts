import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { shared } from './shared';

const FinalShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: shared.uTime,
    uAspect: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uAspect;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(443.897, 441.423));
      p += dot(p, p.yx + 19.19);
      return fract((p.x + p.y) * p.x);
    }

    // keep art colours true below the knee, roll bloom highlights off smoothly above it
    vec3 softClip(vec3 c) {
      const float k = 0.78;
      vec3 over = max(c - k, 0.0);
      return min(c, vec3(k)) + (1.0 - k) * (1.0 - exp(-over / (1.0 - k)));
    }

    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      c = softClip(max(c, 0.0));
      vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0);
      c *= mix(1.0, 0.62, smoothstep(0.38, 1.05, length(d)));
      c += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * (2.2 / 255.0);
      gl_FragColor = vec4(c, 1.0);
    }
  `,
};

/** Owns the WebGL renderer and the HDR bloom pipeline. Layers add meshes to `scene`. */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly bloom: UnrealBloomPass;
  private composer: EffectComposer;
  private final: ShaderPass;
  private camera = new THREE.Camera();
  width = 1;
  height = 1;

  constructor(readonly canvas: HTMLCanvasElement) {
    THREE.ColorManagement.enabled = false;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.setClearColor(0x000000, 1);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.82, 0.62, 0.94);
    this.composer.addPass(this.bloom);
    this.final = new ShaderPass(FinalShader);
    this.composer.addPass(this.final);
  }

  resize(): boolean {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === this.width && h === this.height && dpr === shared.uDpr.value) return false;
    this.width = w;
    this.height = h;
    shared.uDpr.value = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.final.uniforms.uAspect.value = w / Math.max(h, 1);
    return true;
  }

  render() {
    this.final.uniforms.uTime.value = shared.uTime.value; // ShaderPass clones its uniforms
    this.composer.render();
  }
}
