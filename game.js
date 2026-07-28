(() => {
  const canvas = document.querySelector('#game-canvas');
  if (!canvas) return;

  const context = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  const scoreElement = document.querySelector('#score');
  const bestScoreElement = document.querySelector('#best-score');
  const statusElement = document.querySelector('#game-status');
  const startButton = document.querySelector('#start-game');
  const pauseButton = document.querySelector('#pause-game');
  const restartButton = document.querySelector('#restart-game');
  const muteButton = document.querySelector('#mute-game');
  const gridSize = 32;
  const cellSize = canvas.width / gridSize;
  const tickMs = 130;
  const enemyMoveMs = 5000;
  const warningMs = 1000;
  const explosionMs = 650;
  const safeWaitMs = 5000;
  const directions = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

  let animationFrameId = 0;
  let bgmTimer = 0;
  let audioContext = null;
  let state = createInitialState();

  function readBestScore() {
    try { return Number(window.localStorage.getItem('happy-j117-best-score')) || 0; } catch { return 0; }
  }

  function createInitialState() {
    return {
      phase: 'READY', pausedFrom: 'READY', score: 0, bestScore: readBestScore(), snake: [], food: { x: 10, y: 10 },
      direction: directions.right, nextDirection: directions.right, enemies: [], phaseStartedAt: 0, explosionUntil: 0,
      safeWaitUntil: 0, stunnedUntil: 0, closeCallAwarded: false, screenShakeUntil: 0, soundMuted: false,
      lastFrame: 0, accumulator: 0,
    };
  }

  function resetGame() {
    stopBgm();
    state = createInitialState();
    state.snake = [{ x: 16, y: 16 }, { x: 15, y: 16 }, { x: 14, y: 16 }];
    placeFood();
    spawnEnemies();
    updateHud();
    render();
  }

  function updateHud() {
    scoreElement.textContent = String(state.score);
    bestScoreElement.textContent = String(state.bestScore);
    statusElement.textContent = state.phase;
    pauseButton.textContent = state.phase === 'PAUSED' ? 'Resume' : 'Pause';
    muteButton.textContent = state.soundMuted ? 'Sound off' : 'Sound on';
    muteButton.setAttribute('aria-pressed', String(state.soundMuted));
  }

  function placeFood() {
    const openCells = [];
    for (let y = 0; y < gridSize; y += 1) for (let x = 0; x < gridSize; x += 1) {
      const occupied = state.snake.some((segment) => segment.x === x && segment.y === y) || state.enemies.some((enemy) => enemy.x === x && enemy.y === y);
      if (!occupied) openCells.push({ x, y });
    }
    state.food = openCells[Math.floor(Math.random() * openCells.length)] || { x: 2, y: 2 };
  }

  function spawnEnemies() {
    const enemies = [];
    let attempts = 0;
    while (enemies.length < 5 && attempts < 1000) {
      attempts += 1;
      const candidate = { x: Math.floor(Math.random() * (gridSize - 4)) + 2, y: Math.floor(Math.random() * (gridSize - 4)) + 2, vx: Math.random() > 0.5 ? 1 : -1, vy: Math.random() > 0.5 ? 1 : -1 };
      const overlapsSnake = state.snake.some((segment) => distance(segment, candidate) < 4);
      const overlapsEnemy = enemies.some((enemy) => distance(enemy, candidate) < 3);
      if (!overlapsSnake && !overlapsEnemy) enemies.push(candidate);
    }
    state.enemies = enemies;
  }

  function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

  function setDirection(name) {
    const next = directions[name];
    if (!next) return;
    const isReverse = next.x + state.direction.x === 0 && next.y + state.direction.y === 0;
    if (!isReverse) state.nextDirection = next;
  }

  function handleKeydown(event) {
    const keyMap = { ArrowUp: 'up', w: 'up', W: 'up', ArrowDown: 'down', s: 'down', S: 'down', ArrowLeft: 'left', a: 'left', A: 'left', ArrowRight: 'right', d: 'right', D: 'right' };
    if (keyMap[event.key]) { event.preventDefault(); setDirection(keyMap[event.key]); }
    if (event.key === 'p' || event.key === 'P' || event.key === 'Escape') pauseGame();
  }

  function startGame() {
    if (state.phase === 'PLAYING' || state.phase === 'WARNING' || state.phase === 'EXPLODING' || state.phase === 'SAFE_WAIT') return;
    if (state.phase === 'GAME_OVER') resetGame();
    const now = performance.now();
    state.phase = 'PLAYING'; state.phaseStartedAt = now; state.lastFrame = now; state.accumulator = 0;
    startBgm(); updateHud(); cancelAnimationFrame(animationFrameId); animationFrameId = requestAnimationFrame(gameLoop);
  }

  function pauseGame() {
    if (state.phase === 'PAUSED') {
      const now = performance.now(); const pausedFor = now - state.pausedAt;
      state.phaseStartedAt += pausedFor; state.explosionUntil += pausedFor; state.safeWaitUntil += pausedFor; state.stunnedUntil += pausedFor;
      state.phase = state.pausedFrom; state.lastFrame = now; updateHud(); animationFrameId = requestAnimationFrame(gameLoop); return;
    }
    if (!['PLAYING', 'WARNING', 'EXPLODING', 'SAFE_WAIT'].includes(state.phase)) return;
    state.pausedFrom = state.phase; state.pausedAt = performance.now(); state.phase = 'PAUSED'; cancelAnimationFrame(animationFrameId); updateHud();
  }

  function restartGame() { cancelAnimationFrame(animationFrameId); resetGame(); startGame(); }

  function gameLoop(timestamp) {
    if (state.phase === 'PAUSED' || state.phase === 'GAME_OVER' || state.phase === 'READY') return;
    const elapsed = Math.min(timestamp - state.lastFrame, 250); state.lastFrame = timestamp; state.accumulator += elapsed;
    while (state.accumulator >= tickMs) { step(timestamp); state.accumulator -= tickMs; if (state.phase === 'GAME_OVER') return; }
    render(); animationFrameId = requestAnimationFrame(gameLoop);
  }

  function step(now) {
    if (state.phase === 'PLAYING' || state.phase === 'WARNING') {
      moveEnemies(); resolveMovingCollisions(now);
      if (now - state.phaseStartedAt >= enemyMoveMs - warningMs && state.phase === 'PLAYING') { state.phase = 'WARNING'; playTone(740, 0.08); }
      if (now - state.phaseStartedAt >= enemyMoveMs) explodeEnemies(now);
    } else if (state.phase === 'EXPLODING' && now >= state.explosionUntil) {
      state.phase = 'SAFE_WAIT'; state.safeWaitUntil = now + safeWaitMs; state.enemies = []; updateHud();
    } else if (state.phase === 'SAFE_WAIT' && now >= state.safeWaitUntil) {
      spawnEnemies(); state.phase = 'PLAYING'; state.phaseStartedAt = now; state.closeCallAwarded = false; updateHud();
    }
    if (state.phase === 'PLAYING' || state.phase === 'WARNING') moveSnake();
    updateHud();
  }

  function moveSnake() {
    if (performance.now() < state.stunnedUntil) return;
    state.direction = state.nextDirection;
    const head = state.snake[0]; const nextHead = { x: head.x + state.direction.x, y: head.y + state.direction.y };
    const outside = nextHead.x < 0 || nextHead.x >= gridSize || nextHead.y < 0 || nextHead.y >= gridSize;
    const hitsBody = state.snake.some((segment) => segment.x === nextHead.x && segment.y === nextHead.y);
    if (outside || hitsBody) return endGame();
    state.snake.unshift(nextHead);
    const ateFood = nextHead.x === state.food.x && nextHead.y === state.food.y;
    if (ateFood) { state.score += 10; saveBestScore(); placeFood(); playTone(520, 0.08); } else state.snake.pop();
  }

  function moveEnemies() {
    state.enemies.forEach((enemy) => {
      enemy.x += enemy.vx * 0.16; enemy.y += enemy.vy * 0.16;
      if (enemy.x < 2 || enemy.x > gridSize - 3) enemy.vx *= -1;
      if (enemy.y < 2 || enemy.y > gridSize - 3) enemy.vy *= -1;
    });
  }

  function resolveMovingCollisions(now) {
    const head = state.snake[0];
    state.enemies.forEach((enemy) => {
      if (distance(head, enemy) < 1.5) { enemy.vx *= -1; enemy.vy *= -1; state.stunnedUntil = now + 500; }
    });
  }

  function explodeEnemies(now) {
    state.phase = 'EXPLODING'; state.explosionUntil = now + explosionMs; state.screenShakeUntil = now + explosionMs; state.closeCallAwarded = false;
    const head = state.snake[0]; const hit = state.enemies.some((enemy) => distance(head, enemy) <= 3.2);
    const nearBody = state.snake.slice(1).some((segment) => state.enemies.some((enemy) => distance(segment, enemy) <= 4.5));
    if (!hit && nearBody && !state.closeCallAwarded) { state.score += 50; state.closeCallAwarded = true; }
    if (hit) endGame(); else { playTone(120, 0.22); updateHud(); }
  }

  function endGame() { state.phase = 'GAME_OVER'; stopBgm(); playTone(90, 0.3); updateHud(); render(); }

  function saveBestScore() {
    if (state.score <= state.bestScore) return;
    state.bestScore = state.score;
    try { window.localStorage.setItem('happy-j117-best-score', String(state.bestScore)); } catch { /* storage may be unavailable */ }
  }

  function toggleMute() { state.soundMuted = !state.soundMuted; if (state.soundMuted) stopBgm(); else startBgm(); updateHud(); }

  function getAudioContext() {
    if (!audioContext) audioContext = new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === 'suspended') audioContext.resume();
    return audioContext;
  }

  function playTone(frequency, duration) {
    if (state.soundMuted) return;
    try { const audio = getAudioContext(); const oscillator = audio.createOscillator(); const gain = audio.createGain(); oscillator.type = 'square'; oscillator.frequency.value = frequency; gain.gain.setValueAtTime(0.04, audio.currentTime); gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + duration); oscillator.connect(gain).connect(audio.destination); oscillator.start(); oscillator.stop(audio.currentTime + duration); } catch { /* audio is optional */ }
  }

  function startBgm() { if (state.soundMuted || bgmTimer) return; try { getAudioContext(); let note = 0; bgmTimer = window.setInterval(() => { playTone([220, 277, 330, 277][note % 4], 0.08); note += 1; }, 700); } catch { bgmTimer = 0; } }
  function stopBgm() { if (bgmTimer) { window.clearInterval(bgmTimer); bgmTimer = 0; } }

  function render() {
    if (!context) return;
    const now = performance.now(); const shaking = now < state.screenShakeUntil; const offset = shaking ? (Math.random() - 0.5) * 8 : 0;
    context.save(); context.translate(offset, offset);
    const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height); gradient.addColorStop(0, '#0c173d'); gradient.addColorStop(1, '#05091a'); context.fillStyle = gradient; context.fillRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = 'rgba(155, 215, 255, 0.08)'; context.lineWidth = 1;
    for (let i = 0; i <= gridSize; i += 1) { const position = i * cellSize; context.beginPath(); context.moveTo(position, 0); context.lineTo(position, canvas.height); context.stroke(); context.beginPath(); context.moveTo(0, position); context.lineTo(canvas.width, position); context.stroke(); }
    if (state.phase === 'PLAYING' || state.phase === 'WARNING') state.enemies.forEach((enemy) => drawEnemy(enemy, state.phase === 'WARNING' && Math.floor(now / 130) % 2 === 0 ? '#ff5d73' : '#ffb86b'));
    if (state.phase === 'EXPLODING') state.enemies.forEach((enemy) => drawExplosion(enemy));
    if (state.phase !== 'SAFE_WAIT') drawCell(state.food, '#ffcb6b', 0.82);
    state.snake.forEach((segment, index) => drawCell(segment, index === 0 ? '#f1c7ff' : '#9bd7ff', 0.88)); context.restore();
    if (state.phase === 'PAUSED') { context.fillStyle = 'rgba(3, 5, 18, 0.76)'; context.fillRect(0, 0, canvas.width, canvas.height); context.fillStyle = '#eef3ff'; context.font = '700 32px system-ui'; context.textAlign = 'center'; context.fillText('PAUSED', canvas.width / 2, canvas.height / 2); }
  }

  function drawEnemy(enemy, color) { drawCell(enemy, color, 0.8); }
  function drawExplosion(enemy) { const centerX = (enemy.x + 0.5) * cellSize; const centerY = (enemy.y + 0.5) * cellSize; context.strokeStyle = '#ff5d73'; context.lineWidth = 3; context.beginPath(); context.moveTo(centerX - cellSize * 3, centerY); context.lineTo(centerX + cellSize * 3, centerY); context.moveTo(centerX, centerY - cellSize * 3); context.lineTo(centerX, centerY + cellSize * 3); context.stroke(); context.beginPath(); context.arc(centerX, centerY, cellSize * 3, 0, Math.PI * 2); context.stroke(); }
  function drawCell(cell, color, scale) { const inset = (1 - scale) * cellSize / 2; context.fillStyle = color; context.beginPath(); context.roundRect(cell.x * cellSize + inset, cell.y * cellSize + inset, cellSize * scale, cellSize * scale, cellSize * 0.28); context.fill(); }

  document.addEventListener('keydown', handleKeydown);
  startButton.addEventListener('click', startGame); pauseButton.addEventListener('click', pauseGame); restartButton.addEventListener('click', restartGame); muteButton.addEventListener('click', toggleMute);
  document.querySelectorAll('[data-direction]').forEach((button) => button.addEventListener('pointerdown', () => setDirection(button.dataset.direction)));
  resetGame();
  window.wormGame = { startGame, pauseGame, restartGame, setDirection, toggleMute, getState: () => ({ ...state, snake: state.snake.map((segment) => ({ ...segment })), enemies: state.enemies.map((enemy) => ({ ...enemy })) }) };
})();
