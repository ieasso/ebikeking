import './style.css';
import { GameEngine } from './game/engine';
import {
  DEFAULT_PROFILE,
  PAINTS,
  UPGRADE_COSTS,
  UPGRADE_MAX,
  clamp,
  formatMoney,
  type GameCallbacks,
  type HudState,
  type ImpactEvent,
  type PaintOption,
  type PlayerProfile,
  type RunConfig,
  type RunResult,
  type ScoreEntry,
  type UpgradeLevels,
} from './game/types';

const SAVE_KEY = 'dianji-rush-save-v1';
const MAX_SCORES = 12;

type ModalKind = 'guide' | 'garage' | 'leaderboard' | 'settings' | 'pause' | 'result';

interface UpgradeMeta {
  icon: string;
  name: string;
  description: string;
  unit: string;
}

const UPGRADE_META: Record<keyof UpgradeLevels, UpgradeMeta> = {
  motor: {
    icon: '⚡',
    name: '大功率电机',
    description: '起步更猛、极速更高，开氮气时推背感直接拉满。',
    unit: '速度与加速',
  },
  battery: {
    icon: '🔋',
    name: '石墨烯电池',
    description: '电量更耐用、低电衰减更迟，长途穿城更有底气。',
    unit: '续航与氮气',
  },
  guard: {
    icon: '🛡️',
    name: '防撞护杠',
    description: '碰撞后掉速更少、车身更稳，连撞也能继续冲。',
    unit: '抗撞与稳定',
  },
};

const LOCAL_RIVALS: ScoreEntry[] = [
  { name: '珠江新城刘德华', loss: 88888, distance: 12860, date: '今晚 18:42', rating: '羊城传说' },
  { name: '上下九车神', loss: 62350, distance: 9340, date: '今晚 18:17', rating: '羊城传说' },
  { name: '陈村阿叔', loss: 41880, distance: 7820, date: '今晚 17:56', rating: '电鸡车神' },
  { name: '海珠桥闪电', loss: 27600, distance: 6510, date: '今晚 17:41', rating: '西关快枪手' },
  { name: '东山口靓仔', loss: 15900, distance: 4280, date: '今晚 17:33', rating: '西关快枪手' },
  { name: '北京路阿珍', loss: 6850, distance: 2960, date: '今晚 17:30', rating: '晚高峰悍将' },
];

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing required element #${id}`);
  return element as T;
}

const els = {
  canvas: byId<HTMLCanvasElement>('game-canvas'),
  flash: byId<HTMLDivElement>('flash'),
  beatdown: byId<HTMLDivElement>('beatdown'),
  beatdownTitle: byId<HTMLElement>('beatdown-title'),
  beatdownSub: byId<HTMLElement>('beatdown-sub'),
  beatdownPips: byId<HTMLElement>('beatdown-pips'),
  landing: byId<HTMLElement>('landing-screen'),
  hud: byId<HTMLElement>('hud'),
  touchControls: byId<HTMLElement>('touch-controls'),
  floatLayer: byId<HTMLDivElement>('float-layer'),
  toastLayer: byId<HTMLDivElement>('toast-layer'),
  modalRoot: byId<HTMLDivElement>('modal-root'),
  btnStart: byId<HTMLButtonElement>('btn-start'),
  btnGuide: byId<HTMLButtonElement>('btn-guide'),
  btnGarage: byId<HTMLButtonElement>('btn-garage'),
  btnLeaderboard: byId<HTMLButtonElement>('btn-leaderboard'),
  btnSettings: byId<HTMLButtonElement>('btn-settings'),
  btnGarageTile: byId<HTMLButtonElement>('btn-garage-tile'),
  btnHomeLogo: byId<HTMLButtonElement>('btn-home-logo'),
  landingStatRuns: byId<HTMLButtonElement>('landing-stat-runs'),
  landingStatWallet: byId<HTMLButtonElement>('landing-stat-wallet'),
  landingBestLoss: byId<HTMLElement>('landing-best-loss'),
  landingRuns: byId<HTMLElement>('landing-runs'),
  landingWallet: byId<HTMLElement>('landing-wallet'),
  hudZone: byId<HTMLElement>('hud-zone'),
  hudTime: byId<HTMLElement>('hud-time'),
  hudLoss: byId<HTMLElement>('hud-loss'),
  hudCombo: byId<HTMLElement>('hud-combo'),
  hudComboFill: byId<HTMLElement>('hud-combo-fill'),
  hudAlert: byId<HTMLElement>('hud-alert'),
  hudAlertIcon: byId<HTMLElement>('hud-alert-icon'),
  hudAlertText: byId<HTMLElement>('hud-alert-text'),
  hudSpeed: byId<HTMLElement>('hud-speed'),
  speedRing: byId<HTMLElement>('speed-ring'),
  hudBatteryText: byId<HTMLElement>('hud-battery-text'),
  hudBatteryFill: byId<HTMLElement>('hud-battery-fill'),
  hudBoostState: byId<HTMLElement>('hud-boost-state'),
  routeArrow: byId<HTMLElement>('route-arrow'),
  routeLabel: byId<HTMLElement>('route-label'),
  routeDistance: byId<HTMLElement>('route-distance'),
  hudDistance: byId<HTMLElement>('hud-distance'),
  btnHudMute: byId<HTMLButtonElement>('btn-hud-mute'),
  btnHudCamera: byId<HTMLButtonElement>('btn-hud-camera'),
  btnHudPause: byId<HTMLButtonElement>('btn-hud-pause'),
  btnHudBomb: byId<HTMLButtonElement>('btn-hud-bomb'),
  hudBombCount: byId<HTMLElement>('hud-bomb-count'),
  hudCrowd: byId<HTMLElement>('hud-crowd'),
  hudCrowdPips: byId<HTMLElement>('hud-crowd-pips'),
  hudCrowdText: byId<HTMLElement>('hud-crowd-text'),
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function safeNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function safeLevel(value: unknown): number {
  return Math.round(clamp(safeNumber(value, 0), 0, UPGRADE_MAX));
}

function isPaintId(value: unknown): value is string {
  return typeof value === 'string' && PAINTS.some((paint) => paint.id === value);
}

function sanitizeScore(value: unknown): ScoreEntry | null {
  if (!isObject(value)) return null;
  const name = typeof value.name === 'string' && value.name.trim() ? value.name.trim().slice(0, 12) : '无名车神';
  const loss = Math.max(0, Math.round(safeNumber(value.loss, 0)));
  const distance = Math.max(0, Math.round(safeNumber(value.distance, 0)));
  const rating = typeof value.rating === 'string' && value.rating ? value.rating.slice(0, 20) : '合格电鸡仔';
  const date = typeof value.date === 'string' && value.date ? value.date.slice(0, 24) : '最近';
  return { name, loss, distance, date, rating };
}

function mergeProfile(raw: unknown): PlayerProfile {
  const source = isObject(raw) ? raw : {};
  const upgradeSource = isObject(source.upgrades) ? source.upgrades : {};
  const upgrades: UpgradeLevels = {
    motor: safeLevel(upgradeSource.motor),
    battery: safeLevel(upgradeSource.battery),
    guard: safeLevel(upgradeSource.guard),
  };

  const ownedPaints: string[] = [];
  if (Array.isArray(source.ownedPaints)) {
    for (const id of source.ownedPaints) {
      if (isPaintId(id) && !ownedPaints.includes(id)) ownedPaints.push(id);
    }
  }
  if (!ownedPaints.includes('yellow')) ownedPaints.unshift('yellow');

  const requestedPaint = typeof source.paint === 'string' ? source.paint : 'yellow';
  const paint = ownedPaints.includes(requestedPaint) ? requestedPaint : 'yellow';
  const scores = Array.isArray(source.scores)
    ? source.scores.map(sanitizeScore).filter((entry): entry is ScoreEntry => entry !== null).slice(0, MAX_SCORES)
    : [];
  const playerName = typeof source.playerName === 'string' && source.playerName.trim()
    ? source.playerName.trim().replace(/\s+/g, ' ').slice(0, 12)
    : DEFAULT_PROFILE.playerName;

  return {
    wallet: Math.max(0, Math.round(safeNumber(source.wallet, DEFAULT_PROFILE.wallet))),
    bestLoss: Math.max(0, Math.round(safeNumber(source.bestLoss, DEFAULT_PROFILE.bestLoss))),
    runs: Math.max(0, Math.round(safeNumber(source.runs, DEFAULT_PROFILE.runs))),
    upgrades,
    paint,
    ownedPaints,
    muted: source.muted === true,
    playerName: playerName || DEFAULT_PROFILE.playerName,
    scores,
  };
}

function loadProfile(): PlayerProfile {
  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    return raw ? mergeProfile(JSON.parse(raw) as unknown) : mergeProfile(DEFAULT_PROFILE);
  } catch {
    return mergeProfile(DEFAULT_PROFILE);
  }
}

let profile = loadProfile();
let engine!: GameEngine;
let currentModal: ModalKind | null = null;
let flashTimer = 0;
let lastRunResult: RunResult | null = null;

function saveProfile(): void {
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(profile));
  } catch {
    // The game remains playable when storage is unavailable or full.
  }
}

function toRunConfig(source: PlayerProfile): RunConfig {
  return {
    name: source.playerName,
    paint: source.paint,
    upgrades: { ...source.upgrades },
    muted: source.muted,
  };
}

function isTouchLayout(): boolean {
  return window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 760;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
function syncTouchVisibility(): void {
  const shouldShow = engine?.getState() === 'playing' && currentModal === null && isTouchLayout();
  els.touchControls.classList.toggle('is-hidden', !shouldShow);
}

function updateLanding(): void {
  els.landingBestLoss.textContent = `¥${formatMoney(profile.bestLoss)}`;
  els.landingRuns.textContent = `${formatMoney(profile.runs)} 次`;
  els.landingWallet.textContent = `¥${formatMoney(profile.wallet)}`;
}

function updateMuteUI(): void {
  const icon = profile.muted ? '🔇' : '🔊';
  els.btnHudMute.textContent = icon;
  els.btnHudMute.setAttribute('aria-label', profile.muted ? '开启声音' : '关闭声音');
  els.btnHudMute.setAttribute('aria-pressed', String(profile.muted));
  const settingSwitch = els.modalRoot.querySelector<HTMLElement>('#btn-setting-mute');
  if (settingSwitch) {
    settingSwitch.classList.toggle('is-on', !profile.muted);
    settingSwitch.setAttribute('aria-pressed', String(!profile.muted));
  }
}

function showToast(text: string, kind: 'normal' | 'good' | 'danger' = 'normal'): void {
  // The beatdown banner already carries the full message and owns the top-centre slot.
  if (document.body.classList.contains('is-beatdown')) return;
  const toast = document.createElement('div');
  toast.className = `toast${kind === 'good' ? ' is-good' : kind === 'danger' ? ' is-danger' : ''}`;
  toast.textContent = text;
  els.toastLayer.append(toast);
  while (els.toastLayer.children.length > 3) els.toastLayer.firstElementChild?.remove();
  const duration = kind === 'danger' ? 3600 : 2500;
  window.setTimeout(() => {
    toast.classList.add('is-out');
    window.setTimeout(() => toast.remove(), 320);
  }, duration);
}

function showImpact(event: ImpactEvent): void {
  const pop = document.createElement('div');
  const isCharge = event.amount === 0;
  pop.className = `damage-pop${event.big ? ' is-big' : ''}${event.nearMiss ? ' is-near' : ''}`;
  const amount = document.createElement('strong');
  amount.textContent = isCharge ? '⚡ 换电 +28%' : `+¥${formatMoney(event.amount)}`;
  const label = document.createElement('span');
  label.textContent = event.combo > 1 && !event.nearMiss ? `${event.label} · 连撞 ×${event.combo}` : event.label;
  pop.append(amount, label);

  const left = isTouchLayout() ? 50 : 43 + Math.random() * 14;
  const top = isTouchLayout() ? 36 + Math.random() * 10 : 30 + Math.random() * 18;
  pop.style.left = `${left}%`;
  pop.style.top = `${top}%`;
  pop.style.transform = 'translateX(-50%)';
  els.floatLayer.append(pop);
  window.setTimeout(() => pop.remove(), 1300);
}

function triggerFlash(kind: 'hit' | 'danger'): void {
  window.clearTimeout(flashTimer);
  els.flash.className = '';
  void els.flash.offsetWidth;
  els.flash.classList.add(kind === 'danger' ? 'flash-danger' : 'flash-hit');
  flashTimer = window.setTimeout(() => {
    els.flash.className = '';
  }, kind === 'danger' ? 700 : 380);
}

function clearBeatdownUI(): void {
  document.body.classList.remove('is-beatdown', 'is-reversing');
  els.beatdown.classList.remove('is-active', 'is-final');
  els.speedRing.classList.remove('is-reverse');
  Array.from(els.beatdownPips.children).forEach((pip) => pip.classList.remove('is-on'));
}

function applyBeatdownUi(active: boolean, grabs: number, final: boolean): void {
  document.body.classList.toggle('is-beatdown', active);
  els.beatdown.classList.toggle('is-active', active);
  els.beatdown.classList.toggle('is-final', active && final);
  Array.from(els.beatdownPips.children).forEach((pip, index) => pip.classList.toggle('is-on', index < grabs));
  if (active) els.toastLayer.replaceChildren();
  if (!active) return;
  if (final) {
    els.beatdownTitle.textContent = '第三次被街坊捉到，当街暴打！';
    els.beatdownSub.textContent = '街坊围埋嚟，今次真系要埋单…';
    return;
  }
  const remaining = Math.max(0, 3 - grabs);
  els.beatdownTitle.textContent = '被街坊按低暴打！';
  els.beatdownSub.textContent = remaining > 0 ? `仲差 ${remaining} 次就埋单，快啲甩身走人！` : '快啲甩身走人！';
}

function updateHud(hud: HudState): void {
  els.hudZone.textContent = hud.zone;
  els.hudTime.textContent = hud.time;
  els.hudLoss.textContent = formatMoney(hud.loss);
  els.hudCombo.textContent = `连撞 ×${hud.combo}`;
  els.hudCombo.classList.toggle('is-hot', hud.combo > 1 && hud.comboRatio > 0);
  els.hudComboFill.style.width = `${Math.round(clamp(hud.comboRatio, 0, 1) * 100)}%`;

  els.hudSpeed.textContent = String(hud.speedKmh);
  const speedDegrees = Math.round(clamp(hud.speedKmh / 118, 0, 1) * 360);
  els.speedRing.style.setProperty('--speed', `${speedDegrees}deg`);
  els.speedRing.classList.toggle('is-boost', hud.boosting);
  document.body.classList.toggle('is-boosting', hud.boosting);
  els.speedRing.classList.toggle('is-reverse', hud.reversing);
  document.body.classList.toggle('is-reversing', hud.reversing);

  const batteryPercent = Math.round(clamp(hud.batteryRatio, 0, 1) * 100);
  els.hudBatteryText.textContent = `${hud.batteryPercent}%`;
  els.hudBatteryFill.style.width = `${batteryPercent}%`;
  els.hudBatteryFill.parentElement?.classList.toggle('is-low', hud.lowBattery);
  els.hudBoostState.textContent = hud.boosting ? 'BOOST!' : hud.lowBattery ? '省电中' : 'READY';
  els.hudBoostState.classList.toggle('is-active', hud.boosting);

  els.routeArrow.style.transform = `rotate(${Math.round(clamp(hud.targetAngle, -60, 60))}deg)`;
  els.routeLabel.textContent = `下一站 · ${hud.targetName}`;
  els.routeDistance.textContent = `${formatMoney(Math.max(0, hud.targetDistance))} m`;
  els.hudDistance.textContent = `${formatMoney(hud.distance)} m`;

  const hasAlert = hud.dangerLevel !== 'none' && Boolean(hud.dangerText);
  els.hudAlert.classList.toggle('is-hidden', !hasAlert);
  els.hudAlert.classList.toggle('is-danger', hud.dangerLevel === 'danger');
  els.hudAlertIcon.textContent = hud.dangerLevel === 'danger' ? '🚨' : '⚠️';
  els.hudAlertText.textContent = hud.dangerText;

  const showCrowd = hud.crowd > 0 || hud.crowdGrabbed > 0;
  els.hudCrowd.classList.toggle('is-hidden', !showCrowd);
  Array.from(els.hudCrowdPips.children).forEach((pip, index) => {
    pip.classList.toggle('is-on', index < hud.crowdGrabbed);
  });
  if (hud.crowd > 0) {
    els.hudCrowdText.textContent = `${hud.crowd} 名街坊追紧嚟！`;
  } else if (hud.crowdGrabbed > 0) {
    els.hudCrowdText.textContent = `已被捉 ${hud.crowdGrabbed}/3 次`;
  } else {
    els.hudCrowdText.textContent = '甩开佢哋！';
  }

  els.hudBombCount.textContent = `剩余 ×${hud.bombs}`;
  els.btnHudBomb.disabled = hud.bombs <= 0;
}

function openModal(kind: ModalKind, html: string): void {
  currentModal = kind;
  els.modalRoot.innerHTML = html;
  document.body.classList.toggle('is-paused', kind === 'pause');
  document.body.classList.toggle('is-over', kind === 'result');
  syncTouchVisibility();
}

function clearModal(): void {
  els.modalRoot.innerHTML = '';
  currentModal = null;
  document.body.classList.remove('is-paused', 'is-over');
  syncTouchVisibility();
}

function closeCurrentModal(): void {
  if (currentModal === 'result') return;
  if (currentModal === 'pause') {
    clearModal();
    engine.resume();
    return;
  }
  clearModal();
}

function showLanding(): void {
  clearBeatdownUI();
  clearModal();
  currentModal = null;
  els.modalRoot.innerHTML = '';
  document.body.classList.remove('is-playing', 'is-boosting', 'is-paused', 'is-over');
  els.hud.classList.add('is-hidden');
  els.touchControls.classList.add('is-hidden');
  els.landing.classList.remove('is-hidden', 'is-leaving');
  engine.startAttract(toRunConfig(profile));
  updateLanding();
  updateMuteUI();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function beginRun(): void {
  clearBeatdownUI();
  lastRunResult = null;
  const fromLanding = !els.landing.classList.contains('is-hidden') && engine.getState() === 'attract';
  currentModal = null;
  els.modalRoot.innerHTML = '';
  document.body.classList.remove('is-paused', 'is-over');
  document.body.classList.add('is-playing');
  els.hud.classList.remove('is-hidden');
  engine.startRun(toRunConfig(profile));
  updateLanding();
  updateMuteUI();
  if (fromLanding) {
    els.landing.classList.add('is-leaving');
    window.setTimeout(() => {
      if (engine.getState() !== 'attract') els.landing.classList.add('is-hidden');
    }, 360);
  } else {
    els.landing.classList.add('is-hidden');
    els.landing.classList.remove('is-leaving');
  }
  syncTouchVisibility();
}

function openPauseModal(): void {
  if (engine.getState() !== 'playing') return;
  engine.pause();
  document.body.classList.remove('is-boosting');
  const hud = engine.getLastHud();
  const loss = hud?.loss ?? 0;
  const distance = hud?.distance ?? 0;
  const speed = hud?.speedKmh ?? 0;
  const html = `
    <div class="modal-backdrop" role="presentation">
      <section class="modal-card pause-card" role="dialog" aria-modal="true" aria-labelledby="pause-title">
        <div class="modal-head">
          <div>
            <span class="modal-kicker">TAKE A BREAK · 暂停</span>
            <h2 id="pause-title">电鸡靠边停一停</h2>
            <p>晚高峰不会走，饮淡茶再继续都未迟。</p>
          </div>
        </div>
        <div class="pause-stats">
          <div class="pause-stat"><small>当前广州损失</small><strong>¥${formatMoney(loss)}</strong></div>
          <div class="pause-stat"><small>已行驶</small><strong>${formatMoney(distance)} m</strong></div>
          <div class="pause-stat"><small>当前时速</small><strong>${speed} km/h</strong></div>
        </div>
        <div class="modal-actions">
          <button class="btn btn-ghost" id="btn-pause-home" type="button">返回首页</button>
          <button class="btn btn-primary" id="btn-pause-resume" type="button">继续出发 →</button>
        </div>
      </section>
    </div>`;
  openModal('pause', html);
}

function handleGameOver(result: RunResult): void {
  lastRunResult = result;
  clearBeatdownUI();
  result.isNewBest = result.loss > profile.bestLoss && result.loss > 0;
  profile.bestLoss = Math.max(profile.bestLoss, result.loss);
  profile.wallet += Math.max(0, result.walletEarned);
  profile.runs += 1;
  const now = new Date();
  const dateLabel = `${now.getMonth() + 1}月${now.getDate()}日 ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const score: ScoreEntry = {
    name: result.name,
    loss: result.loss,
    distance: result.distance,
    date: dateLabel,
    rating: result.rating,
  };
  profile.scores = [score, ...profile.scores]
    .sort((a, b) => b.loss - a.loss || b.distance - a.distance)
    .slice(0, MAX_SCORES);
  saveProfile();
  updateLanding();
  updateMuteUI();
  document.body.classList.remove('is-boosting');
  els.touchControls.classList.add('is-hidden');
  renderResultModal(result);
}

function renderResultModal(result: RunResult): void {
  const now = new Date();
  const editionDate = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`;
  const story = `据现场街坊报料，${result.name} 骑住两轮电鸡杀入${result.zone}晚高峰，一路贡献 ${result.collisions} 次碰撞，最高连撞达到 ×${result.maxCombo}。最终因“${result.reasonLabel}”被逼收工，所幸人车平安，围观街坊一致表示：场面好睇，下次要戴头盔。`;
  const bestBadge = result.isNewBest ? '刷新个人最佳纪录' : `个人最佳 ¥${formatMoney(profile.bestLoss)}`;
  const html = `
    <div class="modal-backdrop result-backdrop" role="presentation">
      <article class="result-paper" role="dialog" aria-modal="true" aria-labelledby="result-headline">
        <header class="paper-masthead">
          <div class="paper-title">羊城电鸡报</div>
          <div class="paper-edition">${editionDate} · 晚高峰号外<br>第 ${String(profile.runs).padStart(4, '0')} 期 · 广州限定</div>
        </header>
        <div class="paper-headline-row">
          <div>
            <span class="paper-kicker">${escapeHtml(result.rating)} · ${escapeHtml(result.zone)}现场</span>
            <h2 class="paper-headline" id="result-headline">${escapeHtml(result.headline)}</h2>
            <p class="paper-subhead">${escapeHtml(result.subhead)}</p>
          </div>
          <div class="paper-score">
            <small>今 日 广 州 损 失</small>
            <strong>¥${formatMoney(result.loss)}</strong>
            <span>${escapeHtml(bestBadge)}</span>
          </div>
        </div>
        <div class="paper-stats">
          <div class="paper-stat"><small>行驶距离</small><strong>${formatMoney(result.distance)} m</strong></div>
          <div class="paper-stat"><small>最高时速</small><strong>${result.maxSpeed} km/h</strong></div>
          <div class="paper-stat"><small>碰撞次数</small><strong>${result.collisions} 次</strong></div>
          <div class="paper-stat"><small>最高连撞</small><strong>×${result.maxCombo}</strong></div>
        </div>
        <div class="paper-body">
          <div class="paper-story">
            <h3>阿广现场直击：电鸡一响，黄金万两</h3>
            <p>${escapeHtml(story)}</p>
          </div>
          <div class="paper-rating">
            <small>本 局 评 级</small>
            <strong>${escapeHtml(result.rating)}</strong>
            <span>${escapeHtml(result.ratingNote)}</span>
          </div>
        </div>
        <div class="paper-wallet">
          <span>本局赚到利是钱 +¥${formatMoney(result.walletEarned)} · 当前余额 ¥${formatMoney(profile.wallet)}</span>
          <strong>多谢帮衬广州经济</strong>
        </div>
        <div class="paper-actions">
          <button class="paper-btn" id="btn-result-home" type="button">返回首页</button>
          <button class="paper-btn" id="btn-result-share" type="button">复制战绩</button>
          <button class="paper-btn paper-btn-primary" id="btn-result-replay" type="button">再战一局 ⚡</button>
        </div>
        <p class="paper-disclaimer">本报纯属游戏虚构 · 现实骑行请戴头盔、守交规、勿模仿</p>
      </article>
    </div>`;
  openModal('result', html);
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to a temporary textarea below.
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.left = '-9999px';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}
function renderGuideModal(): void {
  const html = `
    <div class="modal-backdrop" role="presentation">
      <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="guide-title">
        <div class="modal-head">
          <div>
            <span class="modal-kicker">HOW TO PLAY · 4 秒上手</span>
            <h2 id="guide-title">点样做广州电鸡王？</h2>
            <p>唔系斗快，系斗胆：撞得多、走得远、甩得甩街坊，损失榜就有你份。</p>
          </div>
          <button class="modal-close" type="button" data-modal-close aria-label="关闭玩法说明">×</button>
        </div>
        <div class="guide-grid">
          <article class="guide-block">
            <span class="guide-emoji">💥</span>
            <h3>撞车撞人涨“广州损失”</h3>
            <p>撞到私家车、的士、货车或者撞倒行人都会涨损失；4.8 秒内连续撞击叠加 Combo，金额越滚越大。</p>
          </article>
          <article class="guide-block">
            <span class="guide-emoji">🚌</span>
            <h3>公交、泥头车一碰收工</h3>
            <p>它们脚下的红圈是死亡警戒线，碰到即结束本局。宁等三分，不抢一秒。</p>
          </article>
          <article class="guide-block">
            <span class="guide-emoji">🏃</span>
            <h3>撞倒行人会惹街坊追</h3>
            <p>撞倒行人会惹街坊追上来，被追上会被按低当街暴打；按氮气、持续高速或者拐入巷口都可以甩开，被捉够三次就要“埋单”收工。</p>
          </article>
          <article class="guide-block">
            <span class="guide-emoji">⚡</span>
            <h3>换电、喇叭、大声公</h3>
            <p>压过黄色换电区回复 28% 电量；喇叭震开前车；大声公每局三次，直接清出安全通道。</p>
          </article>
        </div>
        <div class="guide-keys">
          <div><kbd>W</kbd><kbd>↑</kbd> 扭电门</div>
          <div><kbd>S</kbd><kbd>↓</kbd> 刹停 / 倒车</div>
          <div><kbd>A</kbd><kbd>D</kbd> 左右转向</div>
          <div><kbd>Space</kbd> 氮气加速</div>
          <div><kbd>H</kbd> 按喇叭震慑</div>
          <div><kbd>E</kbd> 使用大声公</div>
          <div><kbd>C</kbd> 切换镜头</div>
          <div><kbd>P</kbd> 暂停游戏</div>
        </div>
        <div class="modal-actions">
          <button class="btn btn-primary" type="button" data-modal-close>明啦，出发！</button>
        </div>
      </section>
    </div>`;
  openModal('guide', html);
}

function renderGarageModal(): void {
  const upgradeKeys = Object.keys(UPGRADE_META) as Array<keyof UpgradeLevels>;
  const upgrades = upgradeKeys.map((key) => {
    const meta = UPGRADE_META[key];
    const level = profile.upgrades[key];
    const maxed = level >= UPGRADE_MAX;
    const cost = maxed ? 0 : (UPGRADE_COSTS[key][level] ?? 0);
    const affordable = profile.wallet >= cost;
    const pips = Array.from({ length: UPGRADE_MAX }, (_, index) => `<i class="${index < level ? 'is-on' : ''}"></i>`).join('');
    const buttonLabel = maxed ? '已满级' : affordable ? `升级 · ¥${cost}` : `仲差 ¥${cost - profile.wallet} · 升级`;
    return `
      <article class="upgrade-card">
        <span class="upgrade-icon">${meta.icon}</span>
        <h3>${meta.name}</h3>
        <p>${meta.description}</p>
        <div class="level-pips" aria-label="当前等级 ${level} / ${UPGRADE_MAX}">${pips}</div>
        <button class="btn-upgrade" type="button" data-upgrade="${key}" ${maxed ? 'disabled' : ''}>${buttonLabel}</button>
      </article>`;
  }).join('');

  const paints = PAINTS.map((paint: PaintOption) => {
    const owned = profile.ownedPaints.includes(paint.id);
    const equipped = profile.paint === paint.id;
    const label = equipped ? '已装备' : owned ? '点击换上' : `¥${paint.price} 解锁`;
    return `
      <button class="paint-card${equipped ? ' is-equipped' : ''}" type="button" data-paint="${paint.id}" aria-pressed="${equipped}">
        <span class="paint-swatch" style="background:${paint.color}"></span>
        <strong>${paint.name}</strong>
        <small>${label}</small>
      </button>`;
  }).join('');

  const html = `
    <div class="modal-backdrop" role="presentation">
      <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="garage-title">
        <div class="modal-head">
          <div>
            <span class="modal-kicker">GARAGE · 电鸡改装厂</span>
            <h2 id="garage-title">入厂执一执，快过快递</h2>
            <p>用跑单赚到的利是钱升级电机、电池同护杠，再换套抢眼涂装。</p>
          </div>
          <span class="wallet-pill">利是钱 ¥${formatMoney(profile.wallet)}</span>
          <button class="modal-close" type="button" data-modal-close aria-label="关闭改装厂">×</button>
        </div>
        <div class="garage-section-title"><span>性能升级 · 最高 Lv.${UPGRADE_MAX}</span><span>即刻生效</span></div>
        <div class="upgrade-grid">${upgrades}</div>
        <div class="garage-section-title"><span>车身涂装</span><span>点击解锁 / 装备</span></div>
        <div class="paint-grid">${paints}</div>
        <div class="modal-actions">
          <button class="btn btn-primary" type="button" data-modal-close>改装完成，去兜风</button>
        </div>
      </section>
    </div>`;
  openModal('garage', html);
}

function handleUpgrade(key: string): void {
  if (!(key in UPGRADE_META)) return;
  const upgradeKey = key as keyof UpgradeLevels;
  const level = profile.upgrades[upgradeKey];
  if (level >= UPGRADE_MAX) {
    showToast('这项改装已经满级啦', 'normal');
    return;
  }
  const cost = UPGRADE_COSTS[upgradeKey][level] ?? 0;
  if (profile.wallet < cost) {
    showToast('冇钱啦，快啲去搵钱啦！', 'danger');
    return;
  }
  profile.wallet -= cost;
  profile.upgrades[upgradeKey] = level + 1;
  saveProfile();
  engine.setPreviewConfig(toRunConfig(profile));
  updateLanding();
  renderGarageModal();
  showToast(`🔧 ${UPGRADE_META[upgradeKey].name} 升到 Lv.${level + 1}！`, 'good');
}

function handlePaint(paintId: string): void {
  const paint = PAINTS.find((item) => item.id === paintId);
  if (!paint) return;
  const owned = profile.ownedPaints.includes(paint.id);
  if (!owned) {
    if (profile.wallet < paint.price) {
      showToast('冇钱啦，快啲去搵钱啦！', 'danger');
      return;
    }
    profile.wallet -= paint.price;
    profile.ownedPaints.push(paint.id);
  }
  const changed = profile.paint !== paint.id;
  profile.paint = paint.id;
  saveProfile();
  engine.setPreviewConfig(toRunConfig(profile));
  updateLanding();
  renderGarageModal();
  if (!owned) {
    showToast(`🎨 已解锁并换上「${paint.name}」`, 'good');
  } else if (changed) {
    showToast(`🎨 已换上「${paint.name}」`, 'good');
  }
}

function renderLeaderboardModal(): void {
  const rivals = LOCAL_RIVALS.map((entry) => ({ ...entry, isYou: false }));
  const playerScores = profile.scores.map((entry) => ({ ...entry, isYou: true }));
  const ranked = [...rivals, ...playerScores]
    .sort((a, b) => b.loss - a.loss || b.distance - a.distance)
    .slice(0, MAX_SCORES);
  const rows = ranked.map((entry, index) => {
    const rank = index + 1;
    return `
      <div class="board-row${entry.isYou ? ' is-you' : ''}">
        <span class="board-rank">${rank === 1 ? '冠' : rank === 2 ? '亚' : rank === 3 ? '季' : String(rank).padStart(2, '0')}</span>
        <div class="board-person">
          <strong>${escapeHtml(entry.name)}${entry.isYou ? '（我）' : ''}</strong>
          <small>${formatMoney(entry.distance)} m · ${escapeHtml(entry.rating)} · ${escapeHtml(entry.date)}</small>
        </div>
        <strong class="board-loss">¥${formatMoney(entry.loss)}</strong>
      </div>`;
  }).join('');

  const html = `
    <div class="modal-backdrop" role="presentation">
      <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="leaderboard-title">
        <div class="modal-head">
          <div>
            <span class="modal-kicker">GUANGZHOU HALL OF FAME · 悬赏榜</span>
            <h2 id="leaderboard-title">广州损失排行榜</h2>
            <p>损失越大，排位越高。榜单只记低广州损失，唔系光荣，但系有排讲。</p>
          </div>
          <button class="modal-close" type="button" data-modal-close aria-label="关闭排行榜">×</button>
        </div>
        <div class="board-list">${rows}</div>
        <div class="modal-actions">
          <button class="btn btn-primary" type="button" data-modal-close>我要上榜！</button>
        </div>
      </section>
    </div>`;
  openModal('leaderboard', html);
}

function renderSettingsModal(): void {
  const name = escapeHtml(profile.playerName);
  const html = `
    <div class="modal-backdrop" role="presentation">
      <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div class="modal-head">
          <div>
            <span class="modal-kicker">SETTINGS · 游戏设置</span>
            <h2 id="settings-title">调校你的电鸡体验</h2>
            <p>改个响当当嘅车手名，再拣吓声音同操作习惯。设置会自动保存在本机。</p>
          </div>
          <button class="modal-close" type="button" data-modal-close aria-label="关闭设置">×</button>
        </div>
        <div class="settings-list">
          <div class="setting-row">
            <div>
              <strong>游戏声音</strong>
              <small>喇叭、碰撞、换电同界面提示音</small>
            </div>
            <button class="switch${profile.muted ? '' : ' is-on'}" id="btn-setting-mute" type="button" aria-label="游戏声音" aria-pressed="${!profile.muted}"></button>
          </div>
          <div class="setting-row">
            <div>
              <strong>车手名号</strong>
              <small>出现在排行榜同结算报纸上，最多 12 个字</small>
            </div>
            <input class="text-input" id="input-player-name" type="text" maxlength="12" value="${name}" autocomplete="off" spellcheck="false" aria-label="车手名号" />
          </div>
          <div class="setting-row">
            <div>
              <strong>操作方式</strong>
              <small>电脑：WASD / 方向键 + 空格氮气，S 刹停后继续按住倒车；手机：屏幕两侧电门、转向同氮气按钮</small>
            </div>
            <span class="wallet-pill">自动适配</span>
          </div>
          <div class="setting-row">
            <div>
              <strong>镜头切换</strong>
              <small>追尾镜头、航拍广角、第一视角，可在游戏中按 C 或点镜头按钮切换</small>
            </div>
            <span class="wallet-pill">3 种视角</span>
          </div>
        </div>
        <div class="modal-actions">
          <button class="btn btn-ghost" type="button" data-modal-close>取消</button>
          <button class="btn btn-primary" id="btn-save-settings" type="button">保存设置</button>
        </div>
      </section>
    </div>`;
  openModal('settings', html);
}

function toggleMute(): void {
  profile.muted = !profile.muted;
  engine.setMuted(profile.muted);
  engine.setPreviewConfig(toRunConfig(profile));
  saveProfile();
  updateMuteUI();
  if (engine.getState() === 'attract' && currentModal === 'settings') {
    updateMuteUI();
    showToast(profile.muted ? '🔇 已静音' : '🔊 声音已开启', 'normal');
  } else {
    showToast(profile.muted ? '🔇 已静音' : '🔊 声音已开启', 'normal');
  }
}

function commitPlayerName(rawValue: string, notify = true): string {
  const clean = rawValue.trim().replace(/\s+/g, ' ').slice(0, 12) || DEFAULT_PROFILE.playerName;
  const changed = clean !== profile.playerName;
  profile.playerName = clean;
  saveProfile();
  engine.setPreviewConfig(toRunConfig(profile));
  updateLanding();
  const input = els.modalRoot.querySelector<HTMLInputElement>('#input-player-name');
  if (input && input.value !== clean) input.value = clean;
  if (notify && changed) showToast(`🪪 车手名号已改为「${clean}」`, 'good');
  return clean;
}
const callbacks: GameCallbacks = {
  onHud: updateHud,
  onGameOver: handleGameOver,
  onImpact: showImpact,
  onNotify: showToast,
  onPauseRequest: openPauseModal,
  onZoneChange: (zone) => {
    els.hudZone.textContent = zone;
  },
  onFlash: triggerFlash,
  onBeatdown: applyBeatdownUi,
};

els.btnStart.addEventListener('click', beginRun);
els.btnGuide.addEventListener('click', renderGuideModal);
els.btnGarage.addEventListener('click', renderGarageModal);
els.btnGarageTile.addEventListener('click', renderGarageModal);
els.btnLeaderboard.addEventListener('click', renderLeaderboardModal);
els.landingStatRuns.addEventListener('click', renderLeaderboardModal);
els.landingStatWallet.addEventListener('click', renderGarageModal);
els.btnSettings.addEventListener('click', renderSettingsModal);
els.btnHomeLogo.addEventListener('click', () => {
  if (engine.getState() === 'attract' && currentModal === null) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } else {
    showLanding();
  }
});

els.btnHudMute.addEventListener('click', toggleMute);
els.btnHudCamera.addEventListener('click', () => {
  engine.cycleCamera();
});
els.btnHudPause.addEventListener('click', openPauseModal);
els.btnHudBomb.addEventListener('click', () => {
  engine.triggerBomb();
});

els.modalRoot.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;

  if (target.classList.contains('modal-backdrop')) {
    if (currentModal !== 'result') closeCurrentModal();
    return;
  }

  const closeTrigger = target.closest<HTMLElement>('[data-modal-close]');
  if (closeTrigger) {
    closeCurrentModal();
    return;
  }

  const button = target.closest<HTMLButtonElement>('button');
  if (!button) return;

  if (button.dataset.upgrade) {
    handleUpgrade(button.dataset.upgrade);
    return;
  }
  if (button.dataset.paint) {
    handlePaint(button.dataset.paint);
    return;
  }

  switch (button.id) {
    case 'btn-pause-resume':
      closeCurrentModal();
      break;
    case 'btn-pause-home':
      showLanding();
      break;
    case 'btn-result-replay':
      beginRun();
      break;
    case 'btn-result-home':
      showLanding();
      break;
    case 'btn-result-share': {
      const result = lastRunResult;
      const name = result?.name?.trim() || profile.playerName || DEFAULT_PROFILE.playerName;
      const loss = result?.loss ?? profile.bestLoss;
      const distance = result?.distance ?? 0;
      const shareText = `我在《广州电鸡王》骑两轮电鸡冲广州晚高峰，${name} 本局广州损失 ¥${formatMoney(loss)}，跑了 ${formatMoney(distance)} 米！来北京路同我斗过！`;
      void copyText(shareText).then((copied) => {
        showToast(copied ? '📋 战绩已复制，快去晒给街坊睇' : '复制失败，截图分享一样够威', copied ? 'good' : 'danger');
      });
      break;
    }
    case 'btn-setting-mute':
      toggleMute();
      break;
    case 'btn-save-settings': {
      const input = els.modalRoot.querySelector<HTMLInputElement>('#input-player-name');
      commitPlayerName(input?.value ?? profile.playerName, false);
      clearModal();
      showToast('✅ 设置已保存', 'good');
      break;
    }
    default:
      break;
  }
});

els.modalRoot.addEventListener('change', (event) => {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.id === 'input-player-name') {
    commitPlayerName(target.value);
  }
});

els.modalRoot.addEventListener('keydown', (event) => {
  const target = event.target;
  if (event.key !== 'Enter' || !(target instanceof HTMLInputElement) || target.id !== 'input-player-name') return;
  event.preventDefault();
  commitPlayerName(target.value);
  target.blur();
});

window.addEventListener('keydown', (event) => {
  if (event.code !== 'Enter' || event.repeat) return;
  if (event.target instanceof HTMLButtonElement) return;
  if (event.target instanceof HTMLElement) {
    const tag = event.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target.isContentEditable) return;
  }
  if (currentModal === 'result') {
    event.preventDefault();
    beginRun();
  } else if (currentModal === null && engine.getState() === 'attract') {
    event.preventDefault();
    beginRun();
  }
});

window.addEventListener('resize', syncTouchVisibility);

declare global {
  interface Window {
    __dianji?: {
      engine: GameEngine;
      getProfile: () => PlayerProfile;
      startRun: () => void;
      openGarage: () => void;
    };
  }
}

engine = new GameEngine(els.canvas, callbacks);
engine.setPreviewConfig(toRunConfig(profile));
engine.setMuted(profile.muted);
engine.startAttract();
updateLanding();
updateMuteUI();
syncTouchVisibility();

window.__dianji = {
  engine,
  getProfile: () => JSON.parse(JSON.stringify(profile)) as PlayerProfile,
  startRun: beginRun,
  openGarage: renderGarageModal,
};