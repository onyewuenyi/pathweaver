import { animate, motionValue, press, springValue, styleEffect, transformValue } from 'motion';

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const fine = matchMedia('(hover: hover) and (pointer: fine)');

/** True when the reader asked for less motion: everything here then holds still. */
export const still = () => reduce.matches;

export interface Depth {
  /**
   * Play the arrival after `delay` seconds: `rise` comes up from below, tipped back; `turn` swings
   * round to face the reader, the way an object is turned over in the hand.
   */
  enter(delay?: number, how?: 'rise' | 'turn'): void;
  /** Step back out of the way (another card was chosen), or come forward as the chosen one. */
  leave(chosen: boolean): Promise<void>;
  dispose(): void;
}

interface DepthOptions {
  /** Most it tips toward the pointer, in degrees. */
  max?: number;
  /** How far it rises under the pointer, in px. */
  lift?: number;
  /** Distance of the eye, in px: smaller is more dramatic. */
  perspective?: number;
  /**
   * The area the pointer is read over, when that is larger than the thing that tips (an object on
   * a plinth: the plinth listens, the object moves). The light's variables are set here, so the
   * plinth can draw with them too. Defaults to the element itself.
   */
  host?: HTMLElement;
}

/**
 * Give a card depth. Under a mouse it tips toward the pointer on a spring and rises; a glare
 * follows the pointer (CSS draws it from --gx, --gy and --glare, and can use --tx/--ty to slide
 * inner layers for parallax). A press settles it back, on touch too. All of it is one set of
 * Motion values bound to the element, so the arrival, the tilt and the press compose instead of
 * overwriting each other's transform.
 */
export function depth(el: HTMLElement, o: DepthOptions = {}): Depth {
  const max = o.max ?? 9;
  const lift = o.lift ?? 6;
  const host = o.host ?? el;

  // where the pointer is over the card, -1..1 each way, and whether it is there at all
  const px = motionValue(0);
  const py = motionValue(0);
  const over = motionValue(0);
  const down = motionValue(0);
  const soft = { stiffness: 210, damping: 19, mass: 0.7 };
  const sx = springValue(px, soft);
  const sy = springValue(py, soft);
  const so = springValue(over, { stiffness: 240, damping: 24, mass: 0.6 });
  const sd = springValue(down, { stiffness: 520, damping: 26, mass: 0.5 });

  // the arrival and the exit
  const inY = motionValue(0);
  const inTip = motionValue(0);
  const inTurn = motionValue(0);
  const inScale = motionValue(1);
  const inFade = motionValue(1);

  const eye = motionValue(o.perspective ?? 900);
  const stopStyle = styleEffect(el, {
    transformPerspective: eye,
    rotateX: transformValue(() => inTip.get() - sy.get() * max),
    rotateY: transformValue(() => inTurn.get() + sx.get() * max),
    y: transformValue(() => inY.get() - so.get() * lift),
    scale: transformValue(() => inScale.get() * (1 + so.get() * 0.035) * (1 - sd.get() * 0.035)),
    opacity: inFade,
  });
  const stopLight = styleEffect(host, {
    '--gx': transformValue(() => `${50 + sx.get() * 42}%`),
    '--gy': transformValue(() => `${50 + sy.get() * 42}%`),
    '--tx': transformValue(() => `${sx.get()}`),
    '--ty': transformValue(() => `${sy.get()}`),
    '--glare': so,
  });

  const move = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || still() || !fine.matches) return;
    const r = host.getBoundingClientRect();
    px.set(Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1)));
    py.set(Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1)));
    over.set(1);
  };
  const out = () => {
    px.set(0);
    py.set(0);
    over.set(0);
    down.set(0);
  };
  // keyboard focus brings it forward the way a pointer does, without the tilt
  const focusIn = () => !still() && host.matches(':focus-visible') && over.set(1);
  host.addEventListener('pointermove', move);
  host.addEventListener('pointerleave', out);
  host.addEventListener('focus', focusIn);
  host.addEventListener('blur', out);
  // Motion's press gives keyboard presses the same feedback, but it makes whatever it is given
  // focusable. That is right for a control and wrong for a picture, so a host that is not a
  // control only answers the pointer.
  const pressDown = () => !still() && down.set(1);
  const pressUp = () => down.set(0);
  let stopPress: () => void;
  if (host.matches('button, a[href], input, select, textarea, [tabindex]')) {
    stopPress = press(host, () => {
      pressDown();
      return pressUp;
    });
  } else {
    host.addEventListener('pointerdown', pressDown);
    host.addEventListener('pointerup', pressUp);
    host.addEventListener('pointercancel', pressUp);
    stopPress = () => {
      host.removeEventListener('pointerdown', pressDown);
      host.removeEventListener('pointerup', pressUp);
      host.removeEventListener('pointercancel', pressUp);
    };
  }

  return {
    enter(delay = 0, how = 'rise') {
      if (still()) return;
      inFade.jump(0);
      animate(inFade, 1, { duration: 0.4, delay, ease: 'easeOut' });
      if (how === 'turn') {
        inTurn.jump(-64);
        inScale.jump(0.8);
        animate(inTurn, 0, { type: 'spring', visualDuration: 0.75, bounce: 0.34, delay });
        animate(inScale, 1, { type: 'spring', visualDuration: 0.5, bounce: 0.25, delay });
        return;
      }
      inY.jump(38);
      inTip.jump(-26);
      inScale.jump(0.9);
      animate(inY, 0, { type: 'spring', visualDuration: 0.55, bounce: 0.28, delay });
      animate(inTip, 0, { type: 'spring', visualDuration: 0.7, bounce: 0.2, delay });
      animate(inScale, 1, { type: 'spring', visualDuration: 0.55, bounce: 0.2, delay });
    },
    async leave(chosen) {
      if (still()) return;
      out();
      if (chosen) {
        animate(inScale, 1.07, { type: 'spring', visualDuration: 0.3, bounce: 0.35 });
        await animate(inFade, 0, { duration: 0.2, delay: 0.16, ease: 'easeIn' });
      } else {
        animate(inScale, 0.92, { duration: 0.24, ease: 'easeIn' });
        animate(inY, 14, { duration: 0.24, ease: 'easeIn' });
        await animate(inFade, 0, { duration: 0.2, ease: 'easeIn' });
      }
    },
    dispose() {
      stopStyle();
      stopLight();
      stopPress();
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerleave', out);
      host.removeEventListener('focus', focusIn);
      host.removeEventListener('blur', out);
      for (const v of [px, py, over, down, sx, sy, so, sd, inY, inTip, inTurn, inScale, inFade, eye]) v.destroy();
    },
  };
}

/**
 * Bring a window up into place like a lid on a spring: it starts tipped back and a little low,
 * and ends with no transform at all, so nothing inside it is left on a tilted plane.
 */
export function swingIn(el: HTMLElement, o: { tip?: number; rise?: number; eye?: number } = {}) {
  if (still()) {
    el.style.opacity = '1';
    el.style.transform = '';
    return;
  }
  const tip = o.tip ?? 7;
  const rise = o.rise ?? 26;
  const eye = o.eye ?? 1400;
  el.style.transformOrigin = '50% 100%';
  animate(el, { opacity: [0, 1] }, { duration: 0.28, ease: 'easeOut' });
  void animate(1, 0, {
    type: 'spring',
    visualDuration: 0.5,
    bounce: 0.22,
    onUpdate: (k) => (el.style.transform = `perspective(${eye}px) translateY(${(rise * k).toFixed(2)}px) rotateX(${(tip * k).toFixed(3)}deg) scale(${(1 - 0.045 * k).toFixed(4)})`),
  }).then(() => {
    el.style.transform = '';
    el.style.transformOrigin = '';
  });
}
