// ==UserScript==
// @name         Gemini Auto-Switcher: 4 Neon & High Thinking
// @namespace    http://tampermonkey.net/
// @version      2.0
// @description  Automatically selects 4 Neon and High thinking level on new Gemini chats.
// @author       ekimtco2
// @match        https://gemini.google.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

 if (window.__maxiThinkInitialized) return;
 window.__maxiThinkInitialized = true;

 const CONFIG = {
 logPrefix: 'Gemini Auto-Switcher',
 targetModel: '4 Neon',
 activeModelKeyword: 'Neon',
 expectedPill: 'Neon High',
 thinkingMenuLabel: 'Thinking level',
 targetThinkingLevel: 'High',
 pillSelectors: [
 '.logo-pill-label-container',
 '[data-test-id="bard-mode-menu-button"]',
 'button[aria-haspopup="menu"][aria-label*="model" i]'
 ],
 overlaySelectors: [
 '.cdk-overlay-pane',
 '[role="menu"]'
 ],
 existingChatSelectors: [
 'user-query',
 'model-response',
 '[data-test-id="conversation-turn"]'
 ],
 timeouts: {
 pill: 10000,
 menuItem: 5000,
 submenuHover: 1200,
 verify: 3000
 },
 pollIntervalMs: 50,
 settleDelayMs: 120,
 routeDebounceMs: 200
 };

 let activeController = null;
 let routeTimer = null;
 let lastHandledHref = null;

 // Route & state helpers
 function isNewChatRoute(pathname = location.pathname) {
 return pathname === '/' || /^(?:\/u\/\d+)?\/app\/?$/.test(pathname);
 }

 function hasExistingMessages() {
 return CONFIG.existingChatSelectors.some(sel => Boolean(document.querySelector(sel)));
 }

 function isElementVisible(el) {
 if (!el || !el.isConnected) return false;
 const rect = el.getBoundingClientRect();
 if (rect.width <= 0 || rect.height <= 0) return false;
 const style = window.getComputedStyle(el);
 return style.display !== 'none'
 && style.visibility !== 'hidden'
 && style.pointerEvents !== 'none'
 && parseFloat(style.opacity) > 0;
 }

 function getModelPill() {
 for (const selector of CONFIG.pillSelectors) {
 const candidates = document.querySelectorAll(selector);
 for (const el of candidates) {
 if (isElementVisible(el)) return el;
 }
 }
 return null;
 }

 // Find a visible menu item by trimmed label, preferring <gem-menu-item> and scoping fallbacks to active overlays
 function getMenuItemByLabel(label) {
 const gemItems = document.querySelectorAll('gem-menu-item');
 for (const item of gemItems) {
 const labelEl = item.querySelector('.label');
 if (labelEl && labelEl.textContent.trim() === label && isElementVisible(item)) {
 return item;
 }
 }

 const overlays = document.querySelectorAll(CONFIG.overlaySelectors.join(', '));
 for (const overlay of overlays) {
 if (!isElementVisible(overlay)) continue;
 const candidates = overlay.querySelectorAll('[role="menuitem"], [role="menuitemradio"], button, .mdc-list-item, span');
 for (const el of candidates) {
 if (el.textContent.trim() === label && isElementVisible(el)) {
 return el.closest('gem-menu-item, [role="menuitem"], [role="menuitemradio"], button') || el;
 }
 }
 }
 return null;
 }

 // Async timing & visibility utilities
 function createAbortError(reason) {
 return new DOMException(reason || 'Aborted', 'AbortError');
 }

 function sleep(ms, signal) {
 if (signal?.aborted) return Promise.reject(createAbortError(signal.reason));
 return new Promise((resolve, reject) => {
 const onAbort = () => {
 clearTimeout(timer);
 reject(createAbortError(signal.reason));
 };
 const timer = setTimeout(() => {
 signal?.removeEventListener('abort', onAbort);
 resolve();
 }, ms);
 signal?.addEventListener('abort', onAbort, { once: true });
 });
 }

 function waitForVisibleTab(signal) {
 if (document.visibilityState === 'visible') return Promise.resolve();
 if (signal?.aborted) return Promise.reject(createAbortError(signal.reason));
 return new Promise((resolve, reject) => {
 const cleanup = () => {
 document.removeEventListener('visibilitychange', onVisibilityChange);
 signal?.removeEventListener('abort', onAbort);
 };
 const onVisibilityChange = () => {
 if (document.visibilityState === 'visible') {
 cleanup();
 resolve();
 }
 };
 const onAbort = () => {
 cleanup();
 reject(createAbortError(signal.reason));
 };
 document.addEventListener('visibilitychange', onVisibilityChange);
 signal?.addEventListener('abort', onAbort, { once: true });
 });
 }

 async function waitForCondition(checkFn, label, timeout, signal) {
 const start = Date.now();
 while (Date.now() - start < timeout) {
 if (signal?.aborted) throw createAbortError(signal.reason);
 const result = checkFn();
 if (result) return result;
 await sleep(CONFIG.pollIntervalMs, signal);
 }
 throw new Error(`Timed out waiting for ${label} after ${timeout}ms.`);
 }

 function waitForElement(finderFn, label, timeout = CONFIG.timeouts.menuItem, signal = null) {
 return waitForCondition(() => {
 const el = finderFn();
 return isElementVisible(el) ? el : null;
 }, label, timeout, signal);
 }

 // Spec-compliant pointer/mouse simulation
 function getInnerPoint(el) {
 const rect = el.getBoundingClientRect();
 return {
 x: rect.left + rect.width * (0.2 + Math.random() * 0.6),
 y: rect.top + rect.height * (0.2 + Math.random() * 0.6)
 };
 }

 function simulateClick(el) {
 const target = el.querySelector('button') || el;
 const { x, y } = getInnerPoint(target);

 const sequence = [
 { type: 'pointerover', Ctor: PointerEvent, buttons: 0 },
 { type: 'mouseover', Ctor: MouseEvent, buttons: 0 },
 { type: 'pointerdown', Ctor: PointerEvent, buttons: 1 },
 { type: 'mousedown', Ctor: MouseEvent, buttons: 1 },
 { type: 'pointerup', Ctor: PointerEvent, buttons: 0 },
 { type: 'mouseup', Ctor: MouseEvent, buttons: 0 },
 { type: 'click', Ctor: MouseEvent, buttons: 0 }
 ];

 for (const { type, Ctor, buttons } of sequence) {
 const init = {
 view: window,
 bubbles: true,
 cancelable: true,
 clientX: x,
 clientY: y,
 button: 0,
 buttons
 };
 if (Ctor === PointerEvent) {
 init.pointerId = 1;
 init.pointerType = 'mouse';
 init.isPrimary = true;
 }
 target.dispatchEvent(new Ctor(type, init));
 }
 }

 function simulateHover(el) {
 const target = el.querySelector('button') || el;
 const rect = target.getBoundingClientRect();
 const x = rect.left + rect.width / 2;
 const y = rect.top + rect.height / 2;

 ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove'].forEach(type => {
 const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
 const init = {
 view: window,
 bubbles: !type.endsWith('enter'),
 cancelable: true,
 clientX: x,
 clientY: y
 };
 if (Ctor === PointerEvent) {
 init.pointerId = 1;
 init.pointerType = 'mouse';
 init.isPrimary = true;
 }
 target.dispatchEvent(new Ctor(type, init));
 });
 }

 function dismissOpenMenus() {
 const hasOpenOverlay = CONFIG.overlaySelectors.some(sel =>
 Array.from(document.querySelectorAll(sel)).some(isElementVisible)
 );
 if (!hasOpenOverlay) return;
 document.dispatchEvent(new KeyboardEvent('keydown', {
 key: 'Escape',
 code: 'Escape',
 keyCode: 27,
 bubbles: true,
 cancelable: true
 }));
 }

 // Main execution sequence
 async function runSequence() {
 if (activeController) {
 activeController.abort('Superseded by new run');
 }

 const controller = new AbortController();
 const { signal } = controller;
 activeController = controller;

 const onUserInteraction = (event) => {
 if (event.isTrusted) {
 controller.abort('User interacted with page');
 }
 };
 document.addEventListener('pointerdown', onUserInteraction, true);
 document.addEventListener('keydown', onUserInteraction, true);

 let menuOpened = false;

 try {
 await waitForVisibleTab(signal);

 if (!isNewChatRoute() || hasExistingMessages()) return;

 // 1. Locate model switcher pill
 const pill = await waitForElement(
 getModelPill,
 'model switcher pill',
 CONFIG.timeouts.pill,
 signal
 );
 if (pill.textContent.includes(CONFIG.expectedPill)) {
 console.log(`${CONFIG.logPrefix}: Already set to ${CONFIG.expectedPill}.`);
 return;
 }

 const alreadyOnTargetModel = pill.textContent.includes(CONFIG.activeModelKeyword);
 simulateClick(pill);
 menuOpened = true;

 // 2. Select target model unless already active and Thinking level is visible
 let thinkItem = null;
 if (alreadyOnTargetModel) {
 const firstVisible = await waitForElement(
 () => getMenuItemByLabel(CONFIG.thinkingMenuLabel) || getMenuItemByLabel(CONFIG.targetModel),
 `menu item "${CONFIG.thinkingMenuLabel}" or "${CONFIG.targetModel}"`,
 CONFIG.timeouts.menuItem,
 signal
 );
 if (firstVisible === getMenuItemByLabel(CONFIG.thinkingMenuLabel)) {
 thinkItem = firstVisible;
 }
 }

 if (!thinkItem) {
 const modelItem = await waitForElement(
 () => getMenuItemByLabel(CONFIG.targetModel),
 `menu item "${CONFIG.targetModel}"`,
 CONFIG.timeouts.menuItem,
 signal
 );
 simulateClick(modelItem);
 await sleep(CONFIG.settleDelayMs, signal);

 // 3. Re-open menu only if it closed and pill isn't already at expected state
 thinkItem = getMenuItemByLabel(CONFIG.thinkingMenuLabel);
 if (!thinkItem) {
 const pillReopen = await waitForElement(
 getModelPill,
 'model switcher pill (reopen)',
 CONFIG.timeouts.menuItem,
 signal
 );
 if (pillReopen.textContent.includes(CONFIG.expectedPill)) {
 console.log(`${CONFIG.logPrefix}: Already set to ${CONFIG.expectedPill}.`);
 return;
 }
 simulateClick(pillReopen);
 menuOpened = true;
 thinkItem = await waitForElement(
 () => getMenuItemByLabel(CONFIG.thinkingMenuLabel),
 `menu item "${CONFIG.thinkingMenuLabel}"`,
 CONFIG.timeouts.menuItem,
 signal
 );
 }
 }

 // 4. Hover "Thinking level" to open its submenu
 simulateHover(thinkItem);

 // 5. Select target thinking level (fall back to click if hover didn't open submenu)
 let highItem;
 try {
 highItem = await waitForElement(
 () => getMenuItemByLabel(CONFIG.targetThinkingLevel),
 `submenu item "${CONFIG.targetThinkingLevel}" (hover)`,
 CONFIG.timeouts.submenuHover,
 signal
 );
 } catch (err) {
 if (err.name === 'AbortError') throw err;
 simulateClick(thinkItem);
 highItem = await waitForElement(
 () => getMenuItemByLabel(CONFIG.targetThinkingLevel),
 `submenu item "${CONFIG.targetThinkingLevel}" (click fallback)`,
 CONFIG.timeouts.menuItem,
 signal
 );
 }
 simulateClick(highItem);

 // 6. Verify pill reflects the expected final state
 await waitForCondition(
 () => {
 const updatedPill = getModelPill();
 return updatedPill && updatedPill.textContent.includes(CONFIG.expectedPill);
 },
 `pill confirmation "${CONFIG.expectedPill}"`,
 CONFIG.timeouts.verify,
 signal
 );

           console.log(`${CONFIG.logPrefix}: Verified ${CONFIG.expectedPill}.`);

       } catch (error) {
           if (error.name === 'AbortError') {
               console.log(`${CONFIG.logPrefix} cancelled: ${error.message}`);
           } else {
               if (menuOpened) dismissOpenMenus();
               console.warn(`${CONFIG.logPrefix} stopped: ${error.message}`);
           }
       } finally {
           document.removeEventListener('pointerdown', onUserInteraction, true);
           document.removeEventListener('keydown', onUserInteraction, true);
           if (activeController === controller) {
               activeController = null;
           }
       }
   }

   // SPA navigation handling
   function scheduleRun(force = false) {
       clearTimeout(routeTimer);

       if (!isNewChatRoute()) {
           if (activeController) {
               activeController.abort('Navigated away from new chat');
           }
           lastHandledHref = null;
           return;
       }

       if (!force && lastHandledHref === location.href) return;

       routeTimer = setTimeout(() => {
           if (!isNewChatRoute() || hasExistingMessages()) return;
           lastHandledHref = location.href;
           runSequence();
       }, CONFIG.routeDebounceMs);
   }

   function setupNavigationListener() {
       if (window.navigation && typeof window.navigation.addEventListener === 'function') {
           window.navigation.addEventListener('navigatesuccess', () => scheduleRun());
           return;
       }

       const wrapHistory = (method) => {
           const original = history[method];
           history[method] = function(...args) {
               const result = original.apply(this, args);
               scheduleRun();
               return result;
           };
       };
       wrapHistory('pushState');
       wrapHistory('replaceState');
       window.addEventListener('popstate', () => scheduleRun());
   }

   setupNavigationListener();
   scheduleRun(true);

