
import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { Play, Pause, RotateCcw, Gauge, Brain, BarChart3, Zap, TrendingUp, Info } from "lucide-react";

export default function App() {
  const GRID_SIZE = 16;
  const CELL = 20;
  const CANVAS = GRID_SIZE * CELL;

  const HP = useMemo(
    () => ({
      learningRate: 0.01,
      discount: 0.99,
      epsilonStart: 1.0,
      epsilonDecay: 0.995,
      epsilonMin: 0.01,
      maxStepsWithoutFood: 100,
      stepIntervalMs: 150,
      restartDelayMs: 500,
    }),
    []
  );

  const REW = useMemo(
    () => ({
      foodEaten: +10,
      moveTowardFood: +1,
      moveAwayFromFood: -0.1,
      collision: -10,
      timeout: -5,
    }),
    []
  );

  const canvasRef = useRef(null);
  const loopRef = useRef(null);
  const runningRef = useRef(false);

  const qTableRef = useRef({});
  const epsilonRef = useRef(HP.epsilonStart);

  const directionRef = useRef("Right");
  const snakeRef = useRef([]);
  const foodRef = useRef({ x: 0, y: 0 });
  const scoreRef = useRef(0);
  const stepsSinceFoodRef = useRef(0);
  const episodeRef = useRef(0);
  const bestScoreRef = useRef(0);
  const lastActionRef = useRef(3);

  const [ui, setUi] = useState({
    episode: 0,
    score: 0,
    bestScore: 0,
    epsilon: HP.epsilonStart,
    learnedStates: 0,
    lastRewards: [],
    avgScore50: 0,
    qValues: [0, 0, 0, 0],
    phase: "Exploring",
    explorationPct: 100,
    last15EpisodeScores: [],
  });

  const randInt = (n) => Math.floor(Math.random() * n);

  const initSnakeCentered = useCallback(() => {
    const mid = Math.floor(GRID_SIZE / 2);
    return [
      { x: mid, y: mid },
      { x: mid, y: mid - 1 },
      { x: mid, y: mid - 2 },
    ];
  }, [GRID_SIZE]);

  const placeFood = useCallback((snake) => {
    while (true) {
      const x = randInt(GRID_SIZE);
      const y = randInt(GRID_SIZE);
      const onSnake = snake.some((s) => s.x === x && s.y === y);
      if (!onSnake) return { x, y };
    }
  }, [GRID_SIZE]);

  const manhattan = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

  const oppositeOf = (dir) =>
    dir === "Up"
      ? "Down"
      : dir === "Down"
      ? "Up"
      : dir === "Left"
      ? "Right"
      : "Left";

  const encodeState = useCallback((snake, food, dir) => {
    const head = snake[0];

    const dangerUp = head.y - 1 < 0 || snakeCollides({ x: head.x, y: head.y - 1 }, snake);
    const dangerDown = head.y + 1 >= GRID_SIZE || snakeCollides({ x: head.x, y: head.y + 1 }, snake);
    const dangerLeft = head.x - 1 < 0 || snakeCollides({ x: head.x - 1, y: head.y }, snake);
    const dangerRight = head.x + 1 >= GRID_SIZE || snakeCollides({ x: head.x + 1, y: head.y }, snake);

    const foodRight = food.x > head.x;
    const foodLeft = food.x < head.x;
    const foodDown = food.y > head.y;
    const foodUp = food.y < head.y;

    const directionUp = dir === "Up";
    const directionDown = dir === "Down";
    const directionLeft = dir === "Left";
    const directionRight = dir === "Right";

    const bits = [
      dangerUp, dangerDown, dangerLeft, dangerRight,
      foodRight, foodLeft, foodDown, foodUp,
      directionUp, directionDown, directionLeft, directionRight,
    ].map((b) => (b ? 1 : 0));

    return bits.join("");
  }, [GRID_SIZE]);

  const ensureQRow = (key) => {
    if (!qTableRef.current[key]) qTableRef.current[key] = new Float32Array(4);
    return qTableRef.current[key];
  };

  function snakeCollides(pt, snake) {
    return snake.some((s, i) => i !== 0 && s.x === pt.x && s.y === pt.y);
  }

  const nextPos = (head, action) => {
    if (action === 0) return { x: head.x, y: head.y - 1 };
    if (action === 1) return { x: head.x, y: head.y + 1 };
    if (action === 2) return { x: head.x - 1, y: head.y };
    return { x: head.x + 1, y: head.y };
  };

  const dirFromAction = (a) => (a === 0 ? "Up" : a === 1 ? "Down" : a === 2 ? "Left" : "Right");

  const isOpposite = (d1, d2) => oppositeOf(d1) === d2;

  const resetEpisode = useCallback((hard = false) => {
    if (hard) {
      qTableRef.current = {};
      epsilonRef.current = HP.epsilonStart;
      bestScoreRef.current = 0;
    }

    directionRef.current = "Right";
    snakeRef.current = initSnakeCentered();
    foodRef.current = placeFood(snakeRef.current);
    scoreRef.current = 0;
    stepsSinceFoodRef.current = 0;

    setUi((prev) => ({
      ...prev,
      score: 0,
      epsilon: epsilonRef.current,
      learnedStates: Object.keys(qTableRef.current).length,
      qValues: [0, 0, 0, 0],
    }));
  }, [HP.epsilonStart, initSnakeCentered, placeFood]);

  const startEpisode = useCallback(() => {
    runningRef.current = true;
    if (loopRef.current) clearInterval(loopRef.current);
    loopRef.current = setInterval(tick, HP.stepIntervalMs);
  }, [HP.stepIntervalMs]);

  const pause = useCallback(() => {
    runningRef.current = false;
    if (loopRef.current) {
      clearInterval(loopRef.current);
      loopRef.current = null;
    }
  }, []);

  const pickAction = useCallback((stateKey, currentDir) => {
    const row = ensureQRow(stateKey);

    const eps = epsilonRef.current;
    let action;
    if (Math.random() < eps) {
      action = Math.floor(Math.random() * 4);
    } else {
      let best = 0;
      for (let i = 1; i < 4; i++) if (row[i] > row[best]) best = i;
      action = best;
    }

    const chosenDir = dirFromAction(action);
    if (isOpposite(currentDir, chosenDir)) {
      let best = -Infinity;
      let bestIdx = null;
      for (let i = 0; i < 4; i++) {
        const d = dirFromAction(i);
        if (!isOpposite(currentDir, d)) {
          if (row[i] > best) {
            best = row[i];
            bestIdx = i;
          }
        }
      }
      if (bestIdx !== null) action = bestIdx;
    }

    return action;
  }, []);

  const stepEnvironment = useCallback(() => {
    const snake = snakeRef.current.slice();
    const head = snake[0];
    const dir = directionRef.current;
    const food = foodRef.current;

    const stateKey = encodeState(snake, food, dir);
    const action = pickAction(stateKey, dir);
    const newDir = dirFromAction(action);

    const newHead = nextPos(head, action);

    let died = false;
    if (
      newHead.x < 0 ||
      newHead.x >= GRID_SIZE ||
      newHead.y < 0 ||
      newHead.y >= GRID_SIZE ||
      snakeCollides(newHead, snake)
    ) {
      died = true;
    }

    const distBefore = manhattan(head, food);
    const distAfter = manhattan(newHead, food);

    let reward = 0;
    if (!died) {
      if (distAfter < distBefore) reward += REW.moveTowardFood;
      else if (distAfter > distBefore) reward += REW.moveAwayFromFood;
    }

    let grew = false;
    if (!died && newHead.x === food.x && newHead.y === food.y) {
      grew = true;
      reward += REW.foodEaten;
      scoreRef.current += 10;
      stepsSinceFoodRef.current = 0;
    }

    if (!died) {
      snake.unshift(newHead);
      if (!grew) snake.pop();
      else foodRef.current = placeFood(snake);
      directionRef.current = newDir;
      stepsSinceFoodRef.current += 1;
    }

    let timedOut = false;
    if (!died && stepsSinceFoodRef.current >= HP.maxStepsWithoutFood) {
      timedOut = true;
      reward += REW.timeout;
    }

    const nextKey = !died && !timedOut ? encodeState(snake, foodRef.current, directionRef.current) : null;

    const row = ensureQRow(stateKey);
    const oldQ = row[action];
    let tdTarget;
    if (died || timedOut) {
      tdTarget = reward;
    } else {
      const nextRow = ensureQRow(nextKey);
      let maxNext = nextRow[0];
      for (let i = 1; i < 4; i++) if (nextRow[i] > maxNext) maxNext = nextRow[i];
      tdTarget = reward + HP.discount * maxNext;
    }

    row[action] = oldQ + HP.learningRate * (tdTarget - oldQ);

    if (!died && !timedOut) {
      snakeRef.current = snake;
    }

    let ended = died || timedOut;

    setUi((prev) => {
      const lastRewards = (prev.lastRewards || []).slice(-7);
      lastRewards.push(Number(reward.toFixed(3)));

      const learnedStates = Object.keys(qTableRef.current).length;
      const eps = epsilonRef.current;
      const explorationPct = Math.round(eps * 100);

      let phase = "Exploring";
      if (eps <= 0.37 && eps > 0.01) phase = "Learning";
      if (eps <= 0.01) phase = "Exploiting";

      return {
        ...prev,
        score: scoreRef.current,
        epsilon: eps,
        learnedStates,
        lastRewards,
        qValues: ensureQRow(stateKey).slice(0),
        explorationPct,
        phase,
      };
    });

    return { ended };
  }, [GRID_SIZE, HP.discount, HP.learningRate, HP.maxStepsWithoutFood, REW, encodeState, pickAction, placeFood]);

  const endEpisodeAndRestart = useCallback(() => {
    episodeRef.current += 1;
    const epScore = scoreRef.current;
    if (epScore > bestScoreRef.current) bestScoreRef.current = epScore;

    epsilonRef.current = Math.max(HP.epsilonMin, epsilonRef.current * HP.epsilonDecay);

    setUi((prev) => {
      const last15 = (prev.last15EpisodeScores || []).slice(-14);
      last15.push(epScore);
      const arr50 = (prev._last50 || []).slice(-49);
      arr50.push(epScore);
      const avg50 = arr50.length ? arr50.reduce((a, b) => a + b, 0) / arr50.length : 0;
      return {
        ...prev,
        _last50: arr50,
        last15EpisodeScores: last15,
        avgScore50: Number(avg50.toFixed(2)),
        episode: episodeRef.current,
        bestScore: bestScoreRef.current,
      };
    });

    pause();
    setTimeout(() => {
      resetEpisode(false);
      startEpisode();
    }, HP.restartDelayMs);
  }, [HP.epsilonDecay, HP.epsilonMin, HP.restartDelayMs, pause, resetEpisode, startEpisode]);

  const tick = useCallback(() => {
    const { ended } = stepEnvironment();
    draw();
    if (ended) endEpisodeAndRestart();
  }, [endEpisodeAndRestart, stepEnvironment]);

  const drawGrid = (ctx) => {
    ctx.strokeStyle = "#374151";
    ctx.lineWidth = 1;
    for (let i = 0; i <= GRID_SIZE; i++) {
      ctx.beginPath();
      ctx.moveTo(i * CELL + 0.5, 0);
      ctx.lineTo(i * CELL + 0.5, CANVAS);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i * CELL + 0.5);
      ctx.lineTo(CANVAS, i * CELL + 0.5);
      ctx.stroke();
    }
  };

  const drawSnake = (ctx, snake, dir) => {
    for (let i = snake.length - 1; i >= 1; i--) {
      const seg = snake[i];
      const alpha = Math.max(0.25, 1 - i / (snake.length + 2));
      ctx.fillStyle = `rgba(34,197,94,${alpha})`;
      ctx.fillRect(seg.x * CELL + 2, seg.y * CELL + 2, CELL - 4, CELL - 4);
    }
    const head = snake[0];
    const gx = head.x * CELL;
    const gy = head.y * CELL;
    const grad = ctx.createLinearGradient(gx, gy, gx + CELL, gy + CELL);
    grad.addColorStop(0, "#22c55e");
    grad.addColorStop(1, "#16a34a");
    ctx.fillStyle = grad;
    ctx.fillRect(gx + 1, gy + 1, CELL - 2, CELL - 2);

    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.beginPath();
    const cx = gx + CELL / 2;
    const cy = gy + CELL / 2;
    if (dir === "Up") {
      ctx.moveTo(cx, gy + 4);
      ctx.lineTo(cx - 5, gy + 10);
      ctx.lineTo(cx + 5, gy + 10);
    } else if (dir === "Down") {
      ctx.moveTo(cx, gy + CELL - 4);
      ctx.lineTo(cx - 5, gy + CELL - 10);
      ctx.lineTo(cx + 5, gy + CELL - 10);
    } else if (dir === "Left") {
      ctx.moveTo(gx + 4, cy);
      ctx.lineTo(gx + 10, cy - 5);
      ctx.lineTo(gx + 10, cy + 5);
    } else {
      ctx.moveTo(gx + CELL - 4, cy);
      ctx.lineTo(gx + CELL - 10, cy - 5);
      ctx.lineTo(gx + CELL - 10, cy + 5);
    }
    ctx.closePath();
    ctx.fill();
  };

  const drawFood = (ctx, food, t) => {
    const x = food.x * CELL + CELL / 2;
    const y = food.y * CELL + CELL / 2;
    const pulse = 2 + Math.sin(t / 200) * 2;
    ctx.beginPath();
    ctx.arc(x, y, CELL / 3 + pulse * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = "#ef4444";
    ctx.fill();
  };

  const drawQOverlay = (ctx, head, qValues) => {
    if (!qValues) return;
    const [qUp, qDown, qLeft, qRight] = qValues;

    const drawDot = (x, y, q) => {
      const pos = q >= 0;
      const mag = Math.min(1.0, Math.abs(q) / 5);
      const r = 3 + 6 * mag;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = pos ? `rgba(34,197,94,${0.25 + 0.6 * mag})` : `rgba(239,68,68,${0.25 + 0.6 * mag})`;
      ctx.fill();
    };

    const gx = head.x * CELL;
    const gy = head.y * CELL;
    const cx = gx + CELL / 2;
    const cy = gy + CELL / 2;

    drawDot(cx, gy - CELL * 0.4, qUp);
    drawDot(cx, gy + CELL * 0.4, qDown);
    drawDot(cx - CELL * 0.4, cy, qLeft);
    drawDot(cx + CELL * 0.4, cy, qRight);
  };

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, CANVAS, CANVAS);

    drawGrid(ctx);

    const t = performance.now();
    drawFood(ctx, foodRef.current, t);
    drawSnake(ctx, snakeRef.current, directionRef.current);

    const key = encodeState(snakeRef.current, foodRef.current, directionRef.current);
    const row = qTableRef.current[key];
    drawQOverlay(ctx, snakeRef.current[0], row);
  }, [CANVAS, encodeState]);

  useEffect(() => {
    resetEpisode(true);
    draw();
    return () => pause();
  }, [draw, resetEpisode]);

  const onPlayPause = () => {
    if (runningRef.current) {
      pause();
    } else {
      startEpisode();
    }
  };

  const onReset = () => {
    pause();
    resetEpisode(true);
    setUi((prev) => ({
      ...prev,
      episode: 0,
      bestScore: 0,
      avgScore50: 0,
      last15EpisodeScores: [],
      _last50: [],
    }));
    episodeRef.current = 0;
  };

  const barWidth = (v) => {
    const clamp = Math.max(-5, Math.min(5, v));
    return ((clamp + 5) / 10) * 100;
  };

  const actionColor = (i) => (i === 0 ? "bg-blue-500" : i === 1 ? "bg-red-500" : i === 2 ? "bg-purple-500" : "bg-green-500");
  const actionLabel = ["Up", "Down", "Left", "Right"];

  const rewardColor = (r) => (r > 0 ? "text-emerald-400" : r < 0 ? "text-red-400" : "text-gray-400");

  const miniSpark = (scores) => {
    if (!scores || scores.length === 0) return null;
    const max = Math.max(...scores, 1);
    const min = Math.min(...scores, 0);
    const W = 140;
    const H = 48;
    const dx = W / Math.max(scores.length - 1, 1);
    const scaleY = (v) => (H - 6) - (H - 12) * ((v - min) / Math.max(max - min, 1));
    const path = scores
      .map((s, i) => `${i === 0 ? "M" : "L"}${i * dx},${scaleY(s)}`)
      .join(" ");
    return (
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-12">
        <path d={path} fill="none" stroke="currentColor" strokeWidth="2" className="text-emerald-400" />
      </svg>
    );
  };

  return (
    <div className="min-h-screen w-full bg-gradient-to-br from-slate-900 via-zinc-900 to-black text-slate-100 p-4">
      <div className="max-w-7xl mx-auto space-y-4">
        <header className="rounded-2xl p-4 md:p-6 bg-gradient-to-r from-slate-800/80 to-slate-800/40 border border-white/10 shadow-xl">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <h1 className="text-2xl md:text-3xl font-semibold flex items-center gap-3">
                <Brain className="w-7 h-7 text-emerald-400" />
                Advanced RL Snake Agent — Q‑Learning (Tabular)
              </h1>
              <p className="text-slate-300/80 mt-1">
                Real-time learning on a 16×16 grid, epsilon-greedy exploration, and live analytics.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={onPlayPause} className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] transition inline-flex items-center gap-2">
                {runningRef.current ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {runningRef.current ? "Pause" : "Play"}
              </button>
              <button onClick={onReset} className="px-3 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 active:scale-[0.98] transition inline-flex items-center gap-2">
                <RotateCcw className="w-4 h-4" /> Reset
              </button>
            </div>
          </div>
          <div className="mt-3 text-sm text-slate-400 flex items-center gap-2">
            <Info className="w-4 h-4" /> Step: {HP.stepIntervalMs}ms · Auto‑restart: {HP.restartDelayMs}ms · Timeout: {HP.maxStepsWithoutFood} steps
          </div>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
          <section className="lg:col-span-2 rounded-2xl p-4 bg-slate-900/70 border border-white/10">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2 text-slate-300">
                <Zap className="w-4 h-4 text-emerald-400" />
                <span className="font-medium">Game</span>
              </div>
              <div className="flex items-center gap-4 text-sm text-slate-300/90">
                <span>Episode: <span className="text-white font-semibold">{ui.episode}</span></span>
                <span>Score: <span className="text-emerald-400 font-semibold">{ui.score}</span></span>
                <span>Best: <span className="text-amber-400 font-semibold">{ui.bestScore}</span></span>
              </div>
            </div>
            <div className="flex items-start gap-4">
              <canvas
                ref={canvasRef}
                width={CANVAS}
                height={CANVAS}
                className="rounded-xl shadow-inner shadow-black/60 border border-white/10 bg-black"
              />
              <div className="hidden md:flex flex-col gap-2 text-xs text-slate-400">
                <div className="flex items-center gap-2"><span className="inline-block w-3 h-3 rounded-full bg-emerald-500/70" /> Positive Q (good)</div>
                <div className="flex items-center gap-2"><span className="inline-block w-3 h-3 rounded-full bg-red-500/70" /> Negative Q (bad)</div>
                <div className="opacity-80">Dot size/opacity ∝ |Q|</div>
              </div>
            </div>
          </section>

          <section className="lg:col-span-1 rounded-2xl p-4 bg-slate-900/70 border border-white/10 space-y-4">
            <div className="flex items-center gap-2 text-slate-300">
              <Gauge className="w-4 h-4 text-blue-400" />
              <span className="font-medium">Q‑Values (current state)</span>
            </div>
            <div className="space-y-3">
              {ui.qValues.map((v, i) => (
                <div key={i} className="space-y-1">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span className="flex items-center gap-2"><span className={`w-2 h-2 rounded-full ${actionColor(i)}`}></span>{["Up","Down","Left","Right"][i]}</span>
                    <span className="tabular-nums">{v.toFixed(4)}</span>
                  </div>
                  <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
                    <div className={`${actionColor(i)} h-2.5`} style={{ width: `${barWidth(v)}%` }} />
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="p-3 rounded-xl bg-slate-800/60 border border-white/5">
                <div className="text-slate-400">Epsilon</div>
                <div className="text-white font-semibold">{ui.epsilon.toFixed(3)}</div>
                <div className="text-xs text-slate-400">Exploration: {ui.explorationPct}%</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-800/60 border border-white/5">
                <div className="text-slate-400">States learned</div>
                <div className="text-white font-semibold">{ui.learnedStates}</div>
                <div className="text-xs text-slate-400">Q-table size</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-800/60 border border-white/5">
                <div className="text-slate-400">Avg score (last 50)</div>
                <div className="text-emerald-400 font-semibold">{ui.avgScore50}</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-800/60 border border-white/5">
                <div className="text-slate-400">Best score</div>
                <div className="text-amber-400 font-semibold">{ui.bestScore}</div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2 text-slate-300">
                <BarChart3 className="w-4 h-4 text-purple-400" /> Recent rewards
              </div>
              <div className="flex flex-wrap gap-1">
                {(ui.lastRewards || []).slice(-8).map((r, i) => (
                  <span key={i} className={`px-2 py-1 rounded-lg text-xs bg-slate-800/60 border border-white/5 ${rewardColor(r)}`}>{r}</span>
                ))}
              </div>
            </div>
          </section>

          <section className="lg:col-span-1 rounded-2xl p-4 bg-slate-900/70 border border-white/10 space-y-4">
            <div className="flex items-center gap-2 text-slate-300">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              <span className="font-medium">Performance</span>
            </div>

            <div className="p-3 rounded-xl bg-slate-800/60 border border-white/5">
              <div className="text-xs text-slate-400 mb-1">Last 15 Episode Scores</div>
              <div className="w-full">{miniSpark(ui.last15EpisodeScores)}</div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="p-3 rounded-xl bg-slate-800/60 border border-white/5">
                <div className="text-slate-400">Phase</div>
                <div className="text-white font-semibold">{ui.phase}</div>
                <div className="text-xs text-slate-400">Exploration→Exploitation</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-800/60 border border-white/5">
                <div className="text-slate-400">Policy hint</div>
                <div className="text-white font-semibold">
                  {(() => {
                    const v = ui.qValues;
                    if (!v) return "—";
                    const i = v.indexOf(Math.max(...v));
                    return ["Up","Down","Left","Right"][i] || "—";
                  })()}
                </div>
                <div className="text-xs text-slate-400">Best action now</div>
              </div>
            </div>

            <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2 text-slate-300">
                <Brain className="w-4 h-4 text-pink-400" /> Algorithm Details
              </div>
              <ul className="list-disc list-inside text-slate-300/90 space-y-1">
                <li>Q-Learning (tabular), α={HP.learningRate}, γ={HP.discount}</li>
                <li>Epsilon-greedy: start {HP.epsilonStart}, decay {HP.epsilonDecay}, min {HP.epsilonMin}</li>
                <li>State: 12 binary features (danger×4, food dir×4, heading×4)</li>
                <li>Safety: prevents immediate reversal, step timeout {HP.maxStepsWithoutFood}</li>
              </ul>
            </div>
          </section>
        </div>

        <section className="rounded-2xl p-4 bg-slate-900/50 border border-white/10">
          <h3 className="font-semibold text-slate-200 mb-2">Technical Details & Improvements</h3>
          <ul className="list-disc list-inside text-slate-300/90 space-y-1 text-sm">
            <li>Canvas redraw on each step (150ms). Grid + snake + food + Q-overlay.</li>
            <li>Q-table uses string keys for O(1) lookups; values stored in Float32Array(4).</li>
            <li>Episode auto-restart with {HP.restartDelayMs}ms delay; epsilon decays per episode.</li>
            <li>Reward shaping balances immediate food progress (+1/−0.1) with terminal rewards (±).</li>
            <li>Performance history limited (last 15 / last 50) to keep memory bounded.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
