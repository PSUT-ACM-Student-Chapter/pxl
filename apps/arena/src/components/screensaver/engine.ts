import {
  formatClockParts,
  type MazePlayMode,
  type PongPlayMode,
  type ScreensaverMode,
  type SecretTrigger,
} from "@/lib/screensaver";
import {
  CAT_PALETTES,
  OUTFIT_COUNT,
  PXL_PHOSPHOR_PALETTES,
  drawBalloon,
  drawBug,
  drawCat,
  drawFloppy,
  drawHeart,
  drawPandaBo,
  drawPxl,
  drawShyGhost,
  drawTrophy,
  drawYarnBall,
  type PxlMood,
} from "./sprites";

// ---------------------------------------------------------------------------
// Shared Entities (Particles, Floating Text, Balloons, Panda Bo, Shy Ghost)
// ---------------------------------------------------------------------------

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  gravity: number;
  kind?: "square" | "heart";
};

type ToastLabel = {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
};

type BalloonEntity = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  phase: number;
  scale: number;
};

type CatEntity = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  paletteIdx: number;
  facingLeft: boolean;
  stepTimer: number;
  sleepTimer: number;
  purrTimer: number;
};

type BugEntity = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  kind: "wa" | "tle" | "golden";
  wiggle: number;
};

type YarnEntity = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
};

type FlyingItem = {
  x: number;
  y: number;
  speed: number;
  kind: "pxl" | "floppy" | "balloon";
  phase: number;
  scale: number;
  color: string;
  paletteIdx: number;
};

type PongBrick = {
  x: number;
  y: number;
  w: number;
  h: number;
  label: "WA" | "TLE" | "MLE" | "RE";
  color: string;
  alive: boolean;
};

type Star = {
  x: number;
  y: number;
  z: number;
  kind: "star" | "balloon" | "pxl";
  color: string;
};

type MatrixColumn = {
  x: number;
  y: number;
  speed: number;
  token: string;
  length: number;
};

type MazeCell = { walls: [boolean, boolean, boolean, boolean] }; // top, right, bottom, left

type ClockBox = {
  x: number;
  y: number;
  w: number;
  h: number;
  pulse: number;
  lastSec: number;
  driftPhase: number;
};

export type EngineOptions = {
  mode: ScreensaverMode;
  showClock: boolean;
  speed: number;
  reducedMotion: boolean;
  pongPlayMode?: PongPlayMode;
  mazePlayMode?: MazePlayMode;
  onToast?: (msg: string) => void;
};

const RANK_RAINBOW = ["#808080", "#3ddc5f", "#03a89e", "#38bdf8", "#c084fc", "#f2b134", "#ef4444"];
const MATRIX_TOKENS = ["AC", "O(NlogN)", "1e9+7", "dp[i]", "PXL", ">>", "BFS", "DFS", "0x3f", "++i", "gcd", "ACM"];
const BALLOON_COLORS = ["#3ddc5f", "#0085ca", "#f2b134", "#ec4899", "#a855f7", "#ef4444"];

function rand(min: number, max: number) {
  return min + Math.random() * (max - min);
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

export class ScreensaverEngine {
  private w = 800;
  private h = 600;
  private mode: ScreensaverMode;
  private showClock: boolean;
  private speed: number;
  private reducedMotion: boolean;
  private pongPlayMode: PongPlayMode;
  private mazePlayMode: MazePlayMode;
  private onToast?: (msg: string) => void;

  private elapsed = 0;
  private pointer = { x: -9999, y: -9999, active: false };
  private keys = { w: false, s: false, up: false, down: false };

  // Global FX & Easter eggs
  private particles: Particle[] = [];
  private toasts: ToastLabel[] = [];
  private balloons: BalloonEntity[] = [];
  private rainbowTimer = 0;
  private slowMoTimer = 0;
  private pspspsTimer = 0;
  private leetFlashTimer = 0;
  private lastLeetMinute = -1;
  private goldenBugCooldown = 32;

  // Panda Bo (easter egg character)
  private bo = {
    active: false,
    x: -100,
    y: 0,
    vx: 60,
    waveTimer: 0,
    cooldown: 22,
  };

  // Shy Ghost "Boo" (easter egg character)
  private boo = {
    active: false,
    x: -80,
    y: 120,
    vx: 75,
    vy: 0,
    shy: false,
    scaredPxl: false,
    cooldown: 34,
  };

  // Interactive Living Clock
  private clock: ClockBox = { x: 0, y: 0, w: 230, h: 78, pulse: 0, lastSec: -1, driftPhase: 0 };

  // Shared PXL state (used in cats-bugs & dvd)
  private pxl = {
    x: 200,
    y: 180,
    vx: 155,
    vy: 125,
    scale: 4,
    mood: "happy" as PxlMood,
    moodTimer: 0,
    paletteIdx: 0,
    outfitIdx: null as number | null,
    bounces: 0,
    cornerHits: 0,
    bugsFixed: 0,
    trail: [] as { x: number; y: number; color: string }[],
  };

  // Mode-specific states
  private cats: CatEntity[] = [];
  private yarns: YarnEntity[] = [];
  private bugs: BugEntity[] = [];
  private flying: FlyingItem[] = [];
  private bgStars: { x: number; y: number; tw: number; size: number }[] = [];

  // Pong / Verdict Breakout
  private pong = {
    leftY: 200,
    rightY: 200,
    ballX: 400,
    ballY: 300,
    ballVx: 280,
    ballVy: 170,
    leftScore: 0,
    rightScore: 0,
    bricks: [] as PongBrick[],
  };
  private initialized = false;
  private cachedGrad: CanvasGradient | null = null;
  private cachedClockSec = -1;
  private cachedClockParts = formatClockParts(new Date(0));

  // Matrix
  private matrixCols: MatrixColumn[] = [];
  private matrixPeek = { side: 0, progress: 0, hold: 0, y: 200, active: false, cooldown: 5 };

  // Maze
  private maze = {
    cols: 15,
    rows: 11,
    cellSize: 36,
    offsetX: 0,
    offsetY: 0,
    grid: [] as MazeCell[],
    path: [] as number[],
    stepIndex: 0,
    stepFrac: 0,
    celebrateTimer: 0,
    playerIdx: 0,
    playerFacingLeft: false,
    playerTrail: [0] as number[],
    playerSteps: 0,
  };

  // Starfield
  private stars: Star[] = [];

  constructor(opts: EngineOptions) {
    this.mode = opts.mode;
    this.showClock = opts.showClock;
    this.speed = opts.speed;
    this.reducedMotion = opts.reducedMotion;
    this.pongPlayMode = opts.pongPlayMode ?? "auto";
    this.mazePlayMode = opts.mazePlayMode ?? "auto";
    this.onToast = opts.onToast;
  }

  public setOptions(opts: Partial<EngineOptions>) {
    const modeChanged = opts.mode && opts.mode !== this.mode;
    const mazePlayChanged = opts.mazePlayMode && opts.mazePlayMode !== this.mazePlayMode;
    if (opts.mode) this.mode = opts.mode;
    if (typeof opts.showClock === "boolean") this.showClock = opts.showClock;
    if (typeof opts.speed === "number") this.speed = opts.speed;
    if (typeof opts.reducedMotion === "boolean") this.reducedMotion = opts.reducedMotion;
    if (opts.pongPlayMode) this.pongPlayMode = opts.pongPlayMode;
    if (opts.mazePlayMode) this.mazePlayMode = opts.mazePlayMode;
    if (modeChanged) {
      this.cachedGrad = null;
      this.initMode();
    } else if (mazePlayChanged && this.mode === "maze") {
      this.maze.playerIdx = 0;
      this.maze.playerTrail = [0];
      this.maze.playerSteps = 0;
      this.maze.stepIndex = 0;
      this.maze.stepFrac = 0;
      this.maze.celebrateTimer = 0;
    }
  }

  public regenerateMaze() {
    if (this.mode === "maze") this.buildMaze();
  }

  public moveMaze(dx: number, dy: number) {
    if (this.mode !== "maze" || this.mazePlayMode !== "manual" || this.maze.celebrateTimer > 0) return;
    const { cols, rows, grid } = this.maze;
    if (grid.length === 0) return;
    const cur = this.maze.playerIdx;
    const cx = cur % cols;
    const cy = Math.floor(cur / cols);
    // Wall order: 0=top, 1=right, 2=bottom, 3=left
    const wallIdx = dy === -1 ? 0 : dx === 1 ? 1 : dy === 1 ? 2 : dx === -1 ? 3 : -1;
    if (wallIdx === -1) return;
    if (dx < 0) this.maze.playerFacingLeft = true;
    else if (dx > 0) this.maze.playerFacingLeft = false;

    if (grid[cur].walls[wallIdx]) return;
    const nx = cx + dx;
    const ny = cy + dy;
    if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) return;

    const nextIdx = ny * cols + nx;
    this.maze.playerIdx = nextIdx;
    this.maze.playerSteps++;
    if (this.maze.playerTrail[this.maze.playerTrail.length - 1] !== nextIdx) {
      this.maze.playerTrail.push(nextIdx);
      if (this.maze.playerTrail.length > 400) this.maze.playerTrail.shift();
    }

    const goal = cols * rows - 1;
    if (nextIdx === goal) {
      this.maze.celebrateTimer = 2.4;
      const gx = this.maze.offsetX + (cols - 0.5) * this.maze.cellSize;
      const gy = this.maze.offsetY + (rows - 0.5) * this.maze.cellSize;
      this.spawnBurst(gx, gy, "#fde047", 28, "square");
      this.spawnBurst(gx, gy, "#3ddc5f", 16, "square");
      this.addToast(gx, gy - 20, `CLEARED IN ${this.maze.playerSteps} STEPS!`, "#3ddc5f");
      this.notify(`🏆 Maze cleared in ${this.maze.playerSteps} steps!`);
    }
  }

  public resize(width: number, height: number) {
    const nextW = Math.max(1, width);
    const nextH = Math.max(1, height);
    if (this.initialized && nextW === this.w && nextH === this.h) return;

    this.w = nextW;
    this.h = nextH;
    this.cachedGrad = null;
    this.pxl.scale = this.w < 540 ? 3 : 4;
    this.clock.w = this.w < 540 ? 184 : 236;
    this.clock.h = this.w < 540 ? 64 : 78;
    this.clock.x = clamp(this.clock.x || (this.w - this.clock.w) / 2, 16, Math.max(16, this.w - this.clock.w - 16));
    this.clock.y = clamp(this.clock.y || this.h * 0.1, 16, Math.max(16, this.h - this.clock.h - 90));

    if (!this.initialized) {
      this.initialized = true;
      this.bgStars = Array.from({ length: 70 }, () => ({
        x: Math.random() * this.w,
        y: Math.random() * this.h,
        tw: Math.random() * Math.PI * 2,
        size: Math.random() > 0.75 ? 3 : 2,
      }));
      this.initMode();
      return;
    }

    // Subsequent resizes (e.g. fullscreen toggle, mobile URL bar): preserve active scene/game state.
    for (const s of this.bgStars) {
      s.x = s.x % this.w;
      s.y = s.y % this.h;
    }
    const pw = 16 * this.pxl.scale;
    const ph = 18 * this.pxl.scale;
    this.pxl.x = clamp(this.pxl.x, 8, Math.max(8, this.w - pw - 8));
    this.pxl.y = clamp(this.pxl.y, 8, Math.max(8, this.h - ph - 32));
    if (this.mode === "maze" && this.maze.grid.length > 0) {
      const topPad = this.showClock ? this.clock.h + 28 : 24;
      this.maze.offsetX = Math.round((this.w - this.maze.cols * this.maze.cellSize) / 2);
      this.maze.offsetY = Math.max(topPad, Math.round((this.h - this.maze.rows * this.maze.cellSize) / 2));
    }
  }

  public setPointer(x: number, y: number, active: boolean) {
    this.pointer.x = x;
    this.pointer.y = y;
    this.pointer.active = active;
  }

  public setKey(code: string, down: boolean) {
    if (code === "KeyW") this.keys.w = down;
    if (code === "KeyS") this.keys.s = down;
    if (code === "ArrowUp") this.keys.up = down;
    if (code === "ArrowDown") this.keys.down = down;
  }

  public clearKeys() {
    this.keys.w = false;
    this.keys.s = false;
    this.keys.up = false;
    this.keys.down = false;
  }

  public triggerSecret(trigger: SecretTrigger) {
    if (trigger === "bo") {
      this.summonBo();
      this.notify("🐼 Panda Bo rolled in!");
    } else if (trigger === "boo") {
      this.summonBoo();
      this.notify("👻 Boo appeared! Don't look away...");
    } else if (trigger === "pspsps") {
      this.pspspsTimer = 7;
      for (const c of this.cats) {
        c.sleepTimer = 0;
        c.purrTimer = 3;
      }
      this.spawnBurst(this.pointer.active ? this.pointer.x : this.w / 2, this.h - 60, "#fb7185", 10, "heart");
      this.notify("🐱 pspsps! The cats heard you!");
    } else if (trigger === "ac") {
      this.pxl.mood = "happy";
      this.pxl.moodTimer = 5;
      for (let i = 0; i < 16; i++) {
        this.balloons.push({
          x: rand(40, this.w - 40),
          y: this.h + rand(10, 120),
          vx: rand(-20, 20),
          vy: -rand(75, 145),
          color: i % 2 === 0 ? "#3ddc5f" : BALLOON_COLORS[i % BALLOON_COLORS.length],
          phase: rand(0, Math.PI * 2),
          scale: this.w < 540 ? 2 : 3,
        });
      }
      this.addToast(this.w / 2, this.h * 0.38, "ACCEPTED!", "#3ddc5f");
      this.notify("✅ ACCEPTED! Balloon shower!");
    } else if (trigger === "tle") {
      this.slowMoTimer = 5;
      this.addToast(this.w / 2, this.h * 0.35, "TIME LIMIT EXCEEDED (0.25×)", "#f59e0b");
      this.notify("⏱ TLE! Time slowed to 0.25×");
    } else if (trigger === "wa") {
      this.pxl.mood = "think";
      this.pxl.moodTimer = 4;
      for (let i = 0; i < 6 && this.bugs.length < 24; i++) {
        this.bugs.push({
          x: rand(60, Math.max(80, this.w - 60)),
          y: rand(60, Math.max(100, this.h - 140)),
          vx: rand(-110, 110),
          vy: rand(-90, 90),
          kind: i === 0 ? "golden" : "wa",
          wiggle: rand(0, Math.PI * 2),
        });
      }
      this.addToast(this.w / 2, this.h * 0.38, "WA ON TEST 2 — BUG SWARM!", "#ef4444");
      this.notify("🐛 WA! A swarm of bugs escaped!");
    } else if (trigger === "konami") {
      this.rainbowTimer = 15;
      this.pxl.mood = "wow";
      this.pxl.moodTimer = 6;
      for (let i = 0; i < 20; i++) {
        this.balloons.push({
          x: rand(30, Math.max(50, this.w - 30)),
          y: this.h + rand(0, 160),
          vx: rand(-30, 30),
          vy: -rand(90, 170),
          color: RANK_RAINBOW[i % RANK_RAINBOW.length],
          phase: rand(0, Math.PI * 2),
          scale: 3,
        });
      }
      this.addToast(this.w / 2, this.h * 0.34, "★ GRANDMASTER RAINBOW MODE ★", "#fde047");
      this.notify("🌈 Konami Code! Grandmaster Rainbow Mode!");
    }
  }

  public handleClick(x: number, y: number) {
    const scale = this.pxl.scale;

    // 1. Click Panda Bo?
    if (this.bo.active) {
      const boScale = this.w < 540 ? 3 : 4;
      const boW = 16 * boScale;
      const boH = 16 * boScale;
      if (x >= this.bo.x && x <= this.bo.x + boW && y >= this.bo.y && y <= this.bo.y + boH) {
        this.bo.waveTimer = 2.5;
        this.spawnBurst(x, y, "#fb7185", 8, "heart");
        this.addToast(x, y - 16, "Bo ♥ bamboo!", "#3ddc5f");
        return;
      }
    }

    // 2. Click Shy Ghost?
    if (this.boo.active) {
      const s = scale;
      if (x >= this.boo.x && x <= this.boo.x + 12 * s && y >= this.boo.y && y <= this.boo.y + 12 * s) {
        this.boo.shy = true;
        this.spawnBurst(x, y, "#eef2ff", 10, "square");
        this.addToast(x, y - 14, "eek!", "#c084fc");
        return;
      }
    }

    // 3. Click a cat?
    for (const c of this.cats) {
      const cs = this.w < 540 ? 3 : 4;
      if (x >= c.x && x <= c.x + 14 * cs && y >= c.y && y <= c.y + 11 * cs) {
        c.vy = -260;
        c.sleepTimer = 0;
        c.purrTimer = 2.4;
        this.spawnBurst(x, y, "#fb7185", 6, "heart");
        this.addToast(x, y - 12, "purr ♥", "#fb7185");
        return;
      }
    }

    // 4. Click PXL? Cycle mood + seasonal outfit!
    if (this.mode === "cats-bugs" || this.mode === "dvd") {
      const pw = 16 * scale;
      const ph = 18 * scale;
      if (x >= this.pxl.x && x <= this.pxl.x + pw && y >= this.pxl.y && y <= this.pxl.y + ph) {
        const moods: PxlMood[] = ["happy", "wow", "think", "idle"];
        this.pxl.mood = moods[(moods.indexOf(this.pxl.mood) + 1) % moods.length];
        this.pxl.moodTimer = 4;
        this.pxl.paletteIdx = (this.pxl.paletteIdx + 1) % PXL_PHOSPHOR_PALETTES.length;
        this.pxl.outfitIdx =
          this.pxl.outfitIdx === null
            ? 0
            : this.pxl.outfitIdx + 1 >= OUTFIT_COUNT
              ? null
              : this.pxl.outfitIdx + 1;
        this.spawnBurst(x, y, PXL_PHOSPHOR_PALETTES[this.pxl.paletteIdx].phosphor, 14, "square");
        this.addToast(x, y - 16, "OUTFIT SWAP!", PXL_PHOSPHOR_PALETTES[this.pxl.paletteIdx].phosphor);
        return;
      }
    }

    // 5. Click a bug? Squash it!
    for (let i = this.bugs.length - 1; i >= 0; i--) {
      const b = this.bugs[i];
      if (Math.hypot(x - b.x, y - b.y) < 36) {
        this.squashBug(i);
        return;
      }
    }

    // 6. Empty space: drop a yarn ball near bottom or spawn a bug above!
    if (this.mode === "cats-bugs") {
      if (y > this.h * 0.65 && this.yarns.length < 4) {
        this.yarns.push({
          x,
          y,
          vx: rand(-180, 180),
          vy: -rand(160, 260),
          color: BALLOON_COLORS[Math.floor(Math.random() * BALLOON_COLORS.length)],
        });
        this.spawnBurst(x, y, "#ec4899", 8, "square");
      } else if (this.bugs.length < 12) {
        this.bugs.push({
          x,
          y,
          vx: rand(-100, 100),
          vy: rand(-80, 80),
          kind: Math.random() < 0.15 ? "golden" : Math.random() < 0.5 ? "wa" : "tle",
          wiggle: rand(0, Math.PI * 2),
        });
        this.spawnBurst(x, y, "#f59e0b", 8, "square");
      }
    } else {
      this.spawnBurst(x, y, PXL_PHOSPHOR_PALETTES[this.pxl.paletteIdx].phosphor, 14, "square");
    }
  }

  private notify(msg: string) {
    this.onToast?.(msg);
  }

  private addToast(x: number, y: number, text: string, color: string) {
    this.toasts.push({ x, y, vy: -38, text, color, life: 1.5, maxLife: 1.5 });
  }

  private spawnBurst(x: number, y: number, color: string, count: number, kind: "square" | "heart" = "square") {
    for (let i = 0; i < count && this.particles.length < 260; i++) {
      const angle = rand(0, Math.PI * 2);
      const spd = rand(40, 210);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd - 40,
        size: kind === "heart" ? 2 : Math.floor(rand(3, 7)),
        color,
        life: rand(0.55, 1.1),
        maxLife: 1.1,
        gravity: kind === "heart" ? -30 : 280,
        kind,
      });
    }
  }

  private summonBo() {
    const scale = this.w < 540 ? 3 : 4;
    const fromLeft = Math.random() < 0.5;
    this.bo.active = true;
    this.bo.x = fromLeft ? -16 * scale : this.w + 10;
    this.bo.y = this.h - 28 - 16 * scale;
    this.bo.vx = fromLeft ? 72 : -72;
    this.bo.waveTimer = 1.6;
    this.bo.cooldown = rand(36, 58);
  }

  private summonBoo() {
    const fromLeft = Math.random() < 0.5;
    this.boo.active = true;
    this.boo.x = fromLeft ? -60 : this.w + 20;
    this.boo.y = rand(70, Math.max(120, this.h * 0.55));
    this.boo.vx = fromLeft ? 85 : -85;
    this.boo.vy = 0;
    this.boo.shy = false;
    this.boo.scaredPxl = false;
    this.boo.cooldown = rand(42, 70);
  }

  private initMode() {
    const floorY = this.h - 24;
    const catScale = this.w < 540 ? 3 : 4;

    if (this.mode === "cats-bugs") {
      this.cats = CAT_PALETTES.map((_, i) => ({
        x: this.w * (0.22 + i * 0.28),
        y: floorY - 11 * catScale,
        vx: (i % 2 === 0 ? 1 : -1) * rand(55, 95),
        vy: 0,
        paletteIdx: i,
        facingLeft: i % 2 === 1,
        stepTimer: rand(0, 1),
        sleepTimer: 0,
        purrTimer: 0,
      }));
      this.yarns = [
        { x: this.w * 0.5, y: floorY - 40, vx: 150, vy: -180, color: "#ec4899" },
      ];
      this.bugs = Array.from({ length: 5 }, (_, i) => ({
        x: rand(60, Math.max(80, this.w - 60)),
        y: rand(60, Math.max(120, this.h - 160)),
        vx: rand(-95, 95),
        vy: rand(-75, 75),
        kind: i % 2 === 0 ? "wa" : "tle",
        wiggle: rand(0, Math.PI * 2),
      }));
      this.pxl.x = this.w * 0.35;
      this.pxl.y = this.h * 0.32;
      this.pxl.vx = 130;
      this.pxl.vy = 90;
    } else if (this.mode === "dvd") {
      this.pxl.x = rand(40, Math.max(60, this.w - 16 * this.pxl.scale - 40));
      this.pxl.y = rand(40, Math.max(60, this.h - 18 * this.pxl.scale - 40));
      const spd = this.w < 540 ? 145 : 195;
      this.pxl.vx = (Math.random() < 0.5 ? 1 : -1) * spd;
      this.pxl.vy = (Math.random() < 0.5 ? 1 : -1) * (spd * 0.82);
      this.pxl.trail = [];
    } else if (this.mode === "flying") {
      const count = this.w < 540 ? 12 : 20;
      this.flying = Array.from({ length: count }, (_, i) => {
        const kind = i % 3 === 0 ? "pxl" : i % 3 === 1 ? "floppy" : "balloon";
        return {
          x: rand(0, this.w),
          y: rand(0, this.h),
          speed: rand(55, 130),
          kind,
          phase: rand(0, Math.PI * 2),
          scale: kind === "pxl" ? (this.w < 540 ? 2 : 3) : this.w < 540 ? 2 : 3,
          color: BALLOON_COLORS[i % BALLOON_COLORS.length],
          paletteIdx: i % PXL_PHOSPHOR_PALETTES.length,
        };
      });
    } else if (this.mode === "pong") {
      this.pong.leftY = this.h / 2;
      this.pong.rightY = this.h / 2;
      this.pong.ballX = this.w / 2;
      this.pong.ballY = this.h / 2;
      this.pong.ballVx = (Math.random() < 0.5 ? 1 : -1) * 290;
      this.pong.ballVy = rand(-170, 170);
      this.spawnPongBricks();
    } else if (this.mode === "matrix") {
      const colW = this.w < 540 ? 28 : 34;
      const count = Math.ceil(this.w / colW);
      this.matrixCols = Array.from({ length: count }, (_, i) => ({
        x: i * colW + 8,
        y: rand(-this.h, this.h),
        speed: rand(90, 240),
        token: MATRIX_TOKENS[i % MATRIX_TOKENS.length],
        length: Math.floor(rand(6, 15)),
      }));
    } else if (this.mode === "maze") {
      this.buildMaze();
    } else if (this.mode === "starfield") {
      const count = this.w < 540 ? 110 : 180;
      this.stars = Array.from({ length: count }, (_, i) => ({
        x: rand(-this.w, this.w),
        y: rand(-this.h, this.h),
        z: rand(10, this.w),
        kind: i % 28 === 0 ? "pxl" : i % 16 === 0 ? "balloon" : "star",
        color: BALLOON_COLORS[i % BALLOON_COLORS.length],
      }));
    }
  }

  private spawnPongBricks() {
    const labels: ("WA" | "TLE" | "MLE" | "RE")[] = ["WA", "TLE", "MLE", "RE"];
    const colors = { WA: "#ef4444", TLE: "#f59e0b", MLE: "#a855f7", RE: "#ec4899" };
    const cols = 3;
    const rows = 5;
    const bw = this.w < 540 ? 44 : 58;
    const bh = 24;
    const gap = 8;
    const totalW = cols * bw + (cols - 1) * gap;
    const totalH = rows * bh + (rows - 1) * gap;
    const startX = (this.w - totalW) / 2;
    const startY = (this.h - totalH) / 2;
    const bricks: PongBrick[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const label = labels[(r + c) % labels.length];
        bricks.push({
          x: startX + c * (bw + gap),
          y: startY + r * (bh + gap),
          w: bw,
          h: bh,
          label,
          color: colors[label],
          alive: true,
        });
      }
    }
    this.pong.bricks = bricks;
  }

  private buildMaze() {
    const cellSize = this.w < 540 ? 28 : 38;
    const topPad = this.showClock ? this.clock.h + 32 : 28;
    const availH = Math.max(cellSize * 4, this.h - topPad - 44);
    const cols = clamp(Math.floor((this.w - 48) / cellSize), 7, 25);
    const rows = clamp(Math.floor(availH / cellSize), 4, 15);
    const grid: MazeCell[] = Array.from({ length: cols * rows }, () => ({
      walls: [true, true, true, true],
    }));

    // Recursive backtracker
    const visited = new Uint8Array(cols * rows);
    const stack = [0];
    visited[0] = 1;
    const dirs = [
      { dx: 0, dy: -1, w: 0, opp: 2 },
      { dx: 1, dy: 0, w: 1, opp: 3 },
      { dx: 0, dy: 1, w: 2, opp: 0 },
      { dx: -1, dy: 0, w: 3, opp: 1 },
    ];
    while (stack.length > 0) {
      const cur = stack[stack.length - 1];
      const cx = cur % cols;
      const cy = Math.floor(cur / cols);
      const neighbors: { next: number; w: number; opp: number }[] = [];
      for (const d of dirs) {
        const nx = cx + d.dx;
        const ny = cy + d.dy;
        if (nx >= 0 && nx < cols && ny >= 0 && ny < rows) {
          const idx = ny * cols + nx;
          if (!visited[idx]) neighbors.push({ next: idx, w: d.w, opp: d.opp });
        }
      }
      if (neighbors.length === 0) {
        stack.pop();
      } else {
        const pick = neighbors[Math.floor(Math.random() * neighbors.length)];
        grid[cur].walls[pick.w] = false;
        grid[pick.next].walls[pick.opp] = false;
        visited[pick.next] = 1;
        stack.push(pick.next);
      }
    }

    // BFS shortest path from 0 to cols*rows - 1
    const goal = cols * rows - 1;
    const parent = new Int32Array(cols * rows).fill(-1);
    const q = [0];
    parent[0] = 0;
    for (let head = 0; head < q.length; head++) {
      const cur = q[head];
      if (cur === goal) break;
      const cx = cur % cols;
      const cy = Math.floor(cur / cols);
      for (const d of dirs) {
        if (grid[cur].walls[d.w]) continue;
        const nx = cx + d.dx;
        const ny = cy + d.dy;
        const idx = ny * cols + nx;
        if (parent[idx] === -1) {
          parent[idx] = cur;
          q.push(idx);
        }
      }
    }
    const path: number[] = [];
    for (let cur = goal; cur !== 0 && cur !== -1; cur = parent[cur]) path.push(cur);
    path.push(0);
    path.reverse();

    this.maze = {
      cols,
      rows,
      cellSize,
      offsetX: Math.round((this.w - cols * cellSize) / 2),
      offsetY: Math.max(topPad, Math.round(topPad + (availH - rows * cellSize) / 2)),
      grid,
      path,
      stepIndex: 0,
      stepFrac: 0,
      celebrateTimer: 0,
      playerIdx: 0,
      playerFacingLeft: false,
      playerTrail: [0],
      playerSteps: 0,
    };
  }

  private squashBug(index: number) {
    const b = this.bugs[index];
    this.bugs.splice(index, 1);
    this.pxl.bugsFixed++;
    this.pxl.mood = "happy";
    this.pxl.moodTimer = 1.6;
    if (b.kind === "golden") {
      this.spawnBurst(b.x, b.y, "#fde047", 26, "square");
      this.spawnBurst(b.x, b.y, "#3ddc5f", 14, "square");
      this.addToast(b.x, b.y - 12, "★ GOLDEN AC! +100 ★", "#fde047");
    } else {
      this.spawnBurst(b.x, b.y, "#3ddc5f", 12, "square");
      this.addToast(b.x, b.y - 10, b.kind === "wa" ? "WA → AC!" : "TLE → AC!", "#3ddc5f");
    }
  }

  public update(rawDt: number, now: Date) {
    const clampedDt = Math.min(0.05, Math.max(0.001, rawDt));
    const motionFactor = this.reducedMotion ? 0.45 : 1;
    const slowFactor = this.slowMoTimer > 0 ? 0.25 : 1;
    const rainbowBoost = this.rainbowTimer > 0 ? 1.45 : 1;
    const dt = clampedDt * this.speed * motionFactor * slowFactor * rainbowBoost;

    this.elapsed += dt;
    if (this.rainbowTimer > 0) this.rainbowTimer = Math.max(0, this.rainbowTimer - clampedDt);
    if (this.slowMoTimer > 0) this.slowMoTimer = Math.max(0, this.slowMoTimer - clampedDt);
    if (this.pspspsTimer > 0) this.pspspsTimer = Math.max(0, this.pspspsTimer - clampedDt);
    if (this.leetFlashTimer > 0) this.leetFlashTimer = Math.max(0, this.leetFlashTimer - clampedDt);
    if (this.pxl.moodTimer > 0) {
      this.pxl.moodTimer = Math.max(0, this.pxl.moodTimer - clampedDt);
      if (this.pxl.moodTimer === 0) this.pxl.mood = "idle";
    }

    // Living Clock tick (pulses & nudges every second; cache formatted parts per second!)
    const sec = now.getSeconds();
    if (sec !== this.cachedClockSec) {
      this.cachedClockSec = sec;
      this.cachedClockParts = formatClockParts(now);
    }
    const clockParts = this.cachedClockParts;
    if (sec !== this.clock.lastSec) {
      this.clock.lastSec = sec;
      this.clock.pulse = 1;
      if (this.showClock) {
        // Gentle per-second micro-sparkle from the ticking seconds
        this.particles.push({
          x: this.clock.x + this.clock.w - 22,
          y: this.clock.y + 18,
          vx: rand(-22, 22),
          vy: -rand(25, 55),
          size: 3,
          color: this.rainbowTimer > 0 ? RANK_RAINBOW[sec % RANK_RAINBOW.length] : "#3ddc5f",
          life: 0.45,
          maxLife: 0.45,
          gravity: 80,
          kind: "square",
        });
      }
    }
    this.clock.pulse = Math.max(0, this.clock.pulse - clampedDt * 3.5);
    this.clock.driftPhase += dt * 0.55;
    // Gentle orbital float around upper-center so cats & PXL can interact with it
    const targetClockX = (this.w - this.clock.w) / 2 + Math.sin(this.clock.driftPhase) * Math.min(70, this.w * 0.08);
    const targetClockY =
      (this.mode === "cats-bugs" ? this.h * 0.22 : this.h * 0.1) +
      Math.cos(this.clock.driftPhase * 1.3) * 14 -
      this.clock.pulse * 5;
    this.clock.x += (targetClockX - this.clock.x) * Math.min(1, clampedDt * 4);
    this.clock.y += (targetClockY - this.clock.y) * Math.min(1, clampedDt * 4);

    // 13:37 Easter egg
    if (clockParts.isLeetTime && this.lastLeetMinute !== now.getMinutes()) {
      this.lastLeetMinute = now.getMinutes();
      this.leetFlashTimer = 4;
      this.addToast(this.w / 2, this.h * 0.3, "13:37 — LEET TIME!", "#3ddc5f");
      this.spawnBurst(this.w / 2, this.h * 0.35, "#3ddc5f", 24, "square");
    }

    // Witching hour (3:00-4:00 AM): sleepy PXL
    if (clockParts.isWitchingHour && this.pxl.moodTimer === 0) {
      this.pxl.mood = "sleepy";
    }

    // Update mode
    if (this.mode === "cats-bugs") this.updateCatsBugs(dt, clockParts.isWitchingHour);
    else if (this.mode === "dvd") this.updateDvd(dt);
    else if (this.mode === "flying") this.updateFlying(dt);
    else if (this.mode === "pong") this.updatePong(dt);
    else if (this.mode === "matrix") this.updateMatrix(dt);
    else if (this.mode === "maze") this.updateMaze(dt);
    else if (this.mode === "starfield") this.updateStarfield(dt);

    // Update global easter egg characters: Panda Bo & Shy Ghost
    this.updateBo(dt);
    this.updateBoo(dt, clockParts.isWitchingHour);
    this.updateBalloons(dt);
    this.updateParticles(clampedDt);
  }

  private updateCatsBugs(dt: number, witchingHour: boolean) {
    const floorY = this.h - 24;
    const catScale = this.w < 540 ? 3 : 4;
    const catW = 14 * catScale;
    const catH = 11 * catScale;

    // Maintain bugs
    this.goldenBugCooldown -= dt;
    if (this.goldenBugCooldown <= 0) {
      this.goldenBugCooldown = rand(45, 75);
      this.bugs.push({
        x: rand(50, this.w - 50),
        y: rand(50, Math.max(100, this.h - 180)),
        vx: rand(-150, 150),
        vy: rand(-120, 120),
        kind: "golden",
        wiggle: 0,
      });
    }
    if (this.bugs.length < 4 && Math.random() < dt * 1.4) {
      this.bugs.push({
        x: rand(50, this.w - 50),
        y: rand(50, Math.max(100, this.h - 180)),
        vx: rand(-90, 90),
        vy: rand(-70, 70),
        kind: Math.random() < 0.5 ? "wa" : "tle",
        wiggle: rand(0, Math.PI * 2),
      });
    }

    // Update bugs (dart around & avoid the clock box)
    for (const b of this.bugs) {
      b.wiggle += dt * 14;
      b.vx += Math.sin(b.wiggle * 0.7) * 80 * dt;
      b.vy += Math.cos(b.wiggle * 0.6) * 80 * dt;
      const maxSpd = b.kind === "golden" ? 185 : 120;
      const spd = Math.hypot(b.vx, b.vy);
      if (spd > maxSpd) {
        b.vx = (b.vx / spd) * maxSpd;
        b.vy = (b.vy / spd) * maxSpd;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.x < 24 || b.x > this.w - 36) {
        b.vx *= -1;
        b.x = clamp(b.x, 24, this.w - 36);
      }
      if (b.y < 24 || b.y > floorY - 75) {
        b.vy *= -1;
        b.y = clamp(b.y, 24, floorY - 75);
      }
    }

    // PXL hunts nearest bug (prioritizing Golden Bug!)
    const pw = 16 * this.pxl.scale;
    const ph = 18 * this.pxl.scale;
    const pcx = this.pxl.x + pw / 2;
    const pcy = this.pxl.y + ph / 2;

    let targetBugIdx = -1;
    let bestScore = Infinity;
    for (let i = 0; i < this.bugs.length; i++) {
      const d = Math.hypot(this.bugs[i].x - pcx, this.bugs[i].y - pcy);
      const score = this.bugs[i].kind === "golden" ? d * 0.45 : d;
      if (score < bestScore) {
        bestScore = score;
        targetBugIdx = i;
      }
    }

    if (targetBugIdx !== -1) {
      const tb = this.bugs[targetBugIdx];
      const dx = tb.x - pcx;
      const dy = tb.y - pcy;
      const dist = Math.hypot(dx, dy) || 1;
      const desiredSpd = 215;
      this.pxl.vx += ((dx / dist) * desiredSpd - this.pxl.vx) * Math.min(1, dt * 3.8);
      this.pxl.vy += ((dy / dist) * desiredSpd - this.pxl.vy) * Math.min(1, dt * 3.8);
      if (dist < Math.max(pw, ph) * 0.52) {
        this.squashBug(targetBugIdx);
      }
    }

    this.pxl.x = clamp(this.pxl.x + this.pxl.vx * dt, 10, this.w - pw - 10);
    this.pxl.y = clamp(this.pxl.y + this.pxl.vy * dt, 10, floorY - ph - 36);

    // Bounce PXL off the living clock slightly so it interacts with it
    if (this.showClock) {
      this.bounceRectOffClock(this.pxl, pw, ph);
    }

    // Update Yarn Balls on the bottom floor
    for (const y of this.yarns) {
      y.vy += 540 * dt;
      y.x += y.vx * dt;
      y.y += y.vy * dt;
      if (y.y > floorY - 24) {
        y.y = floorY - 24;
        y.vy = -Math.abs(y.vy) * 0.68;
        if (Math.abs(y.vy) < 40) y.vy = 0;
        y.vx *= 0.985;
      }
      if (y.x < 18 || y.x > this.w - 34) {
        y.vx *= -0.85;
        y.x = clamp(y.x, 18, this.w - 34);
      }
      // Keep ball lively so cats always have something to bat
      if (Math.abs(y.vx) < 25 && y.y >= floorY - 26 && Math.random() < dt * 0.7) {
        y.vx = (Math.random() < 0.5 ? 1 : -1) * rand(90, 170);
        y.vy = -rand(110, 190);
      }
    }

    // Update Cats along the bottom floor (chasing yarn ball or pspsps cursor!)
    const mainYarn = this.yarns[0];
    for (const c of this.cats) {
      c.stepTimer += dt * 7;
      if (c.purrTimer > 0) c.purrTimer = Math.max(0, c.purrTimer - dt);

      if (this.pspspsTimer > 0) {
        const tx = this.pointer.active ? this.pointer.x : this.w / 2;
        const dx = tx - (c.x + catW / 2);
        c.vx += (clamp(dx * 2.2, -210, 210) - c.vx) * Math.min(1, dt * 5);
        c.sleepTimer = 0;
      } else if (witchingHour && c.sleepTimer <= 0 && Math.random() < dt * 0.25) {
        c.sleepTimer = rand(6, 12);
      } else if (c.sleepTimer > 0) {
        c.sleepTimer = Math.max(0, c.sleepTimer - dt);
        c.vx *= 0.9;
      } else if (mainYarn) {
        const dx = mainYarn.x - (c.x + catW / 2);
        const targetVx = clamp(dx * 1.4, -145, 145);
        c.vx += (targetVx - c.vx) * Math.min(1, dt * 2.5);
        // Bat the yarn ball when close!
        if (Math.abs(dx) < catW * 0.7 && Math.abs(mainYarn.y - (c.y + catH * 0.5)) < 48) {
          mainYarn.vx = (dx >= 0 ? 1 : -1) * rand(170, 290);
          mainYarn.vy = -rand(180, 310);
          if (c.y >= floorY - catH - 2) c.vy = -rand(150, 230);
          this.spawnBurst(mainYarn.x, mainYarn.y, mainYarn.color, 5, "square");
        }
      }

      // React to the ticking clock pulse with an occasional playful hop
      if (this.clock.pulse > 0.92 && c.sleepTimer === 0 && c.y >= floorY - catH - 2 && Math.random() < 0.08) {
        c.vy = -rand(160, 240);
      }

      c.vy += 680 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;

      if (c.y >= floorY - catH) {
        c.y = floorY - catH;
        c.vy = 0;
      }
      if (c.x < 10) {
        c.x = 10;
        c.vx = Math.abs(c.vx);
      } else if (c.x > this.w - catW - 10) {
        c.x = this.w - catW - 10;
        c.vx = -Math.abs(c.vx);
      }
      if (Math.abs(c.vx) > 8) c.facingLeft = c.vx < 0;
    }
  }

  private bounceRectOffClock(obj: { x: number; y: number; vx: number; vy: number }, ow: number, oh: number) {
    const c = this.clock;
    if (obj.x + ow > c.x && obj.x < c.x + c.w && obj.y + oh > c.y && obj.y < c.y + c.h) {
      const overlapL = obj.x + ow - c.x;
      const overlapR = c.x + c.w - obj.x;
      const overlapT = obj.y + oh - c.y;
      const overlapB = c.y + c.h - obj.y;
      const minOverlap = Math.min(overlapL, overlapR, overlapT, overlapB);
      if (minOverlap === overlapL || minOverlap === overlapR) {
        obj.vx *= -1;
        obj.x = minOverlap === overlapL ? c.x - ow : c.x + c.w;
      } else {
        obj.vy *= -1;
        obj.y = minOverlap === overlapT ? c.y - oh : c.y + c.h;
      }
      this.clock.pulse = 1;
    }
  }

  private updateDvd(dt: number) {
    const pw = 16 * this.pxl.scale;
    const ph = 18 * this.pxl.scale;

    this.pxl.x += this.pxl.vx * dt;
    this.pxl.y += this.pxl.vy * dt;

    let hitX = false;
    let hitY = false;
    if (this.pxl.x <= 0) {
      this.pxl.x = 0;
      this.pxl.vx = Math.abs(this.pxl.vx);
      hitX = true;
    } else if (this.pxl.x + pw >= this.w) {
      this.pxl.x = this.w - pw;
      this.pxl.vx = -Math.abs(this.pxl.vx);
      hitX = true;
    }

    if (this.pxl.y <= 0) {
      this.pxl.y = 0;
      this.pxl.vy = Math.abs(this.pxl.vy);
      hitY = true;
    } else if (this.pxl.y + ph >= this.h) {
      this.pxl.y = this.h - ph;
      this.pxl.vy = -Math.abs(this.pxl.vy);
      hitY = true;
    }

    if (hitX || hitY) {
      this.pxl.bounces++;
      this.pxl.paletteIdx = (this.pxl.paletteIdx + 1) % PXL_PHOSPHOR_PALETTES.length;
      const pal = PXL_PHOSPHOR_PALETTES[this.pxl.paletteIdx];
      const moods: PxlMood[] = ["idle", "happy", "think", "wow"];
      this.pxl.mood = moods[this.pxl.bounces % moods.length];
      this.pxl.moodTimer = 2.5;
      this.spawnBurst(this.pxl.x + pw / 2, this.pxl.y + ph / 2, pal.phosphor, 10, "square");

      // Exact corner hit (within 10px of both walls)
      const nearX = this.pxl.x < 10 || this.pxl.x + pw > this.w - 10;
      const nearY = this.pxl.y < 10 || this.pxl.y + ph > this.h - 10;
      if (nearX && nearY) {
        this.pxl.cornerHits++;
        this.pxl.mood = "wow";
        this.pxl.moodTimer = 5;
        for (let i = 0; i < 4; i++) {
          this.spawnBurst(this.pxl.x + pw / 2, this.pxl.y + ph / 2, BALLOON_COLORS[i], 14, "square");
        }
        this.addToast(this.w / 2, this.h * 0.42, "★ CORNER HIT!! ★", "#fde047");
      }
    }

    if (this.showClock) {
      this.bounceRectOffClock(this.pxl, pw, ph);
    }

    // Subtle phosphor echo trail (continuously updates & shifts)
    const trailCol =
      this.rainbowTimer > 0
        ? RANK_RAINBOW[Math.floor(this.elapsed * 12) % RANK_RAINBOW.length]
        : PXL_PHOSPHOR_PALETTES[this.pxl.paletteIdx].phosphor;
    this.pxl.trail.push({ x: this.pxl.x, y: this.pxl.y, color: trailCol });
    if (this.pxl.trail.length > 10) this.pxl.trail.shift();
  }

  private updateFlying(dt: number) {
    for (const f of this.flying) {
      f.phase += dt * 8;
      f.x -= f.speed * dt;
      f.y += f.speed * 0.48 * dt;
      if (f.x < -100 || f.y > this.h + 100) {
        if (Math.random() < 0.5) {
          f.x = rand(0, this.w + 80);
          f.y = -80;
        } else {
          f.x = this.w + 80;
          f.y = rand(-40, this.h * 0.75);
        }
      }
    }
  }

  private updatePong(dt: number) {
    const padH = this.w < 540 ? 64 : 84;
    const margin = this.w < 540 ? 28 : 48;

    // Left PXL paddle: P1 in "1p" (W/S, ↑/↓, or pointer) or "2p" (W/S), AI in "auto".
    if (this.pongPlayMode === "1p") {
      const moveUp = this.keys.w || this.keys.up;
      const moveDown = this.keys.s || this.keys.down;
      if (moveUp) this.pong.leftY -= 380 * dt;
      if (moveDown) this.pong.leftY += 380 * dt;
      if (this.pointer.active && !moveUp && !moveDown) {
        this.pong.leftY += (this.pointer.y - this.pong.leftY) * Math.min(1, dt * 14);
      }
    } else if (this.pongPlayMode === "2p") {
      if (this.keys.w) this.pong.leftY -= 380 * dt;
      if (this.keys.s) this.pong.leftY += 380 * dt;
    } else {
      const target = this.pong.ballVx < 0 ? this.pong.ballY : this.h / 2;
      this.pong.leftY += clamp(target - this.pong.leftY, -290 * dt, 290 * dt);
    }
    this.pong.leftY = clamp(this.pong.leftY, padH / 2 + 12, this.h - padH / 2 - 12);

    // Right PXL paddle: P2 in "2p" (↑/↓), AI in "auto" and "1p".
    if (this.pongPlayMode === "2p") {
      if (this.keys.up) this.pong.rightY -= 380 * dt;
      if (this.keys.down) this.pong.rightY += 380 * dt;
    } else {
      const rTarget = this.pong.ballVx > 0 ? this.pong.ballY : this.h / 2;
      const aiSpeed = this.pongPlayMode === "1p" ? 265 : 280;
      this.pong.rightY += clamp(rTarget - this.pong.rightY, -aiSpeed * dt, aiSpeed * dt);
    }
    this.pong.rightY = clamp(this.pong.rightY, padH / 2 + 12, this.h - padH / 2 - 12);

    // Ball
    this.pong.ballX += this.pong.ballVx * dt;
    this.pong.ballY += this.pong.ballVy * dt;

    if (this.pong.ballY < 14 || this.pong.ballY > this.h - 14) {
      this.pong.ballVy *= -1;
      this.pong.ballY = clamp(this.pong.ballY, 14, this.h - 14);
    }

    // Paddle hits
    if (
      this.pong.ballVx < 0 &&
      this.pong.ballX <= margin + 26 &&
      this.pong.ballX >= margin - 10 &&
      Math.abs(this.pong.ballY - this.pong.leftY) < padH / 2 + 10
    ) {
      this.pong.ballVx = Math.abs(this.pong.ballVx) * 1.03;
      this.pong.ballVy = (this.pong.ballY - this.pong.leftY) * 5.2;
      this.spawnBurst(this.pong.ballX, this.pong.ballY, "#3ddc5f", 8, "square");
    }
    if (
      this.pong.ballVx > 0 &&
      this.pong.ballX >= this.w - margin - 26 &&
      this.pong.ballX <= this.w - margin + 10 &&
      Math.abs(this.pong.ballY - this.pong.rightY) < padH / 2 + 10
    ) {
      this.pong.ballVx = -Math.abs(this.pong.ballVx) * 1.03;
      this.pong.ballVy = (this.pong.ballY - this.pong.rightY) * 5.2;
      this.spawnBurst(this.pong.ballX, this.pong.ballY, "#38bdf8", 8, "square");
    }

    // Clamp max ball speed
    this.pong.ballVx = clamp(this.pong.ballVx, -520, 520);
    this.pong.ballVy = clamp(this.pong.ballVy, -360, 360);

    // Brick hits
    let remaining = 0;
    for (const br of this.pong.bricks) {
      if (!br.alive) continue;
      remaining++;
      if (
        this.pong.ballX + 8 > br.x &&
        this.pong.ballX - 8 < br.x + br.w &&
        this.pong.ballY + 8 > br.y &&
        this.pong.ballY - 8 < br.y + br.h
      ) {
        br.alive = false;
        this.pong.ballVx *= -1;
        this.spawnBurst(br.x + br.w / 2, br.y + br.h / 2, br.color, 12, "square");
        this.addToast(br.x + br.w / 2, br.y, `${br.label} SMASHED!`, "#3ddc5f");
        break;
      }
    }
    if (remaining === 0) {
      this.spawnPongBricks();
      this.addToast(this.w / 2, this.h * 0.35, "ALL VERDICTS CLEARED!", "#3ddc5f");
    }

    // Score reset
    if (this.pong.ballX < -20) {
      this.pong.rightScore++;
      this.pong.ballX = this.w / 2;
      this.pong.ballY = this.h / 2;
      this.pong.ballVx = 280;
      this.pong.ballVy = rand(-150, 150);
    } else if (this.pong.ballX > this.w + 20) {
      this.pong.leftScore++;
      this.pong.ballX = this.w / 2;
      this.pong.ballY = this.h / 2;
      this.pong.ballVx = -280;
      this.pong.ballVy = rand(-150, 150);
    }
  }

  private updateMatrix(dt: number) {
    for (const c of this.matrixCols) {
      c.y += c.speed * dt;
      if (c.y - c.length * 24 > this.h) {
        c.y = rand(-220, -20);
        c.token = MATRIX_TOKENS[Math.floor(Math.random() * MATRIX_TOKENS.length)];
        c.speed = rand(90, 240);
      }
    }
    // Periodic PXL peek from side
    if (!this.matrixPeek.active) {
      this.matrixPeek.cooldown -= dt;
      if (this.matrixPeek.cooldown <= 0) {
        this.matrixPeek.active = true;
        this.matrixPeek.side = Math.random() < 0.5 ? 0 : 1;
        this.matrixPeek.y = rand(80, Math.max(140, this.h - 140));
        this.matrixPeek.progress = 0;
        this.matrixPeek.hold = 2.2;
      }
    } else {
      if (this.matrixPeek.hold > 0) {
        this.matrixPeek.progress = Math.min(1, this.matrixPeek.progress + dt * 2.4);
        if (this.matrixPeek.progress >= 1) this.matrixPeek.hold -= dt;
      } else {
        this.matrixPeek.progress -= dt * 2.4;
        if (this.matrixPeek.progress <= 0) {
          this.matrixPeek.active = false;
          this.matrixPeek.cooldown = rand(5, 11);
        }
      }
    }
  }

  private updateMaze(dt: number) {
    if (this.maze.celebrateTimer > 0) {
      this.maze.celebrateTimer -= dt;
      if (this.maze.celebrateTimer <= 0) this.buildMaze();
      return;
    }
    if (this.mazePlayMode === "manual") return;
    this.maze.stepFrac += dt * 6.5;
    while (this.maze.stepFrac >= 1 && this.maze.stepIndex < this.maze.path.length - 1) {
      this.maze.stepFrac -= 1;
      this.maze.stepIndex++;
    }
    if (this.maze.stepIndex >= this.maze.path.length - 1) {
      this.maze.celebrateTimer = 2.4;
      const gx = this.maze.offsetX + (this.maze.cols - 0.5) * this.maze.cellSize;
      const gy = this.maze.offsetY + (this.maze.rows - 0.5) * this.maze.cellSize;
      this.spawnBurst(gx, gy, "#fde047", 24, "square");
      this.addToast(gx, gy - 20, "BFS SOLVED! AC!", "#3ddc5f");
    }
  }

  private updateStarfield(dt: number) {
    const spd = 290 * dt;
    for (const s of this.stars) {
      s.z -= spd;
      if (s.z <= 8) {
        s.x = rand(-this.w, this.w);
        s.y = rand(-this.h, this.h);
        s.z = this.w;
      }
    }
  }

  private updateBo(dt: number) {
    const scale = this.w < 540 ? 3 : 4;
    if (!this.bo.active) {
      this.bo.cooldown -= dt;
      if (this.bo.cooldown <= 0) this.summonBo();
      return;
    }
    if (this.bo.waveTimer > 0) this.bo.waveTimer = Math.max(0, this.bo.waveTimer - dt);
    this.bo.y = this.h - 24 - 16 * scale - Math.abs(Math.sin(this.elapsed * 6)) * 5;
    this.bo.x += this.bo.vx * dt;
    if ((this.bo.vx > 0 && this.bo.x > this.w + 90) || (this.bo.vx < 0 && this.bo.x < -120)) {
      this.bo.active = false;
    }
  }

  private updateBoo(dt: number, witchingHour: boolean) {
    if (!this.boo.active) {
      this.boo.cooldown -= dt * (witchingHour ? 2 : 1);
      if (this.boo.cooldown <= 0) this.summonBoo();
      return;
    }
    const cx = this.boo.x + 24;
    const cy = this.boo.y + 24;
    const cursorDist = this.pointer.active ? Math.hypot(this.pointer.x - cx, this.pointer.y - cy) : 9999;
    this.boo.shy = cursorDist < 155;

    if (!this.boo.shy) {
      this.boo.x += this.boo.vx * dt;
      this.boo.y += Math.sin(this.elapsed * 3.5) * 32 * dt;
      // Startle PXL when sneaking close!
      if (!this.boo.scaredPxl && (this.mode === "cats-bugs" || this.mode === "dvd")) {
        const pd = Math.hypot(this.pxl.x - this.boo.x, this.pxl.y - this.boo.y);
        if (pd < 110) {
          this.boo.scaredPxl = true;
          this.pxl.mood = "wow";
          this.pxl.moodTimer = 2.5;
          this.addToast(this.boo.x + 20, this.boo.y - 12, "BOO!!", "#eef2ff");
        }
      }
    }
    if ((this.boo.vx > 0 && this.boo.x > this.w + 90) || (this.boo.vx < 0 && this.boo.x < -110)) {
      this.boo.active = false;
    }
  }

  private updateBalloons(dt: number) {
    for (let i = this.balloons.length - 1; i >= 0; i--) {
      const b = this.balloons[i];
      b.phase += dt * 3;
      b.x += (b.vx + Math.sin(b.phase) * 18) * dt;
      b.y += b.vy * dt;
      if (b.y < -80) this.balloons.splice(i, 1);
    }
  }

  private updateParticles(dt: number) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    for (let i = this.toasts.length - 1; i >= 0; i--) {
      const t = this.toasts[i];
      t.life -= dt;
      if (t.life <= 0) {
        this.toasts.splice(i, 1);
        continue;
      }
      t.y += t.vy * dt;
    }
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  public render(ctx: CanvasRenderingContext2D, now: Date) {
    ctx.imageSmoothingEnabled = false;

    // Deep retro CRT backdrop (cached per resize/mode)
    if (!this.cachedGrad) {
      const grad = ctx.createRadialGradient(
        this.w / 2,
        this.h / 2,
        40,
        this.w / 2,
        this.h / 2,
        Math.max(this.w, this.h) * 0.78,
      );
      grad.addColorStop(0, this.mode === "matrix" ? "#071a0e" : "#0b172a");
      grad.addColorStop(1, "#050914");
      this.cachedGrad = grad;
    }
    ctx.fillStyle = this.cachedGrad;
    ctx.fillRect(0, 0, this.w, this.h);

    // Subtle twinkling stars in non-starfield/matrix modes
    if (this.mode !== "starfield" && this.mode !== "matrix") {
      ctx.save();
      ctx.fillStyle = "#cfe8f7";
      for (const s of this.bgStars) {
        ctx.globalAlpha = 0.22 + 0.38 * Math.abs(Math.sin(this.elapsed * 1.4 + s.tw));
        ctx.fillRect(Math.round(s.x), Math.round(s.y), s.size, s.size);
      }
      ctx.restore();
    }

    // Mode layer
    if (this.mode === "cats-bugs") this.renderCatsBugs(ctx);
    else if (this.mode === "dvd") this.renderDvd(ctx);
    else if (this.mode === "flying") this.renderFlying(ctx);
    else if (this.mode === "pong") this.renderPong(ctx);
    else if (this.mode === "matrix") this.renderMatrix(ctx);
    else if (this.mode === "maze") this.renderMaze(ctx);
    else if (this.mode === "starfield") this.renderStarfield(ctx);

    // Living Interactive Clock
    if (this.showClock) this.renderClock(ctx, now);

    // Global Easter Egg characters on top
    if (this.bo.active) {
      const boScale = this.w < 540 ? 3 : 4;
      drawPandaBo(ctx, {
        x: this.bo.x,
        y: this.bo.y,
        scale: boScale,
        wave: this.bo.waveTimer > 0 || Math.sin(this.elapsed * 5) > 0.6,
        flipX: this.bo.vx < 0,
      });
    }
    if (this.boo.active) {
      drawShyGhost(ctx, {
        x: this.boo.x,
        y: this.boo.y,
        scale: this.w < 540 ? 3 : 4,
        shy: this.boo.shy,
        flipX: this.boo.vx < 0,
      });
    }

    // Floating Balloons (AC / Konami)
    for (const b of this.balloons) {
      drawBalloon(ctx, b.x, b.y, b.scale, b.color);
    }

    // Particles & Floating Labels
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
      if (p.kind === "heart") {
        drawHeart(ctx, p.x, p.y, p.size, p.color);
      } else {
        ctx.fillStyle = p.color;
        ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
      }
      ctx.restore();
    }

    ctx.save();
    ctx.textAlign = "center";
    ctx.font = `bold ${this.w < 540 ? 11 : 13}px "Press Start 2P", monospace`;
    for (const t of this.toasts) {
      ctx.globalAlpha = clamp(t.life / t.maxLife, 0, 1);
      ctx.fillStyle = "#050914";
      ctx.fillText(t.text, Math.round(t.x) + 2, Math.round(t.y) + 2);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, Math.round(t.x), Math.round(t.y));
    }
    ctx.restore();

    // TLE Slow-mo CRT tint
    if (this.slowMoTimer > 0) {
      ctx.save();
      ctx.strokeStyle = "rgba(245, 158, 11, 0.55)";
      ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, this.w - 6, this.h - 6);
      ctx.restore();
    }
  }

  private renderCatsBugs(ctx: CanvasRenderingContext2D) {
    const floorY = this.h - 24;
    const catScale = this.w < 540 ? 3 : 4;

    // Retro pixel floor strip
    ctx.fillStyle = "#0f2a1a";
    ctx.fillRect(0, floorY, this.w, 24);
    ctx.fillStyle = "#3ddc5f";
    ctx.fillRect(0, floorY, this.w, 3);
    // Subtle floor tiles
    ctx.fillStyle = "rgba(61, 220, 95, 0.14)";
    for (let x = 0; x < this.w; x += 32) {
      ctx.fillRect(x, floorY + 6, 16, 4);
    }

    // Bugs
    const step = Math.floor(this.elapsed * 10) % 2 === 0;
    for (const b of this.bugs) {
      drawBug(ctx, { x: b.x - 14, y: b.y - 10, scale: this.w < 540 ? 2 : 3, kind: b.kind, step });
    }

    // PXL chasing bugs
    const pal = PXL_PHOSPHOR_PALETTES[this.pxl.paletteIdx];
    const blink = Math.floor(this.elapsed * 2) % 9 === 0;
    drawPxl(ctx, {
      x: this.pxl.x,
      y: this.pxl.y + Math.sin(this.elapsed * 6) * 3,
      scale: this.pxl.scale,
      mood: this.pxl.mood,
      blink,
      flipX: this.pxl.vx < 0,
      crtColor: pal.crt,
      phosphorColor: this.rainbowTimer > 0 ? RANK_RAINBOW[Math.floor(this.elapsed * 10) % RANK_RAINBOW.length] : pal.phosphor,
      outfitIndex: this.pxl.outfitIdx,
    });

    // Yarn Balls
    for (const y of this.yarns) {
      drawYarnBall(ctx, y.x - 12, y.y - 12, this.w < 540 ? 2 : 3, y.color);
    }

    // Cats playing along the floor
    for (const c of this.cats) {
      const pose =
        c.sleepTimer > 0
          ? "sleep"
          : c.vy < -20
            ? "jump"
            : Math.floor(c.stepTimer) % 2 === 0
              ? "walk1"
              : "walk2";
      drawCat(ctx, {
        x: c.x,
        y: c.y,
        scale: catScale,
        palette: CAT_PALETTES[c.paletteIdx],
        pose,
        flipX: c.facingLeft,
      });
      if (c.sleepTimer > 0) {
        ctx.fillStyle = "#cfe8f7";
        ctx.font = '11px "Press Start 2P", monospace';
        const drift = Math.sin(this.elapsed * 2.5 + c.paletteIdx) * 5;
        ctx.fillText("zZz", c.x + 28, c.y + 4 + drift);
      } else if (c.purrTimer > 0) {
        drawHeart(ctx, c.x + 18, c.y - 16 - Math.sin(this.elapsed * 6) * 3, 2);
      }
    }

    // Subtle top-left bug counter
    ctx.save();
    ctx.fillStyle = "rgba(61, 220, 95, 0.75)";
    ctx.font = '10px "Press Start 2P", monospace';
    ctx.fillText(`BUGS FIXED: ${this.pxl.bugsFixed}`, 18, 28);
    ctx.restore();
  }

  private renderDvd(ctx: CanvasRenderingContext2D) {
    const pal = PXL_PHOSPHOR_PALETTES[this.pxl.paletteIdx];

    // Phosphor echo trail
    for (let i = 0; i < this.pxl.trail.length; i++) {
      const t = this.pxl.trail[i];
      ctx.save();
      ctx.globalAlpha = ((i + 1) / this.pxl.trail.length) * 0.22;
      drawPxl(ctx, {
        x: t.x,
        y: t.y,
        scale: this.pxl.scale,
        mood: this.pxl.mood,
        crtColor: pal.crt,
        phosphorColor: t.color,
        glow: false,
      });
      ctx.restore();
    }

    drawPxl(ctx, {
      x: this.pxl.x,
      y: this.pxl.y,
      scale: this.pxl.scale,
      mood: this.pxl.mood,
      blink: Math.floor(this.elapsed * 2) % 10 === 0,
      crtColor: pal.crt,
      phosphorColor: this.rainbowTimer > 0 ? RANK_RAINBOW[Math.floor(this.elapsed * 10) % RANK_RAINBOW.length] : pal.phosphor,
      outfitIndex: this.pxl.outfitIdx,
    });

    // Bounce & corner counter
    ctx.save();
    ctx.fillStyle = "rgba(207, 232, 247, 0.72)";
    ctx.font = '10px "Press Start 2P", monospace';
    ctx.fillText(`BOUNCES: ${this.pxl.bounces}   CORNERS: ${this.pxl.cornerHits}`, 18, 28);
    ctx.restore();
  }

  private renderFlying(ctx: CanvasRenderingContext2D) {
    for (const f of this.flying) {
      if (f.kind === "pxl") {
        const pal = PXL_PHOSPHOR_PALETTES[f.paletteIdx];
        drawPxl(ctx, {
          x: f.x,
          y: f.y,
          scale: f.scale,
          mood: "happy",
          crtColor: pal.crt,
          phosphorColor: pal.phosphor,
          wings: f.phase,
        });
      } else if (f.kind === "floppy") {
        drawFloppy(ctx, f.x, f.y, f.scale);
      } else {
        drawBalloon(ctx, f.x, f.y, f.scale, f.color);
      }
    }
  }

  private renderPong(ctx: CanvasRenderingContext2D) {
    const padH = this.w < 540 ? 64 : 84;
    const margin = this.w < 540 ? 28 : 48;

    // Dashed center court line
    ctx.fillStyle = "rgba(61, 220, 95, 0.25)";
    for (let y = 16; y < this.h - 16; y += 22) {
      ctx.fillRect(this.w / 2 - 2, y, 4, 12);
    }

    // Center Verdict Bricks
    ctx.font = '10px "Press Start 2P", monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const br of this.pong.bricks) {
      if (!br.alive) continue;
      ctx.fillStyle = br.color;
      ctx.fillRect(br.x, br.y, br.w, br.h);
      ctx.strokeStyle = "#13162b";
      ctx.lineWidth = 2;
      ctx.strokeRect(br.x, br.y, br.w, br.h);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(br.label, br.x + br.w / 2, br.y + br.h / 2 + 1);
    }

    // Paddles + Mini PXL pilots
    ctx.fillStyle = "#3ddc5f";
    ctx.fillRect(margin, this.pong.leftY - padH / 2, 10, padH);
    drawPxl(ctx, { x: margin - 14, y: this.pong.leftY - 18, scale: 2, mood: "happy", glow: false });

    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(this.w - margin - 10, this.pong.rightY - padH / 2, 10, padH);
    drawPxl(ctx, {
      x: this.w - margin - 16,
      y: this.pong.rightY - 18,
      scale: 2,
      mood: "think",
      flipX: true,
      crtColor: "#0b2238",
      phosphorColor: "#38bdf8",
      glow: false,
    });

    // Ball
    ctx.save();
    ctx.shadowColor = "#3ddc5f";
    ctx.shadowBlur = 12;
    ctx.fillStyle = "#f5f0e3";
    ctx.fillRect(Math.round(this.pong.ballX - 7), Math.round(this.pong.ballY - 7), 14, 14);
    ctx.restore();

    // Score & player labels along bottom (never obscured by top HUD docks)
    ctx.fillStyle = "rgba(207, 232, 247, 0.85)";
    ctx.font = '14px "Press Start 2P", monospace';
    ctx.textAlign = "center";
    ctx.fillText(`${this.pong.leftScore}  :  ${this.pong.rightScore}`, this.w / 2, this.h - 22);
    ctx.font = '9px "Press Start 2P", monospace';
    const leftLabel = this.pongPlayMode === "auto" ? "CPU" : this.pongPlayMode === "1p" ? "P1 (W/S · MOUSE)" : "P1 (W/S)";
    const rightLabel = this.pongPlayMode === "2p" ? "P2 (↑/↓)" : "CPU";
    ctx.fillStyle = "rgba(61, 220, 95, 0.85)";
    ctx.textAlign = "left";
    ctx.fillText(leftLabel, margin, this.h - 22);
    ctx.fillStyle = "rgba(56, 189, 248, 0.85)";
    ctx.textAlign = "right";
    ctx.fillText(rightLabel, this.w - margin, this.h - 22);
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
  }

  private renderMatrix(ctx: CanvasRenderingContext2D) {
    ctx.save();
    ctx.font = `bold ${this.w < 540 ? 15 : 18}px "VT323", monospace`;
    for (const c of this.matrixCols) {
      for (let i = 0; i < c.length; i++) {
        const yy = c.y - i * 22;
        if (yy < -20 || yy > this.h + 20) continue;
        if (i === 0) {
          ctx.globalAlpha = 1;
          ctx.fillStyle = "#d1fae5";
        } else if (this.rainbowTimer > 0) {
          ctx.globalAlpha = 1 - i / c.length;
          ctx.fillStyle = RANK_RAINBOW[i % RANK_RAINBOW.length];
        } else {
          ctx.globalAlpha = (1 - i / c.length) * 0.85;
          ctx.fillStyle = "#3ddc5f";
        }
        ctx.fillText(c.token, c.x, yy);
      }
    }
    ctx.restore();

    // Peeking PXL
    if (this.matrixPeek.active) {
      const sc = this.w < 540 ? 3 : 4;
      const pw = 16 * sc;
      const offset = this.matrixPeek.progress * (pw * 0.78);
      const x = this.matrixPeek.side === 0 ? -pw + offset : this.w - offset;
      drawPxl(ctx, { x, y: this.matrixPeek.y, scale: sc, mood: "happy", flipX: this.matrixPeek.side === 1 });
    }
  }

  private renderMaze(ctx: CanvasRenderingContext2D) {
    const { cols, rows, cellSize, offsetX, offsetY, grid, path, stepIndex, stepFrac, playerIdx, playerTrail, playerSteps, playerFacingLeft } = this.maze;
    const isManual = this.mazePlayMode === "manual";

    // Glowing trail behind PXL (BFS path in auto, player breadcrumbs in manual)
    ctx.save();
    ctx.strokeStyle = isManual ? "rgba(56, 189, 248, 0.45)" : "rgba(61, 220, 95, 0.45)";
    ctx.lineWidth = Math.max(4, cellSize * 0.24);
    ctx.lineCap = "round";
    ctx.beginPath();
    const trail = isManual ? playerTrail : path;
    const limit = isManual ? trail.length - 1 : Math.min(stepIndex, trail.length - 1);
    for (let i = 0; i <= limit && i < trail.length; i++) {
      const idx = trail[i];
      const cx = offsetX + (idx % cols + 0.5) * cellSize;
      const cy = offsetY + (Math.floor(idx / cols) + 0.5) * cellSize;
      if (i === 0) ctx.moveTo(cx, cy);
      else ctx.lineTo(cx, cy);
    }
    ctx.stroke();
    ctx.restore();

    // Maze walls
    ctx.save();
    ctx.strokeStyle = "#3ddc5f";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < grid.length; i++) {
      const x = offsetX + (i % cols) * cellSize;
      const y = offsetY + Math.floor(i / cols) * cellSize;
      const w = grid[i].walls;
      if (w[0]) { ctx.moveTo(x, y); ctx.lineTo(x + cellSize, y); }
      if (w[1]) { ctx.moveTo(x + cellSize, y); ctx.lineTo(x + cellSize, y + cellSize); }
      if (w[2]) { ctx.moveTo(x, y + cellSize); ctx.lineTo(x + cellSize, y + cellSize); }
      if (w[3]) { ctx.moveTo(x, y); ctx.lineTo(x, y + cellSize); }
    }
    ctx.stroke();
    ctx.restore();

    // Goal trophy
    const gx = offsetX + (cols - 1) * cellSize + cellSize * 0.22;
    const gy = offsetY + (rows - 1) * cellSize + cellSize * 0.22;
    drawTrophy(ctx, gx, gy, Math.max(2, Math.floor(cellSize / 16)));

    // PXL runner
    const sc = Math.max(1.5, Math.floor(cellSize / 18));
    if (isManual) {
      const px = offsetX + (playerIdx % cols + 0.5) * cellSize;
      const py = offsetY + (Math.floor(playerIdx / cols) + 0.5) * cellSize;
      drawPxl(ctx, {
        x: px - 8 * sc,
        y: py - 9 * sc,
        scale: sc,
        mood: this.maze.celebrateTimer > 0 ? "wow" : "happy",
        flipX: playerFacingLeft,
        crtColor: "#0b2238",
        phosphorColor: "#38bdf8",
      });
      ctx.save();
      ctx.fillStyle = "rgba(56, 189, 248, 0.88)";
      ctx.font = '10px "Press Start 2P", monospace';
      ctx.fillText(`MANUAL · STEPS: ${playerSteps}`, 16, this.h - 14);
      ctx.restore();
    } else if (path.length > 0) {
      const curIdx = path[Math.min(stepIndex, path.length - 1)];
      const nextIdx = path[Math.min(stepIndex + 1, path.length - 1)];
      const x1 = offsetX + (curIdx % cols + 0.5) * cellSize;
      const y1 = offsetY + (Math.floor(curIdx / cols) + 0.5) * cellSize;
      const x2 = offsetX + (nextIdx % cols + 0.5) * cellSize;
      const y2 = offsetY + (Math.floor(nextIdx / cols) + 0.5) * cellSize;
      const px = x1 + (x2 - x1) * stepFrac;
      const py = y1 + (y2 - y1) * stepFrac;
      drawPxl(ctx, {
        x: px - 8 * sc,
        y: py - 9 * sc,
        scale: sc,
        mood: this.maze.celebrateTimer > 0 ? "wow" : "happy",
        flipX: x2 < x1,
      });
    }
  }

  private renderStarfield(ctx: CanvasRenderingContext2D) {
    const cx = this.w / 2;
    const cy = this.h / 2;
    for (const s of this.stars) {
      const k = 280 / s.z;
      const sx = cx + s.x * k;
      const sy = cy + s.y * k;
      if (sx < -60 || sx > this.w + 60 || sy < -60 || sy > this.h + 60) continue;
      const size = clamp((1 - s.z / this.w) * 5, 1, 5);

      if (s.kind === "pxl" && s.z < this.w * 0.65) {
        drawPxl(ctx, { x: sx, y: sy, scale: Math.max(1, Math.round(size * 0.7)), mood: "wow", glow: false });
      } else if (s.kind === "balloon" && s.z < this.w * 0.7) {
        drawBalloon(ctx, sx, sy, Math.max(1, Math.round(size * 0.65)), s.color);
      } else {
        ctx.fillStyle = this.rainbowTimer > 0 ? s.color : size > 3 ? "#3ddc5f" : "#cfe8f7";
        ctx.fillRect(Math.round(sx), Math.round(sy), Math.round(size), Math.round(size));
      }
    }
  }

  private renderClock(ctx: CanvasRenderingContext2D, now: Date) {
    const sec = now.getSeconds();
    if (sec !== this.cachedClockSec) {
      this.cachedClockSec = sec;
      this.cachedClockParts = formatClockParts(now);
    }
    const parts = this.cachedClockParts;
    const { x, y, w, h, pulse } = this.clock;
    const rx = Math.round(x);
    const ry = Math.round(y);
    const accent =
      this.leetFlashTimer > 0 || this.rainbowTimer > 0
        ? RANK_RAINBOW[Math.floor(this.elapsed * 10) % RANK_RAINBOW.length]
        : "#3ddc5f";

    ctx.save();
    // Crisp retro window shadow + CRT panel
    ctx.fillStyle = "rgba(5, 9, 20, 0.78)";
    ctx.fillRect(rx + 4, ry + 4, w, h);
    ctx.fillStyle = "rgba(15, 42, 26, 0.86)";
    ctx.fillRect(rx, ry, w, h);
    ctx.strokeStyle = accent;
    ctx.lineWidth = pulse > 0.4 ? 3 : 2;
    ctx.strokeRect(rx, ry, w, h);

    // Time digits (pulses slightly on each second)
    ctx.textAlign = "center";
    ctx.shadowColor = accent;
    ctx.shadowBlur = 8 + pulse * 8;
    ctx.fillStyle = accent;
    ctx.font = `${this.w < 540 ? 17 : 21}px "Press Start 2P", monospace`;
    const colon = now.getSeconds() % 2 === 0 ? ":" : " ";
    ctx.fillText(`${parts.hours}${colon}${parts.minutes}:${parts.seconds}`, rx + w / 2, ry + (this.w < 540 ? 37 : 44));

    // Date & status subline
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(207, 232, 247, 0.78)";
    ctx.font = `${this.w < 540 ? 8 : 9}px "Press Start 2P", monospace`;
    const sub = parts.isWitchingHour ? `${parts.dateLabel} · zZz` : `${parts.dateLabel} · PXL`;
    ctx.fillText(sub, rx + w / 2, ry + h - 13);
    ctx.restore();
  }
}
