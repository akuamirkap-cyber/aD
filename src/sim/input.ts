/**
 * Keyboard driving input (physical key codes, so it works on any layout / with caps lock):
 * W / ArrowUp = throttle, S / ArrowDown = brake & reverse, A D / ArrowLeft Right = steer,
 * Space = handbrake. Pressing a driving key while the autopilot drives requests manual control.
 */
const DRIVE = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"]);

export class ManualInput {
  private keys = new Set<string>();
  /** called when a driving key is pressed (the owner decides whether to switch to manual) */
  onDriveKey?: () => void;

  constructor() {
    window.addEventListener("keydown", this.down, { passive: false });
    window.addEventListener("keyup", this.up);
    window.addEventListener("blur", this.clear);
  }

  private down = (e: KeyboardEvent) => {
    if (!DRIVE.has(e.code)) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "SELECT" || tag === "INPUT" || tag === "TEXTAREA") return;
    e.preventDefault(); // no page scrolling on Space / arrows
    if (!this.keys.has(e.code)) {
      this.keys.add(e.code);
      this.onDriveKey?.();
    }
  };

  private up = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private clear = () => {
    this.keys.clear();
  };

  get up_() {
    return this.keys.has("KeyW") || this.keys.has("ArrowUp");
  }
  get down_() {
    return this.keys.has("KeyS") || this.keys.has("ArrowDown");
  }
  get left() {
    return this.keys.has("KeyA") || this.keys.has("ArrowLeft");
  }
  get right() {
    return this.keys.has("KeyD") || this.keys.has("ArrowRight");
  }
  get handbrake() {
    return this.keys.has("Space");
  }

  dispose() {
    window.removeEventListener("keydown", this.down);
    window.removeEventListener("keyup", this.up);
    window.removeEventListener("blur", this.clear);
  }
}
