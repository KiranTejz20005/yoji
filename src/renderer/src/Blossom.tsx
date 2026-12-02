// The yoji blossom over first run's welcome: yoji.sh's flower, drawn live with WebGL2 (blossom/live.ts) from the still, which is
// the loop's first frame, so the handover can't be seen. It plays only while the window shows, and stays the still with reduced
// motion, without WebGL2, or if the GPU drops it.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import still from './assets/blossom.png';

export function Blossom(): ReactElement {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!('WebGL2RenderingContext' in window) || !window.matchMedia || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let gone = false, raf = 0, t = 0, last = 0;
    let view: { draw: (t: number) => unknown; dispose: () => void } | null = null;
    let play = (): void => undefined;
    const start = async () => {
      const [{ mountLive }, { createEffect, PERIOD }] = await Promise.all([import('./blossom/live'), import('./blossom/model')]);
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
      if (gone || !canvas.current) return;
      const effect = createEffect({ transparent: true });
      const mounted = mountLive(canvas.current, effect, { ss: devicePixelRatio >= 3 ? 1 : 2, onLost: () => setLive(false), onRestored: () => setLive(true) });
      if (!mounted || gone) return mounted?.dispose();
      view = mounted;
      mounted.draw(0);
      setLive(true);
      const frame = (now: number) => {
        t = (t + Math.min(now - last, 100) / 1000) % PERIOD;
        last = now;
        mounted.draw(t);
        raf = requestAnimationFrame(frame);
      };
      play = () => {
        if (!document.hidden && !raf) {
          last = performance.now();
          raf = requestAnimationFrame(frame);
        } else if (document.hidden && raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      };
      play();
    };
    const sync = () => play();
    document.addEventListener('visibilitychange', sync);
    start().catch(() => setLive(false));
    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', sync);
      view?.dispose();
    };
  }, []);
  return (
    <div className={`fr-blossom ${live ? 'live' : ''}`} aria-hidden="true">
      <img src={still} alt="" />
      <canvas ref={canvas} />
    </div>
  );
}
