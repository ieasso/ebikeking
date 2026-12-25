import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'screenshots');
const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const port = process.env.E2E_PORT || '4174';
const baseUrl = process.env.E2E_URL || `http://127.0.0.1:${port}`;
let server = null;
let browser = null;

async function waitForServer(url, timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Keep polling until Vite is ready.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function watchPage(page, errors) {
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
}

async function waitForEngine(page) {
  await page.waitForFunction(() => Boolean(window.__dianji?.engine), null, { timeout: 15000 });
  await page.waitForTimeout(650);
}

async function runDesktopSuite() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  watchPage(page, errors);

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await waitForEngine(page);
  assert.equal(await page.locator('#landing-screen').isVisible(), true, 'landing screen should be visible');
  assert.equal((await page.locator('#game-title').innerText()).replace(/\s+/g, ''), '广州电鸡王');
  const headerTags = (await page.locator('.header-tags > *').allInnerTexts()).map((text) => text.trim());
  assert.deepEqual(headerTags, ['广州限定'], `landing should only keep the 广州限定 tag, got ${JSON.stringify(headerTags)}`);
  const headerText = await page.locator('.header-tags').innerText();
  assert.ok(!headerText.includes('3D 街机') && !headerText.includes('两轮电鸡'), `removed header tags should be gone, got ${headerText}`);
  assert.equal(await page.locator('#beatdown').isVisible(), false, 'beatdown overlay should stay hidden while on the landing screen');
  await page.screenshot({ path: path.join(shots, 'desktop-landing.png') });

  await page.click('#btn-guide');
  await page.waitForSelector('#guide-title');
  assert.ok((await page.locator('.guide-block').count()) >= 4);
  await page.locator('.modal-close').click();
  assert.equal(await page.locator('.modal-backdrop').count(), 0);

  await page.evaluate(() => {
    localStorage.setItem('dianji-rush-save-v1', JSON.stringify({
      wallet: 500,
      bestLoss: 0,
      runs: 0,
      upgrades: { motor: 0, battery: 0, guard: 0 },
      paint: 'yellow',
      ownedPaints: ['yellow'],
      muted: false,
      playerName: '测试电鸡手',
      scores: [],
    }));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForEngine(page);

  await page.click('#btn-garage');
  await page.waitForSelector('#garage-title');
  await page.click('[data-upgrade="battery"]');
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.__dianji.getProfile().upgrades.battery), 1);
  await page.click('[data-paint="mint"]');
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.__dianji.getProfile().paint), 'mint');
  assert.equal(await page.evaluate(() => window.__dianji.getProfile().wallet), 420);
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shots, 'desktop-garage.png') });
  await page.locator('.modal-close').click();

  // Custom nickname flows into the saved profile and every finished run.
  await page.click('#btn-settings');
  await page.waitForSelector('#settings-title');
  await page.fill('#input-player-name', '西关电鸡王');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(80);
  assert.equal(await page.evaluate(() => window.__dianji.getProfile().playerName), '西关电鸡王');
  await page.click('#btn-setting-mute');
  assert.equal(await page.evaluate(() => window.__dianji.getProfile().muted), true);
  await page.click('#btn-save-settings');
  assert.equal(await page.locator('.modal-backdrop').count(), 0);

  await page.click('#btn-start');
  await page.waitForFunction(() => window.__dianji.engine.getState() === 'playing');
  await page.evaluate(() => window.__dianji.engine.debugSetInvulnerable(true));
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => {
    const snapshot = window.__dianji.engine.debugSnapshot();
    return snapshot.speedKmh > 20 && snapshot.distance > 10;
  }, null, { timeout: 10000, polling: 100 });
  await page.keyboard.up('KeyW');
  const moving = await page.evaluate(() => window.__dianji.engine.debugSnapshot());
  assert.ok(moving.speedKmh > 20, `expected speed > 20, got ${moving.speedKmh}`);
  assert.ok(moving.distance > 10, `expected distance > 10, got ${moving.distance}`);
  assert.ok(moving.cameraZ < 0, `camera should travel forward with scooter, got z=${moving.cameraZ}`);
  assert.ok(moving.cameraFollowOffset > 4 && moving.cameraFollowOffset < 11, `chase camera should stay behind scooter, got offset ${moving.cameraFollowOffset}`);
  assert.equal(await page.locator('#hud').isVisible(), true);
  await page.screenshot({ path: path.join(shots, 'desktop-playing.png') });

  // Brake to a stop, then keep holding S to reverse; the speed ring should turn green with an R prefix.
  let reversingSnapshot = null;
  await page.keyboard.down('KeyS');
  try {
    await page.waitForFunction(() => {
      const snapshot = window.__dianji.engine.debugSnapshot();
      return snapshot.signedSpeedKmh < -7 && snapshot.reversing === true;
    }, null, { timeout: 6000, polling: 60 });
    const reverseStart = await page.evaluate(() => window.__dianji.engine.debugSnapshot());
    assert.ok(reverseStart.signedSpeedKmh < -7, `holding S should reverse the scooter, got ${reverseStart.signedSpeedKmh} km/h`);
    assert.equal(await page.evaluate(() => Boolean(document.getElementById('speed-ring')?.classList.contains('is-reverse'))), true, 'speed ring should switch to reverse styling');
    assert.equal(await page.evaluate(() => document.body.classList.contains('is-reversing')), true, 'body should flag reversing');
    // Keep holding S and verify the scooter physically travels backwards (+z) while reversing.
    await page.waitForFunction((startZ) => {
      const snapshot = window.__dianji.engine.debugSnapshot();
      return snapshot.signedSpeedKmh < -7 && snapshot.z > startZ + 1.5;
    }, reverseStart.z, { timeout: 4000, polling: 60 });
    reversingSnapshot = await page.evaluate(() => window.__dianji.engine.debugSnapshot());
    assert.ok(reversingSnapshot.signedSpeedKmh < -7, `holding S should keep reversing, got ${reversingSnapshot.signedSpeedKmh} km/h`);
    assert.ok(reversingSnapshot.z > reverseStart.z + 1.5, `reversing should travel back towards the start (z ${reverseStart.z} -> ${reversingSnapshot.z})`);
    await page.waitForTimeout(140);
    await page.screenshot({ path: path.join(shots, 'desktop-reverse.png') });
  } finally {
    await page.keyboard.up('KeyS');
  }
  assert.ok(reversingSnapshot, 'reverse snapshot should have been captured');

  // Driving forward again should clear the reverse styling.
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(() => {
      const snapshot = window.__dianji.engine.debugSnapshot();
      const ring = document.getElementById('speed-ring');
      return snapshot.signedSpeedKmh > 12 && snapshot.reversing === false && Boolean(ring) && !ring.classList.contains('is-reverse');
    }, null, { timeout: 6000, polling: 60 });
  } finally {
    await page.keyboard.up('KeyW');
  }
  assert.equal(await page.evaluate(() => document.body.classList.contains('is-reversing')), false, 'body should clear the reversing flag when driving forward');

  await page.evaluate(() => window.__dianji.engine.debugTriggerCollision('car'));
  await page.evaluate(() => window.__dianji.engine.debugTriggerCollision('car'));
  await page.waitForTimeout(250);
  const afterHits = await page.evaluate(() => window.__dianji.engine.debugSnapshot());
  assert.ok(afterHits.loss > 0, 'collision should add loss');
  assert.ok(afterHits.comboStreak >= 2, 'second collision should build combo');
  assert.ok((await page.locator('#hud-loss').innerText()).replaceAll(',', '') !== '0');

  await page.keyboard.press('KeyH');
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(120);
  const afterGadgets = await page.evaluate(() => window.__dianji.engine.debugSnapshot());
  assert.equal(afterGadgets.bombs, 2, 'bomb should consume one charge');
  await page.keyboard.press('KeyC');
  assert.notEqual(await page.evaluate(() => window.__dianji.engine.getCameraMode()), 'chase');
  await page.waitForFunction(() => {
    const snapshot = window.__dianji.engine.debugSnapshot();
    return snapshot.cameraMode === 'far' && snapshot.cameraFollowOffset > 11 && snapshot.cameraFollowOffset < 16;
  }, null, { timeout: 5000, polling: 100 });

  await page.keyboard.press('KeyP');
  await page.waitForSelector('#pause-title');
  assert.equal(await page.evaluate(() => window.__dianji.engine.getState()), 'paused');
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shots, 'desktop-pause.png') });
  await page.click('#btn-pause-resume');
  await page.waitForFunction(() => window.__dianji.engine.getState() === 'playing');
  await page.keyboard.press('KeyC');
  await page.waitForFunction(() => {
    const snapshot = window.__dianji.engine.debugSnapshot();
    return snapshot.cameraMode === 'first' && snapshot.cameraFollowOffset > 0 && snapshot.cameraFollowOffset < 1;
  }, null, { timeout: 5000, polling: 100 });
  await page.keyboard.press('KeyC');
  await page.waitForFunction(() => {
    const snapshot = window.__dianji.engine.debugSnapshot();
    return snapshot.cameraMode === 'chase' && snapshot.cameraFollowOffset > 6 && snapshot.cameraFollowOffset < 10;
  }, null, { timeout: 5000, polling: 100 });

  await page.evaluate(() => window.__dianji.engine.debugTriggerCollision('bus'));
  await page.waitForSelector('#result-headline');
  assert.equal(await page.evaluate(() => window.__dianji.engine.getState()), 'over');
  const busHeadline = await page.locator('#result-headline').innerText();
  assert.ok(busHeadline.includes('公交'), `bus finish headline should mention 公交, got: ${busHeadline}`);
  const afterRun = await page.evaluate(() => window.__dianji.getProfile());
  assert.equal(afterRun.runs, 1);
  assert.ok(afterRun.wallet > 420, 'run should award wallet');
  assert.ok(afterRun.scores.length >= 1);
  assert.equal(afterRun.scores[0].name, '西关电鸡王', 'score entries should carry the custom nickname');
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shots, 'desktop-result.png') });

  // Share copy must use this run's actual name / loss / distance instead of stale best values.
  await page.evaluate(() => {
    window.__copiedText = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => { window.__copiedText = String(text); } },
    });
  });
  await page.click('#btn-result-share');
  await page.waitForFunction(() => window.__copiedText.length > 0, null, { timeout: 2000, polling: 40 });
  const shareText = await page.evaluate(() => window.__copiedText);
  const shareScore = afterRun.scores[0];
  const expectedLoss = Math.round(shareScore.loss).toLocaleString('zh-CN');
  const expectedDistance = Math.round(shareScore.distance).toLocaleString('zh-CN');
  assert.ok(shareText.includes('西关电鸡王'), `share text should include the rider nickname, got: ${shareText}`);
  assert.ok(shareText.includes(`¥${expectedLoss}`), `share text should include this run's loss ¥${expectedLoss}, got: ${shareText}`);
  assert.ok(shareText.includes(`${expectedDistance} 米`), `share text should include this run's distance ${expectedDistance} m, got: ${shareText}`);

  await page.click('#btn-result-replay');
  await page.waitForFunction(() => window.__dianji.engine.getState() === 'playing');
  await page.evaluate(() => window.__dianji.engine.debugSetInvulnerable(true));
  assert.equal(await page.locator('.modal-backdrop').count(), 0);

  await page.evaluate(() => window.__dianji.engine.debugTriggerCollision('truck'));
  await page.waitForSelector('#result-headline');
  await page.click('#btn-result-home');
  await page.waitForFunction(() => window.__dianji.engine.getState() === 'attract');
  assert.equal(await page.locator('#landing-screen').isVisible(), true);

  await page.click('#btn-leaderboard');
  await page.waitForSelector('#leaderboard-title');
  assert.ok((await page.locator('.board-row').count()) >= 6);
  const myRows = page.locator('.board-row.is-you');
  assert.ok((await myRows.count()) >= 1, 'leaderboard should mark the player rows');
  const myRowTexts = await myRows.allInnerTexts();
  assert.ok(
    myRowTexts.some((text) => text.includes('西关电鸡王') && text.includes('（我）')),
    `leaderboard should list the custom nickname with （我）, got ${JSON.stringify(myRowTexts)}`,
  );
  assert.ok(myRowTexts.every((text) => !text.includes('测试电鸡手')), `stale nickname should not leak into new scores, got ${JSON.stringify(myRowTexts)}`);
  await page.locator('.modal-close').click();

  // Broke wallet: upgrading the motor or buying a paint must show the exact Cantonese warning.
  await page.evaluate(() => {
    const save = JSON.parse(localStorage.getItem('dianji-rush-save-v1'));
    save.wallet = 0;
    localStorage.setItem('dianji-rush-save-v1', JSON.stringify(save));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForEngine(page);
  await page.click('#btn-garage');
  await page.waitForSelector('#garage-title');
  const freezeBrokeToast = () => {
    const toast = document.querySelector('#toast-layer .toast:last-child');
    if (!toast
      || toast.textContent?.trim() !== '冇钱啦，快啲去搵钱啦！'
      || !toast.classList.contains('is-danger')
      || toast.classList.contains('is-out')) return false;
    // SwiftShader roundtrips can outlast the auto-dismiss timer; pin an identical copy for assertions and screenshots.
    const copy = toast.cloneNode(true);
    toast.replaceWith(copy);
    return true;
  };
  await page.click('[data-upgrade="motor"]');
  await page.waitForFunction(freezeBrokeToast, null, { timeout: 5000, polling: 40 });
  // Capture the warning while the toast is live so it visibly sits above the garage modal.
  await page.screenshot({ path: path.join(shots, 'desktop-garage-broke.png') });
  const brokeUpgradeToast = page.locator('#toast-layer .toast').last();
  assert.equal((await brokeUpgradeToast.innerText()).trim(), '冇钱啦，快啲去搵钱啦！', 'broke motor upgrade should show the exact warning');
  assert.equal(await brokeUpgradeToast.evaluate((el) => el.classList.contains('is-danger')), true, 'broke toast should use danger styling');
  const brokeProfile = await page.evaluate(() => window.__dianji.getProfile());
  assert.equal(brokeProfile.wallet, 0, 'failed motor upgrade must not change the wallet');
  assert.equal(brokeProfile.upgrades.motor, 0, 'failed motor upgrade must not raise the motor level');
  await page.evaluate(() => { document.querySelectorAll('#toast-layer .toast').forEach((el) => el.remove()); });
  await page.click('[data-paint="pink"]');
  await page.waitForFunction(freezeBrokeToast, null, { timeout: 5000, polling: 40 });
  const brokePaintToast = page.locator('#toast-layer .toast').last();
  assert.equal((await brokePaintToast.innerText()).trim(), '冇钱啦，快啲去搵钱啦！', 'broke paint purchase should show the exact warning');
  assert.equal(await brokePaintToast.evaluate((el) => el.classList.contains('is-danger')), true, 'broke paint toast should use danger styling');
  const brokeProfileAfterPaint = await page.evaluate(() => window.__dianji.getProfile());
  assert.equal(brokeProfileAfterPaint.wallet, 0, 'failed paint purchase must not change the wallet');
  assert.equal(brokeProfileAfterPaint.ownedPaints.includes('pink'), false, 'failed paint purchase must not unlock the paint');
  await page.locator('.modal-close').click();

  assert.deepEqual(errors, [], `desktop page errors: ${errors.join('\n')}`);
  await context.close();
  return { moving, afterHits, afterRun, reversing: reversingSnapshot, shareText, myRowTexts };
}

async function runMobileSuite() {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  const errors = [];
  watchPage(page, errors);

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await waitForEngine(page);
  await page.screenshot({ path: path.join(shots, 'mobile-landing.png') });
  assert.equal(await page.locator('#btn-start').isVisible(), true);

  await page.tap('#btn-start');
  await page.waitForFunction(() => window.__dianji.engine.getState() === 'playing');
  await page.evaluate(() => window.__dianji.engine.debugSetInvulnerable(true));
  await page.waitForTimeout(150);
  assert.equal(await page.locator('#touch-controls').isVisible(), true, 'touch controls should show on mobile');
  const boostBox = await page.locator('[data-action="boost"]').boundingBox();
  assert.ok(boostBox && boostBox.x >= 0 && boostBox.x + boostBox.width <= 390, 'boost control should fit inside the mobile viewport');

  const gas = page.locator('[data-action="gas"]');
  await gas.dispatchEvent('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true });
  await page.waitForFunction(() => {
    const snapshot = window.__dianji.engine.debugSnapshot();
    return snapshot.speedKmh > 20 && snapshot.distance > 10;
  }, null, { timeout: 10000, polling: 100 });
  await gas.dispatchEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true });
  const moving = await page.evaluate(() => window.__dianji.engine.debugSnapshot());
  assert.ok(moving.speedKmh > 20, `mobile gas should move scooter, got ${moving.speedKmh}`);
  assert.ok(moving.cameraZ < 0, `mobile camera should travel forward with scooter, got z=${moving.cameraZ}`);
  assert.ok(moving.cameraFollowOffset > 4 && moving.cameraFollowOffset < 11, `mobile chase camera should stay behind scooter, got offset ${moving.cameraFollowOffset}`);
  await page.screenshot({ path: path.join(shots, 'mobile-playing.png') });

  await page.evaluate(() => window.__dianji.engine.debugTriggerCollision('car'));
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(shots, 'mobile-playing-hit.png') });

  await page.evaluate(() => window.__dianji.engine.debugTriggerCollision('bus'));
  await page.waitForSelector('#result-headline');
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shots, 'mobile-result.png') });
  assert.equal(await page.locator('#btn-result-replay').isVisible(), true);
  assert.equal(await page.locator('#btn-result-home').isVisible(), true);

  assert.deepEqual(errors, [], `mobile page errors: ${errors.join('\n')}`);
  await context.close();
  return moving;
}

async function runMechanicsSuite() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  watchPage(page, errors);
  const read = () => page.evaluate(() => window.__dianji.engine.debugSnapshot());
  // Freeze the simulation while SwiftShader encodes screenshots so chasers and grace timers do not drift.
  const captureLive = async (file) => {
    await page.evaluate(() => window.__dianji.engine.pause());
    await page.screenshot({ path: path.join(shots, file) });
    await page.evaluate(() => window.__dianji.engine.resume());
  };

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await waitForEngine(page);
  await page.click('#btn-start');
  await page.waitForFunction(() => window.__dianji.engine.getState() === 'playing');

  const initial = await read();
  assert.ok(initial.pedestrians > 0, `street should be alive with pedestrians, got ${initial.pedestrians}`);
  assert.ok(initial.vendors > 0, `street stalls should have vendors, got ${initial.vendors}`);

  await page.evaluate(() => window.__dianji.engine.debugTriggerCollision('junction'));
  await page.waitForTimeout(350);
  const junction = await read();
  assert.equal(junction.inJunction, true, `junction snapshot should sit inside the crossroad, got ${JSON.stringify(junction)}`);
  assert.ok(junction.junction.length > 0, 'junction should report its name');
  await captureLive('desktop-junction.png');

  await page.keyboard.down('KeyW');
  await page.keyboard.down('ArrowRight');
  try {
    await page.waitForFunction(() => {
      const snapshot = window.__dianji.engine.debugSnapshot();
      return snapshot.alleySide === 1 && snapshot.x > 12;
    }, null, { timeout: 8000, polling: 80 });
  } catch (error) {
    throw new Error(`could not turn into the side alley: ${JSON.stringify(await read())} (${error.message})`);
  }
  await page.waitForTimeout(450);
  const alley = await read();
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ArrowRight');
  assert.equal(alley.alleySide, 1, `scooter should be riding inside the alley, got ${JSON.stringify(alley)}`);
  assert.ok(alley.x > 12, `scooter should have travelled into the alley, x=${alley.x}`);
  assert.ok(alley.inJunction, 'alley should still belong to the crossroad');
  assert.ok(alley.cameraX < alley.x, `alley camera should sit behind the scooter, cameraX=${alley.cameraX} x=${alley.x}`);
  await captureLive('desktop-alley.png');

  await page.evaluate(() => window.__dianji.engine.debugTriggerCollision('pedestrian'));
  await page.waitForTimeout(260);
  const chase = await read();
  assert.equal(chase.state, 'playing', 'pedestrian hit should not end the run immediately');
  assert.ok(chase.loss > alley.loss, `hitting a pedestrian should add loss (${alley.loss} -> ${chase.loss})`);
  assert.ok(chase.crowd > 0, `hitting a pedestrian should bring neighbours running, crowd=${chase.crowd}`);
  assert.ok(chase.chaserLabelsVisible >= 1, `chaser name labels should be visible while chasing, got ${chase.chaserLabelsVisible}`);
  await captureLive('desktop-pedestrian-chase.png');

  const readBeatdownUi = () => page.evaluate(() => ({
    body: document.body.classList.contains('is-beatdown'),
    active: Boolean(document.getElementById('beatdown')?.classList.contains('is-active')),
    final: Boolean(document.getElementById('beatdown')?.classList.contains('is-final')),
    title: document.getElementById('beatdown-title')?.textContent ?? '',
    sub: document.getElementById('beatdown-sub')?.textContent ?? '',
    pips: document.querySelectorAll('#beatdown-pips .is-on').length,
  }));

  // First capture: neighbours surround the stopped rider and stage a visible beatdown.
  try {
    await page.waitForFunction(() => {
      const snapshot = window.__dianji.engine.debugSnapshot();
      return snapshot.crowdGrabbed >= 1 && snapshot.beatdown === true && snapshot.state === 'playing';
    }, null, { timeout: 6000, polling: 60 });
  } catch (error) {
    throw new Error(`chaser never grabbed the stopped rider for a beatdown: ${JSON.stringify(await read())} (${error.message})`);
  }
  await page.waitForTimeout(170);
  const beatdown = await read();
  const beatdownUi = await readBeatdownUi();
  assert.equal(beatdown.state, 'playing', 'regular beatdown should keep the run alive');
  assert.equal(beatdown.beatdownFinal, false, 'first grab should be a regular beatdown, not the final one');
  assert.ok(beatdown.beatdownTimer > 0.4, `regular beatdown timer should still be running, got ${beatdown.beatdownTimer}`);
  assert.ok(beatdown.chaserLabelsVisible >= 1, `attackers should keep visible labels during beatdown, got ${beatdown.chaserLabelsVisible}`);
  assert.equal(beatdownUi.body, true, 'body should flag beatdown');
  assert.equal(beatdownUi.active, true, 'beatdown overlay should be active');
  assert.equal(beatdownUi.final, false, 'regular beatdown should not use final styling');
  assert.ok(beatdownUi.title.includes('按低暴打'), `beatdown banner should explain the mob beatdown, got: ${beatdownUi.title}`);
  assert.equal(beatdownUi.pips, 1, `first grab should light one beatdown pip, got ${beatdownUi.pips}`);
  await captureLive('desktop-beatdown.png');

  try {
    await page.waitForFunction(() => {
      const snapshot = window.__dianji.engine.debugSnapshot();
      return snapshot.beatdown === false && snapshot.state === 'playing' && snapshot.crowdGrabbed >= 1;
    }, null, { timeout: 6000, polling: 60 });
  } catch (error) {
    throw new Error(`regular beatdown never finished: ${JSON.stringify(await read())} (${error.message})`);
  }
  await page.waitForTimeout(160);
  const afterBeatdown = await read();
  const afterBeatdownUi = await readBeatdownUi();
  assert.equal(afterBeatdown.state, 'playing', 'run should continue after a non-final beatdown');
  assert.ok(afterBeatdown.crowd > 0, 'neighbours should still be chasing after the beatdown');
  assert.equal(afterBeatdownUi.body, false, 'body should clear the beatdown flag after the animation');
  assert.equal(afterBeatdownUi.active, false, 'beatdown overlay should hide after the animation');
  await page.waitForTimeout(900);
  const afterGrabIdle = await read();
  assert.equal(afterGrabIdle.crowdGrabbed, afterBeatdown.crowdGrabbed, 'grace window should prevent an instant follow-up grab while idling');
  assert.ok(afterGrabIdle.crowd > 0, 'neighbours must keep chasing until the rider actually speeds away');
  assert.equal(afterGrabIdle.state, 'playing', 'the run should remain active during the grace window');

  await page.keyboard.down('KeyW');
  await page.keyboard.down('ArrowRight');
  await page.keyboard.down('ShiftLeft');
  try {
    await page.waitForFunction(() => {
      const snapshot = window.__dianji.engine.debugSnapshot();
      return snapshot.crowd === 0 && snapshot.state === 'playing';
    }, null, { timeout: 8000, polling: 80 });
  } catch (error) {
    await page.keyboard.up('KeyW');
    await page.keyboard.up('ArrowRight');
    await page.keyboard.up('ShiftLeft');
    throw new Error(`could not shake the crowd by boosting down the alley: ${JSON.stringify(await read())} (${error.message})`);
  }
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ArrowRight');
  await page.keyboard.up('ShiftLeft');
  await page.waitForTimeout(160);
  const escaped = await read();
  assert.equal(escaped.crowd, 0, 'boost down the alley should shake off every chaser');
  assert.equal(escaped.state, 'playing');
  assert.equal(escaped.chaserLabelsVisible, 0, 'shaken chasers should hide their labels');
  await captureLive('desktop-escape.png');

  // Third capture: the final beatdown plays out before the run is settled.
  await page.evaluate(() => window.__dianji.engine.debugTriggerCollision('crowd'));
  try {
    await page.waitForFunction(() => {
      const snapshot = window.__dianji.engine.debugSnapshot();
      return snapshot.beatdown === true && snapshot.beatdownFinal === true && snapshot.crowdGrabbed >= 3;
    }, null, { timeout: 3000, polling: 60 });
  } catch (error) {
    throw new Error(`third grab should trigger the final beatdown: ${JSON.stringify(await read())} (${error.message})`);
  }
  await page.waitForTimeout(180);
  const finalBeatdown = await read();
  const finalBeatdownUi = await readBeatdownUi();
  assert.equal(finalBeatdown.state, 'playing', 'final beatdown should play out before the result screen');
  assert.ok(finalBeatdown.beatdownTimer > 0.8, `final beatdown timer should still be running, got ${finalBeatdown.beatdownTimer}`);
  assert.equal(finalBeatdownUi.body, true, 'body should flag the final beatdown');
  assert.equal(finalBeatdownUi.active, true, 'final beatdown overlay should be active');
  assert.equal(finalBeatdownUi.final, true, 'final beatdown overlay should use final styling');
  assert.equal(finalBeatdownUi.pips, 3, `third grab should light all three beatdown pips, got ${finalBeatdownUi.pips}`);
  assert.ok(finalBeatdownUi.title.includes('第三次'), `final beatdown banner should announce the third grab, got: ${finalBeatdownUi.title}`);
  await captureLive('desktop-beatdown-final.png');

  await page.waitForSelector('#result-headline', { timeout: 8000 });
  await page.waitForTimeout(350);
  const thirdGrab = await read();
  const resultUi = await readBeatdownUi();
  assert.ok(thirdGrab.crowdGrabbed >= 3, `third grab should end the run, crowdGrabbed=${thirdGrab.crowdGrabbed}`);
  assert.equal(thirdGrab.state, 'over', 'third grab should finish the run after the beatdown animation');
  assert.equal(thirdGrab.chaserLabelsVisible, 0, 'chasers should be cleared when the run ends');
  assert.equal(resultUi.body, false, 'body should clear the beatdown flag on the result screen');
  assert.equal(resultUi.active, false, 'beatdown overlay should hide on the result screen');
  const headline = await page.locator('#result-headline').innerText();
  assert.ok(headline.includes('三次') || headline.includes('教训'), `result should explain the crowd finish, got: ${headline}`);
  await page.screenshot({ path: path.join(shots, 'desktop-third-grab-result.png') });

  assert.deepEqual(errors, [], `mechanics page errors: ${errors.join('\n')}`);
  await context.close();
  return {
    pedestrians: initial.pedestrians,
    vendors: initial.vendors,
    junction: junction.junction,
    alleyX: alley.x,
    alleyCameraX: alley.cameraX,
    chaseCrowd: chase.crowd,
    chaseLabels: chase.chaserLabelsVisible,
    beatdownTimer: beatdown.beatdownTimer,
    beatdownLabels: beatdown.chaserLabelsVisible,
    afterBeatdownCrowd: afterBeatdown.crowd,
    escaped: escaped.crowd,
    escapedLabels: escaped.chaserLabelsVisible,
    finalBeatdownTimer: finalBeatdown.beatdownTimer,
    thirdGrab: thirdGrab.crowdGrabbed,
  };
}

async function main() {
  await mkdir(shots, { recursive: true });
  if (!process.env.E2E_URL) {
    const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
    server = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', port, '--bypass-lock'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    await waitForServer(baseUrl);
  }

  browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });

  const desktop = await runDesktopSuite();
  const mobile = await runMobileSuite();
  const mechanics = await runMechanicsSuite();
  console.log(JSON.stringify({
    ok: true,
    mechanics,
    desktop: {
      movingDistance: desktop.moving.distance,
      movingSpeed: desktop.moving.speedKmh,
      cameraFollowOffset: desktop.moving.cameraFollowOffset,
      hitLoss: desktop.afterHits.loss,
      hitCombo: desktop.afterHits.comboStreak,
      walletAfterRun: desktop.afterRun.wallet,
      reverseSpeed: desktop.reversing?.signedSpeedKmh,
      shareText: desktop.shareText,
      leaderboardRows: desktop.myRowTexts,
    },
    mobile: {
      movingSpeed: mobile.speedKmh,
      movingDistance: mobile.distance,
      cameraFollowOffset: mobile.cameraFollowOffset
    },
    screenshots: shots,
  }, null, 2));
}

try {
  await main();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.kill('SIGTERM');
}