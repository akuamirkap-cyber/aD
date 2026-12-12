import { useEffect, useRef } from "react";
import type { WeatherMode } from "../sim/theme";

export interface WindshieldState {
  kmh: number;
  grime: number;
  splash: number;
  drift: number;
}

interface Drop {
  x: number; // 0..1 normalized screen width
  y: number; // 0..1 normalized screen height
  r: number; // px radius (at 1080p ref)
  vx: number;
  vy: number;
  alpha: number;
  muddy: number; // 0 = clear water, 1 = muddy brown droplet
  streak: number;
}

interface Props {
  active: boolean;
  weather: WeatherMode;
  night: boolean;
  wipersOn: boolean;
  cockpitStyle?: "car" | "horizon";
  stateRef: React.MutableRefObject<WindshieldState>;
}

/**
 * Cockpit windshield raindrop, muddy puddle splash, subtle laminated glass reflection & articulated dual wiper overlay.
 * Physically erases drops inside the wiper blades' swept arcs on every pass!
 */
export function CockpitWindshield({ active, weather, night, wipersOn, cockpitStyle = "car", stateRef }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const drops: Drop[] = [];
    const maxDrops = weather === "wet" ? 190 : weather === "snow" ? 110 : 75;
    let wiperPhase = 0;
    let prevAngleL = 0;
    let prevAngleR = 0;
    let smearAlpha = 0;
    let lastT = performance.now();
    let raf = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.floor(window.innerWidth * dpr));
      const h = Math.max(1, Math.floor(window.innerHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    resize();
    window.addEventListener("resize", resize);

    // Seed initial subtle raindrops if entering cockpit in Wet mode
    if (weather === "wet") {
      for (let i = 0; i < 65; i++) {
        drops.push({
          x: Math.random(),
          y: Math.random() * 0.92,
          r: 1.8 + Math.random() * 4.2,
          vx: 0,
          vy: 0,
          alpha: 0.45 + Math.random() * 0.4,
          muddy: Math.random() * 0.25,
          streak: 0,
        });
      }
    }

    const inWiperArc = (
      px: number,
      py: number,
      pivotX: number,
      pivotY: number,
      rMin: number,
      rMax: number,
      a0: number,
      a1: number
    ) => {
      const dx = px - pivotX;
      const dy = py - pivotY;
      const dist = Math.hypot(dx, dy);
      if (dist < rMin || dist > rMax) return false;
      const ang = Math.atan2(dy, dx);
      const lo = Math.min(a0, a1) - 0.04;
      const hi = Math.max(a0, a1) + 0.04;
      return ang >= lo && ang <= hi;
    };

    const drawBlade = (
      w: number,
      h: number,
      pivotX: number,
      pivotY: number,
      armLen: number,
      bladeLen: number,
      angle: number,
      sweepVel: number
    ) => {
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const midX = pivotX + ca * armLen;
      const midY = pivotY + sa * armLen;
      const tip0X = pivotX + ca * (armLen - bladeLen * 0.44);
      const tip0Y = pivotY + sa * (armLen - bladeLen * 0.44);
      const tip1X = pivotX + ca * (armLen + bladeLen * 0.56);
      const tip1Y = pivotY + sa * (armLen + bladeLen * 0.56);

      // Subtle motion-blurred wet smear ribbon behind the moving blade
      if (weather === "wet" && Math.abs(sweepVel) > 0.25 && smearAlpha > 0.02) {
        const trail = -Math.sign(sweepVel) * 0.075;
        ctx.save();
        ctx.beginPath();
        ctx.arc(pivotX, pivotY, armLen + bladeLen * 0.54, angle, angle + trail, trail < 0);
        ctx.arc(pivotX, pivotY, Math.max(12, armLen - bladeLen * 0.42), angle + trail, angle, trail >= 0);
        ctx.closePath();
        ctx.fillStyle = night
          ? `rgba(145,175,215,${(smearAlpha * 0.07).toFixed(3)})`
          : `rgba(225,238,248,${(smearAlpha * 0.09).toFixed(3)})`;
        ctx.fill();
        ctx.restore();
      }

      const scale = Math.max(0.75, Math.min(w, h) / 800);
      // Metal wiper arm
      ctx.save();
      ctx.lineCap = "round";
      ctx.strokeStyle = night ? "rgba(8,10,14,0.92)" : "rgba(18,20,24,0.88)";
      ctx.lineWidth = 4.6 * scale;
      ctx.beginPath();
      ctx.moveTo(pivotX, pivotY);
      ctx.lineTo(midX, midY);
      ctx.stroke();

      // Articulated aero rubber blade
      ctx.strokeStyle = night ? "rgba(5,7,10,0.96)" : "rgba(12,14,18,0.94)";
      ctx.lineWidth = 7.2 * scale;
      ctx.beginPath();
      ctx.moveTo(tip0X, tip0Y);
      ctx.lineTo(tip1X, tip1Y);
      ctx.stroke();

      // Subtle glossy edge highlight along rubber blade
      ctx.strokeStyle = night ? "rgba(140,175,220,0.16)" : "rgba(255,255,255,0.16)";
      ctx.lineWidth = 1.4 * scale;
      ctx.beginPath();
      ctx.moveTo(tip0X, tip0Y - 1.5 * scale);
      ctx.lineTo(tip1X, tip1Y - 1.5 * scale);
      ctx.stroke();
      ctx.restore();
    };

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.004, (now - lastT) / 1000));
      lastT = now;

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const st = stateRef.current;
      const speed01 = Math.min(1.5, Math.max(0, st.kmh / 110));
      const scale = Math.max(0.75, Math.min(w, h) / 900);

      // Windshield is crystal clear — no dark tint veil, no rectangular glare bands across A-pillars/roof.
      // Droplets, puddle splashes, and articulated wipers render cleanly on top.

      // 2. Spawn raindrops / puddle muddy splashes / dust specks / snowflakes
      if (weather === "wet") {
        // Steady post-rain drizzle + road mist
        const rate = (18 + speed01 * 28 + st.splash * 180) * dt;
        const n = Math.floor(rate) + (Math.random() < rate % 1 ? 1 : 0);
        for (let i = 0; i < n && drops.length < maxDrops; i++) {
          const isSplash = st.splash > 0.22 && Math.random() < 0.72;
          drops.push({
            x: isSplash ? 0.1 + Math.random() * 0.8 : Math.random(),
            y: isSplash ? 0.28 + Math.random() * 0.68 : Math.random() * 0.88,
            r: isSplash ? 3.5 + Math.random() * 7.8 : 1.6 + Math.random() * 3.8,
            vx: isSplash ? (Math.random() - 0.5) * 0.14 : 0,
            vy: isSplash ? -(0.12 + Math.random() * 0.24) : 0,
            alpha: isSplash ? 0.72 + Math.random() * 0.24 : 0.42 + Math.random() * 0.42,
            muddy: isSplash ? 0.35 + Math.random() * 0.55 : Math.random() * 0.22,
            streak: isSplash ? 1.5 : 0,
          });
        }
      } else if (weather === "snow") {
        const rate = (12 + speed01 * 22) * dt;
        const n = Math.floor(rate) + (Math.random() < rate % 1 ? 1 : 0);
        for (let i = 0; i < n && drops.length < maxDrops; i++) {
          drops.push({
            x: Math.random(),
            y: Math.random() * 0.88,
            r: 1.5 + Math.random() * 3.2,
            vx: 0,
            vy: 0,
            alpha: 0.35 + Math.random() * 0.45,
            muddy: 0,
            streak: 0,
          });
        }
      } else if (st.grime > 0.08 && Math.abs(st.drift) > 0.14) {
        // Subtle dust flecks kicking onto the glass edges during big gravel drifts
        const rate = (5 + Math.abs(st.drift) * 14) * dt;
        if (Math.random() < rate && drops.length < maxDrops) {
          const side = Math.random() < 0.5 ? Math.random() * 0.28 : 0.72 + Math.random() * 0.28;
          drops.push({
            x: side,
            y: 0.12 + Math.random() * 0.82,
            r: 1.2 + Math.random() * 2.8,
            vx: 0,
            vy: 0,
            alpha: 0.25 + Math.random() * 0.35,
            muddy: 1,
            streak: 0,
          });
        }
      }

      // 3. Articulated wiper kinematics (active in Wet & Snow when enabled, or quick clean pulse)
      const activeSweep = wipersOn && (weather === "wet" || weather === "snow");
      const pivotLX = w * 0.26;
      const pivotRX = w * 0.68;
      const pivotY = h * 1.08;
      const armLen = Math.min(w * 0.36, h * 0.56);
      const bladeLen = armLen * 0.72;

      const restAng = -0.16; // parked flat near right-bottom cowl
      const peakAng = -Math.PI + 0.48; // sweeps generously across driver field of view

      let angleL = restAng;
      let angleR = restAng;
      let sweepVel = 0;

      if (activeSweep) {
        const freq = weather === "wet" ? (st.splash > 0.2 ? 3.2 : 1.75 + speed01 * 0.55) : 1.05;
        wiperPhase += dt * freq;
        const s = 0.5 - 0.5 * Math.cos(wiperPhase * Math.PI * 2);
        // Smooth ease with brief natural dwell at the parked bottom end
        const eased = Math.pow(s, 1.35);
        angleL = restAng + (peakAng - restAng) * eased;
        angleR = restAng + (peakAng + 0.12 - restAng) * eased;
        sweepVel = (angleL - prevAngleL) / dt;
        smearAlpha = Math.min(1, smearAlpha * 0.92 + (st.splash > 0.15 ? 0.4 : 0.08));
      } else {
        smearAlpha *= 0.9;
      }

      // 4. Step & draw droplets (and erase those wiped by either moving wiper blade!)
      const rMin = Math.max(10, armLen - bladeLen * 0.46);
      const rMax = armLen + bladeLen * 0.58;

      for (let i = drops.length - 1; i >= 0; i--) {
        const d = drops[i];
        const px = d.x * w;
        const py = d.y * h;

        if (activeSweep && Math.abs(sweepVel) > 0.08) {
          if (
            inWiperArc(px, py, pivotLX, pivotY, rMin, rMax, prevAngleL, angleL) ||
            inWiperArc(px, py, pivotRX, pivotY, rMin, rMax, prevAngleR, angleR)
          ) {
            drops.splice(i, 1);
            continue;
          }
        }

        if (weather === "wet") {
          // Airflow pushes water droplets UP and diagonally across glass at high speed; gravity pulls down slow
          const airPush = (speed01 - 0.32) * (0.04 + d.r * 0.012);
          d.vy = d.vy * 0.92 - airPush * dt * 2.2;
          d.vx = d.vx * 0.92 + st.drift * speed01 * 0.045 * dt;
          d.x += d.vx * dt;
          d.y += d.vy * dt;
          d.streak = Math.min(24 * scale, Math.hypot(d.vx, d.vy) * h * 0.055);
          d.alpha -= dt * 0.032;
        } else if (weather === "snow") {
          d.y -= speed01 * 0.012 * dt;
          d.alpha -= dt * 0.085; // snowflakes gently melt on warm windshield
        } else {
          d.alpha -= dt * 0.025;
        }

        if (d.alpha <= 0.02 || d.y < -0.05 || d.y > 1.05 || d.x < -0.05 || d.x > 1.05) {
          drops.splice(i, 1);
          continue;
        }

        const rr = d.r * scale;
        if (weather === "wet") {
          // Tail streak behind racing droplet
          if (d.streak > 1.8) {
            ctx.strokeStyle =
              d.muddy > 0.4
                ? `rgba(112,86,58,${(d.alpha * 0.35).toFixed(3)})`
                : `rgba(215,232,248,${(d.alpha * 0.28).toFixed(3)})`;
            ctx.lineWidth = Math.max(1, rr * 0.65);
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(px - d.vx * w * 0.06, py - d.vy * h * 0.06);
            ctx.stroke();
          }
          // Glossy refracting droplet bead
          ctx.beginPath();
          ctx.arc(px, py, rr, 0, Math.PI * 2);
          if (d.muddy > 0.36) {
            const mr = night ? 52 : 96;
            const mg = night ? 40 : 72;
            const mb = night ? 28 : 48;
            ctx.fillStyle = `rgba(${mr},${mg},${mb},${(d.alpha * 0.58).toFixed(3)})`;
          } else {
            ctx.fillStyle = night
              ? `rgba(140,175,220,${(d.alpha * 0.24).toFixed(3)})`
              : `rgba(210,228,245,${(d.alpha * 0.30).toFixed(3)})`;
          }
          ctx.fill();
          ctx.strokeStyle = night
            ? `rgba(210,232,255,${(d.alpha * 0.42).toFixed(3)})`
            : `rgba(255,255,255,${(d.alpha * 0.55).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.8, rr * 0.22);
          ctx.stroke();

          // Tiny bright specular glint dot inside the water bead
          ctx.fillStyle = `rgba(255,255,255,${(d.alpha * 0.72).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px - rr * 0.28, py - rr * 0.28, Math.max(0.6, rr * 0.28), 0, Math.PI * 2);
          ctx.fill();
        } else if (weather === "snow") {
          ctx.fillStyle = night
            ? `rgba(195,215,240,${(d.alpha * 0.55).toFixed(3)})`
            : `rgba(248,251,255,${(d.alpha * 0.72).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px, py, rr, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Subtle dry gravel / terracotta dust speck near edges
          const col = weather === "dry2" ? "172,116,72" : "148,128,100";
          ctx.fillStyle = `rgba(${col},${(d.alpha * 0.48).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px, py, rr, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 5. Render dual articulated wiper blades during Wet/Snow weather
      if (weather === "wet" || weather === "snow") {
        drawBlade(w, h, pivotLX, pivotY, armLen, bladeLen, angleL, sweepVel);
        drawBlade(w, h, pivotRX, pivotY, armLen * 0.94, bladeLen * 0.92, angleR, sweepVel);
      }

      prevAngleL = angleL;
      prevAngleR = angleR;
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [active, weather, night, wipersOn, cockpitStyle, stateRef]);

  if (!active) return null;
  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 z-10 h-full w-full"
    />
  );
}
