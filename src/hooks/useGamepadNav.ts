import { useEffect, useRef, useState } from 'react';

interface UseGamepadNavOptions {
  enabled: boolean;
  isPlayerOpen: boolean;
}

/**
 * Automatic 10-Foot Gamepad / Controller TV Mode (#16b).
 * Activates zero-overhead when an Xbox / PlayStation / Standard Gamepad connects:
 *  - D-Pad / Left Stick: spatial focus navigation across cards & buttons (or volume/seek in player)
 *  - A (0): Select focused element / Play-Pause in player
 *  - B (1): Back / Escape
 *  - X (2): Skip Intro/Outro (Enter)
 *  - LB (4) / RB (5): Prev / Next Chapter (PageUp / PageDown)
 *  - LT (6) / RT (7): Seek -10s / +10s (ArrowLeft / ArrowRight)
 *  - Start (9): Toggle Play/Pause (Space/K)
 */
export function useGamepadNav({ enabled, isPlayerOpen }: UseGamepadNavOptions): {
  connected: boolean;
  active: boolean;
  controllerName: string;
} {
  const [connected, setConnected] = useState(false);
  const [active, setActive] = useState(false);
  const [controllerName, setControllerName] = useState('');
  const isPlayerRef = useRef(isPlayerOpen);
  isPlayerRef.current = isPlayerOpen;

  useEffect(() => {
    if (!enabled) {
      setActive(false);
      return;
    }

    const checkConnected = () => {
      const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
      if (pads.length > 0 && pads[0]) {
        setConnected(true);
        setControllerName(pads[0].id.replace(/\s*\(.*?\)\s*/g, ' ').trim().slice(0, 32));
      } else {
        setConnected(false);
        setActive(false);
      }
    };

    const onConnect = () => checkConnected();
    const onDisconnect = () => checkConnected();
    const onMouseMove = () => setActive(false);

    window.addEventListener('gamepadconnected', onConnect);
    window.addEventListener('gamepaddisconnected', onDisconnect);
    window.addEventListener('pointerdown', onMouseMove);
    checkConnected();

    return () => {
      window.removeEventListener('gamepadconnected', onConnect);
      window.removeEventListener('gamepaddisconnected', onDisconnect);
      window.removeEventListener('pointerdown', onMouseMove);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !connected) return;

    let rafId = 0;
    const prevPressed = new Map<number, boolean>();
    let lastNavTs = 0;

    const dispatchKey = (key: string) => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
    };

    const moveFocusSpatial = (dx: number, dy: number) => {
      const candidates = Array.from(
        document.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [role="button"], a[href], input, select, [tabindex="0"]'
        )
      ).filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 4 && rect.height > 4 && el.offsetParent !== null;
      });
      if (candidates.length === 0) return;

      const cur = document.activeElement as HTMLElement | null;
      if (!cur || !candidates.includes(cur)) {
        candidates[0].focus();
        candidates[0].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        return;
      }

      const cr = cur.getBoundingClientRect();
      const cx = cr.left + cr.width / 2;
      const cy = cr.top + cr.height / 2;

      let best: HTMLElement | null = null;
      let bestScore = Infinity;

      for (const el of candidates) {
        if (el === cur) continue;
        const r = el.getBoundingClientRect();
        const ex = r.left + r.width / 2;
        const ey = r.top + r.height / 2;
        const vx = ex - cx;
        const vy = ey - cy;
        if (dx !== 0 && Math.sign(vx) !== Math.sign(dx)) continue;
        if (dy !== 0 && Math.sign(vy) !== Math.sign(dy)) continue;

        const primary = dx !== 0 ? Math.abs(vx) : Math.abs(vy);
        const cross = dx !== 0 ? Math.abs(vy) : Math.abs(vx);
        if (primary < 8) continue;
        const score = primary + cross * 2.6;
        if (score < bestScore) {
          bestScore = score;
          best = el;
        }
      }

      if (best) {
        best.focus();
        best.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    };

    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const pad = pads[0];
      if (!pad) return;

      const now = performance.now();
      const justPressed = (idx: number): boolean => {
        const down = Boolean(pad.buttons[idx]?.pressed);
        const was = Boolean(prevPressed.get(idx));
        prevPressed.set(idx, down);
        if (down && !was) {
          setActive(true);
          return true;
        }
        return false;
      };

      const axX = pad.axes[0] || 0;
      const axY = pad.axes[1] || 0;
      const dUp = Boolean(pad.buttons[12]?.pressed) || axY < -0.55;
      const dDown = Boolean(pad.buttons[13]?.pressed) || axY > 0.55;
      const dLeft = Boolean(pad.buttons[14]?.pressed) || axX < -0.55;
      const dRight = Boolean(pad.buttons[15]?.pressed) || axX > 0.55;

      if ((dUp || dDown || dLeft || dRight) && now - lastNavTs > 175) {
        lastNavTs = now;
        setActive(true);
        if (isPlayerRef.current) {
          if (dLeft) dispatchKey('ArrowLeft');
          else if (dRight) dispatchKey('ArrowRight');
          else if (dUp) dispatchKey('ArrowUp');
          else if (dDown) dispatchKey('ArrowDown');
        } else {
          if (dLeft) moveFocusSpatial(-1, 0);
          else if (dRight) moveFocusSpatial(1, 0);
          else if (dUp) moveFocusSpatial(0, -1);
          else if (dDown) moveFocusSpatial(0, 1);
        }
      }

      if (justPressed(0)) {
        // A / Cross
        if (isPlayerRef.current) {
          dispatchKey('k');
        } else {
          const el = document.activeElement as HTMLElement | null;
          el?.click();
        }
      }
      if (justPressed(1)) {
        // B / Circle
        dispatchKey('Escape');
      }
      if (justPressed(2)) {
        // X / Square -> Skip Intro / Outro
        dispatchKey('Enter');
      }
      if (justPressed(3)) {
        // Y / Triangle -> Fullscreen
        dispatchKey('f');
      }
      if (justPressed(4)) {
        // LB -> Prev Chapter
        dispatchKey('PageUp');
      }
      if (justPressed(5)) {
        // RB -> Next Chapter
        dispatchKey('PageDown');
      }
      if (justPressed(6)) {
        // LT -> Seek Back
        dispatchKey('ArrowLeft');
      }
      if (justPressed(7)) {
        // RT -> Seek Forward
        dispatchKey('ArrowRight');
      }
      if (justPressed(9)) {
        // Start -> Play / Pause
        dispatchKey('k');
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [enabled, connected]);

  return { connected, active, controllerName };
}
