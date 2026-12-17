(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    const exports = factory();
    root.OverlayMovement = exports;
    root.SpriteStage = exports.SpriteStage;
    root.computeMovementStep = exports.computeMovementStep;
    root.computeSpawnPosition = exports.computeSpawnPosition;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DIRECTION_ANGLES = {
    'left-to-right': 0,
    'right-to-left': 180,
    'top-to-bottom': 90,
    'bottom-to-top': 270,
    'diagonal-tl-br': 45,
    'diagonal-tr-bl': 135,
    'diagonal-bl-tr': 315,
    'diagonal-br-tl': 225
  };

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function randRange(min, max) {
    return min + Math.random() * (max - min);
  }

  function getDirectionAngleDeg(dirConfig) {
    const dir = (dirConfig && dirConfig.direction) || 'left-to-right';
    if (dir === 'custom-angle') {
      return Number(dirConfig.angle) || 0;
    }
    return DIRECTION_ANGLES[dir] !== undefined ? DIRECTION_ANGLES[dir] : 0;
  }

  // Animated GIF / WebP independent timeline helpers:
  // Browsers (Chromium / OBS CEF) share a single decoded animation clock across all <img>
  // elements pointing to the exact same URL. Creating a distinct Blob Object URL (backed by
  // a single cached ArrayBuffer) or unique instance query URL per sprite layer gives every
  // mascot its own independent frame-0 start time without extra network requests.
  const animatedBinaryCache = new Map(); // canonicalSrc -> { buffer, mime }
  const animatedFetchInFlight = new Map(); // canonicalSrc -> Promise<{ buffer, mime }>
  const MAX_ANIMATED_CACHE_ENTRIES = 60;
  let animatedInstanceSeq = 1;

  function isAnimatedAssetUrl(src) {
    if (typeof src !== 'string' || !src) return false;
    const lower = src.trim().toLowerCase();
    if (lower.startsWith('data:image/gif') || lower.startsWith('data:image/webp')) return true;
    const cleanPath = lower.split(/[?#]/)[0];
    return cleanPath.endsWith('.gif') || cleanPath.endsWith('.webp');
  }

  function inferAnimatedMime(src, headerMime) {
    if (headerMime && headerMime.startsWith('image/')) {
      return headerMime.split(';')[0].trim();
    }
    const lower = String(src || '').toLowerCase();
    if (lower.startsWith('data:image/webp') || lower.split(/[?#]/)[0].endsWith('.webp')) {
      return 'image/webp';
    }
    return 'image/gif';
  }

  function makeUniqueQueryUrl(src, token) {
    if (typeof src !== 'string' || !src || src.startsWith('data:') || src.startsWith('blob:')) {
      return src;
    }
    const hashIdx = src.indexOf('#');
    const base = hashIdx >= 0 ? src.slice(0, hashIdx) : src;
    const hash = hashIdx >= 0 ? src.slice(hashIdx) : '';
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}gif_inst=${encodeURIComponent(token)}${hash}`;
  }

  function canUseBlobObjectUrls() {
    return (
      typeof fetch === 'function' &&
      typeof Blob === 'function' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function' &&
      typeof URL.revokeObjectURL === 'function'
    );
  }

  function loadAnimatedBinary(canonicalSrc) {
    if (animatedBinaryCache.has(canonicalSrc)) {
      return Promise.resolve(animatedBinaryCache.get(canonicalSrc));
    }
    if (animatedFetchInFlight.has(canonicalSrc)) {
      return animatedFetchInFlight.get(canonicalSrc);
    }
    const promise = fetch(canonicalSrc)
      .then(async (resp) => {
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const mime = inferAnimatedMime(canonicalSrc, resp.headers && resp.headers.get && resp.headers.get('content-type'));
        const buffer = await resp.arrayBuffer();
        const entry = { buffer, mime };
        if (animatedBinaryCache.size >= MAX_ANIMATED_CACHE_ENTRIES) {
          const oldestKey = animatedBinaryCache.keys().next().value;
          animatedBinaryCache.delete(oldestKey);
        }
        animatedBinaryCache.set(canonicalSrc, entry);
        return entry;
      })
      .finally(() => {
        animatedFetchInFlight.delete(canonicalSrc);
      });

    animatedFetchInFlight.set(canonicalSrc, promise);
    return promise;
  }

  function revokeMediaSlot(slot) {
    if (!slot) return;
    if (slot.timerId) {
      clearTimeout(slot.timerId);
      slot.timerId = null;
    }
    slot.disposed = true;
    if (slot.isBlob && slot.resolvedUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try { URL.revokeObjectURL(slot.resolvedUrl); } catch (_) {}
    }
    slot.resolvedUrl = '';
    slot.isBlob = false;
  }

  function computeSpawnPosition(movement, bounds, spriteSize, scaleFactor = 1) {
    const w = Math.max(100, bounds.width || 1920);
    const h = Math.max(100, bounds.height || 1080);
    const half = (spriteSize || 96) / 2;
    const padX = Math.min(half + 12 * scaleFactor, w * 0.25);
    const padY = Math.min(half + 12 * scaleFactor, h * 0.25);
    const offsetX = (Number(movement && movement.offsetX) || 0) * scaleFactor;
    const offsetY = (Number(movement && movement.offsetY) || 0) * scaleFactor;

    const anchor = (movement && movement.spawnAnchor) || 'bottom-random';
    const mode = (movement && movement.mode) || 'loop';

    // For directional despawn mode unless custom anchor is chosen, spawn off the entry edge
    if (mode === 'directional' && anchor !== 'custom') {
      const dir = movement.directional || {};
      const angleRad = (getDirectionAngleDeg(dir) * Math.PI) / 180;
      const ux = Math.cos(angleRad);
      const uy = Math.sin(angleRad);
      const speed = Math.max(10, Number(dir.speed) || 180);

      if (dir.edgeBehavior === 'despawn') {
        let sx = w / 2;
        let sy = h / 2;
        if (Math.abs(ux) >= Math.abs(uy)) {
          sx = (ux >= 0 ? -half - 20 * scaleFactor : w + half + 20 * scaleFactor) + offsetX;
          sy = randRange(padY, Math.max(padY, h - padY)) + offsetY;
        } else {
          sx = randRange(padX, Math.max(padX, w - padX)) + offsetX;
          sy = (uy >= 0 ? -half - 20 * scaleFactor : h + half + 20 * scaleFactor) + offsetY;
        }
        return {
          x: sx,
          y: sy,
          anchorX: sx,
          anchorY: sy,
          vx: ux * speed,
          vy: uy * speed
        };
      }
    }

    let x = w / 2;
    let y = h / 2;

    const loopCfg = (movement && movement.loop) || {};
    const loopPattern = loopCfg.pattern || 'horizontal';
    const isEpicenterPattern = mode === 'loop' && (
      loopPattern === 'circle-cw' ||
      loopPattern === 'circle-ccw' ||
      loopPattern === 'figure-eight'
    );

    if (isEpicenterPattern) {
      const ex = clamp(Number(loopCfg.epicenterX ?? 50), 0, 100);
      const ey = clamp(Number(loopCfg.epicenterY ?? 50), 0, 100);
      x = (ex / 100) * w;
      y = (ey / 100) * h;
    } else {
      switch (anchor) {
        case 'center':
          x = w / 2;
          y = h / 2;
          break;
        case 'top':
          x = w / 2;
          y = padY + 20 * scaleFactor;
          break;
        case 'bottom':
          x = w / 2;
          y = h - padY - 20 * scaleFactor;
          break;
        case 'left':
          x = padX + 20 * scaleFactor;
          y = h / 2;
          break;
        case 'right':
          x = w - padX - 20 * scaleFactor;
          y = h / 2;
          break;
        case 'bottom-random':
          x = randRange(padX, Math.max(padX, w - padX));
          y = h - padY - randRange(10 * scaleFactor, Math.min(60 * scaleFactor, h * 0.12));
          break;
        case 'random':
          x = randRange(padX, Math.max(padX, w - padX));
          y = randRange(padY, Math.max(padY, h - padY));
          break;
        case 'custom': {
          const px = clamp(Number(movement.spawnX ?? 50), 0, 100);
          const py = clamp(Number(movement.spawnY ?? 88), 0, 100);
          x = (px / 100) * w;
          y = (py / 100) * h;
          break;
        }
        default:
          x = w / 2;
          y = h / 2;
      }
    }

    x += offsetX;
    y += offsetY;

    const dir = (movement && movement.directional) || {};
    const angleRad = (getDirectionAngleDeg(dir) * Math.PI) / 180;
    const speed = Math.max(10, Number(dir.speed) || 180);

    return {
      x,
      y,
      anchorX: x,
      anchorY: y,
      vx: Math.cos(angleRad) * speed,
      vy: Math.sin(angleRad) * speed
    };
  }

  function computeRotation(rotationCfg, state, instVx, instVy, dt) {
    const rot = rotationCfg || { mode: 'none', speed: 60, rockAngle: 15 };
    const mode = rot.mode || 'none';
    const speed = Number(rot.speed) || 60;
    const rockAngle = Number(rot.rockAngle) || 15;

    if (mode === 'spin-cw') {
      return ((state.rotationDeg || 0) + speed * dt) % 360;
    }
    if (mode === 'spin-ccw') {
      return ((state.rotationDeg || 0) - speed * dt) % 360;
    }
    if (mode === 'rock') {
      const freq = Math.max(0.2, speed / 30);
      return Math.sin((state.elapsed || 0) * freq * Math.PI) * rockAngle;
    }
    if (mode === 'face-direction') {
      if (Math.hypot(instVx, instVy) > 1) {
        return (Math.atan2(instVy, instVx) * 180) / Math.PI;
      }
      return state.rotationDeg || 0;
    }
    return 0;
  }

  function computeMovementStep(state, movement, bounds, dt, scaleFactor = 1) {
    const w = Math.max(50, bounds.width || 1920);
    const h = Math.max(50, bounds.height || 1080);
    const size = (state.size || 96) * scaleFactor;
    const half = size / 2;
    const elapsed = (state.elapsed || 0) + dt;
    const mov = movement || {};
    const mode = mov.mode || 'loop';

    let x = state.x;
    let y = state.y;
    let vx = state.vx || 0;
    let vy = state.vy || 0;
    let phase = state.phase || 0;
    let entered = Boolean(state.entered);
    let shouldDespawn = false;
    let facingX = state.facingX || 1;
    let wanderTargetX = state.wanderTargetX;
    let wanderTargetY = state.wanderTargetY;
    let instVx = 0;
    let instVy = 0;

    if (mode === 'static') {
      x = state.anchorX;
      y = state.anchorY;
    } else if (mode === 'directional') {
      const dir = mov.directional || {};
      const speedPx = Math.max(5, Number(dir.speed) || 180) * scaleFactor;
      const angleRad = (getDirectionAngleDeg(dir) * Math.PI) / 180;

      // Ensure velocity magnitude matches current config speed while preserving bounce signs
      if (Math.hypot(vx, vy) < 0.01) {
        vx = Math.cos(angleRad) * speedPx;
        vy = Math.sin(angleRad) * speedPx;
      } else if (dir.edgeBehavior !== 'bounce') {
        vx = Math.cos(angleRad) * speedPx;
        vy = Math.sin(angleRad) * speedPx;
      } else {
        const currentMag = Math.hypot(vx, vy);
        vx = (vx / currentMag) * speedPx;
        vy = (vy / currentMag) * speedPx;
      }

      const baseX = (state.baseX !== undefined ? state.baseX : x) + vx * dt;
      const baseY = (state.baseY !== undefined ? state.baseY : y) + vy * dt;

      // Perpendicular bobbing
      const bobAmp = (Number(dir.bobAmplitude) || 0) * scaleFactor;
      const bobFreq = Number(dir.bobFrequency) || 0;
      const mag = Math.max(1, Math.hypot(vx, vy));
      const perpX = -vy / mag;
      const perpY = vx / mag;
      const bobOffset = bobAmp * Math.sin(elapsed * bobFreq * Math.PI * 2);

      let nextBaseX = baseX;
      let nextBaseY = baseY;

      const minX = half;
      const maxX = Math.max(half, w - half);
      const minY = half;
      const maxY = Math.max(half, h - half);

      const rawEdge = dir.edgeBehavior || 'despawn';
      const isPersistent = Boolean(state.persistentForStream || state.alwaysVisible || state.permanent);
      const edgeBehavior = (rawEdge === 'despawn' && isPersistent) ? 'wrap' : rawEdge;
      if (edgeBehavior === 'bounce') {
        if (nextBaseX <= minX) {
          nextBaseX = minX;
          vx = Math.abs(vx);
        } else if (nextBaseX >= maxX) {
          nextBaseX = maxX;
          vx = -Math.abs(vx);
        }
        if (nextBaseY <= minY) {
          nextBaseY = minY;
          vy = Math.abs(vy);
        } else if (nextBaseY >= maxY) {
          nextBaseY = maxY;
          vy = -Math.abs(vy);
        }
      } else if (edgeBehavior === 'wrap') {
        if (nextBaseX > w + half + 10) nextBaseX = -half - 10;
        if (nextBaseX < -half - 10) nextBaseX = w + half + 10;
        if (nextBaseY > h + half + 10) nextBaseY = -half - 10;
        if (nextBaseY < -half - 10) nextBaseY = h + half + 10;
      } else {
        // despawn
        const inside =
          nextBaseX >= -half &&
          nextBaseX <= w + half &&
          nextBaseY >= -half &&
          nextBaseY <= h + half;
        if (inside) entered = true;
        if (entered && !inside) {
          shouldDespawn = true;
        }
        // Failsafe if spawned far outside and moving away
        if (!entered && elapsed > 3 && (
          (nextBaseX < -half - 40 && vx <= 0) ||
          (nextBaseX > w + half + 40 && vx >= 0) ||
          (nextBaseY < -half - 40 && vy <= 0) ||
          (nextBaseY > h + half + 40 && vy >= 0)
        )) {
          shouldDespawn = true;
        }
      }

      x = nextBaseX + perpX * bobOffset;
      y = nextBaseY + perpY * bobOffset;
      instVx = vx;
      instVy = vy;

      if (dir.autoFlip !== false && Math.abs(vx) > 2) {
        facingX = vx >= 0 ? 1 : -1;
      }

      const rotationDeg = computeRotation(mov.rotation, { ...state, elapsed }, instVx, instVy, dt);
      return {
        x,
        y,
        baseX: nextBaseX,
        baseY: nextBaseY,
        vx,
        vy,
        phase,
        elapsed,
        entered,
        shouldDespawn,
        facingX,
        rotationDeg,
        wanderTargetX,
        wanderTargetY
      };
    } else if (mode === 'loop') {
      const loopCfg = mov.loop || {};
      const pattern = loopCfg.pattern || 'horizontal';
      const speedCps = Math.max(0.05, Number(loopCfg.speed) || 0.4); // cycles per second
      const ampX = Math.max(0, Number(loopCfg.amplitudeX) || 180) * scaleFactor;
      const ampY = Math.max(0, Number(loopCfg.amplitudeY) || 80) * scaleFactor;
      const omega = speedCps * Math.PI * 2;
      phase = phase + omega * dt;

      const ax = state.anchorX;
      const ay = state.anchorY;
      const prevX = x;
      const prevY = y;

      switch (pattern) {
        case 'horizontal':
          x = ax + Math.sin(phase) * ampX;
          y = ay;
          instVx = Math.cos(phase) * ampX * omega;
          break;
        case 'vertical':
          x = ax;
          y = ay + Math.sin(phase) * ampY;
          instVy = Math.cos(phase) * ampY * omega;
          break;
        case 'circle-cw':
          x = ax + Math.cos(phase) * ampX;
          y = ay + Math.sin(phase) * ampY;
          instVx = -Math.sin(phase) * ampX * omega;
          instVy = Math.cos(phase) * ampY * omega;
          break;
        case 'circle-ccw':
          x = ax + Math.cos(-phase) * ampX;
          y = ay + Math.sin(-phase) * ampY;
          instVx = Math.sin(-phase) * ampX * omega;
          instVy = -Math.cos(-phase) * ampY * omega;
          break;
        case 'figure-eight':
          x = ax + Math.sin(phase) * ampX;
          y = ay + (Math.sin(phase * 2) * ampY) * 0.5;
          instVx = Math.cos(phase) * ampX * omega;
          instVy = Math.cos(phase * 2) * ampY * omega;
          break;
        case 'bounce':
          x = ax + Math.sin(phase * 0.5) * ampX;
          y = ay - Math.abs(Math.sin(phase)) * ampY;
          instVx = Math.cos(phase * 0.5) * ampX * omega * 0.5;
          instVy = (y - prevY) / Math.max(0.001, dt);
          break;
        case 'patrol-box': {
          // 4 segments around rectangle centered at (ax, ay)
          const t = ((phase / (Math.PI * 2)) % 1 + 1) % 1;
          const s = t * 4;
          const idx = Math.floor(s);
          const f = s - idx;
          if (idx === 0) {
            x = ax - ampX + f * (2 * ampX);
            y = ay - ampY;
            instVx = 1;
          } else if (idx === 1) {
            x = ax + ampX;
            y = ay - ampY + f * (2 * ampY);
            instVy = 1;
          } else if (idx === 2) {
            x = ax + ampX - f * (2 * ampX);
            y = ay + ampY;
            instVx = -1;
          } else {
            x = ax - ampX;
            y = ay + ampY - f * (2 * ampY);
            instVy = -1;
          }
          break;
        }
        case 'wander': {
          const padX = half + 16;
          const padY = half + 16;
          if (wanderTargetX === undefined || wanderTargetY === undefined) {
            wanderTargetX = randRange(padX, Math.max(padX, w - padX));
            wanderTargetY = randRange(padY, Math.max(padY, h - padY));
          }
          const dx = wanderTargetX - x;
          const dy = wanderTargetY - y;
          const dist = Math.hypot(dx, dy);
          const roamSpeed = Math.max(40, (ampX + ampY) * speedCps * 0.8);
          if (dist < 24 * scaleFactor) {
            wanderTargetX = randRange(padX, Math.max(padX, w - padX));
            wanderTargetY = randRange(padY, Math.max(padY, h - padY));
          } else {
            const desiredVx = (dx / dist) * roamSpeed;
            const desiredVy = (dy / dist) * roamSpeed;
            const steer = Math.min(1, dt * 3.5);
            vx = vx + (desiredVx - vx) * steer;
            vy = vy + (desiredVy - vy) * steer;
            x += vx * dt;
            y += vy * dt;
          }
          instVx = vx;
          instVy = vy;
          break;
        }
        default:
          x = ax + Math.sin(phase) * ampX;
          y = ay;
      }

      if (pattern !== 'wander') {
        x = clamp(x, half * 0.5, Math.max(half * 0.5, w - half * 0.5));
        y = clamp(y, half * 0.5, Math.max(half * 0.5, h - half * 0.5));
      }

      if (loopCfg.autoFlip !== false && Math.abs(instVx) > 0.5) {
        facingX = instVx >= 0 ? 1 : -1;
      }
    }

    const rotationDeg = computeRotation(mov.rotation, { ...state, elapsed }, instVx, instVy, dt);

    return {
      x,
      y,
      baseX: x,
      baseY: y,
      vx,
      vy,
      phase,
      elapsed,
      entered,
      shouldDespawn,
      facingX,
      rotationDeg,
      wanderTargetX,
      wanderTargetY
    };
  }

  class SpriteStage {
    constructor(options = {}) {
      this.container = options.container;
      this.previewMode = Boolean(options.previewMode);
      this.referenceWidth = options.referenceWidth || 1920;
      this.onSpriteCountChange = options.onSpriteCountChange || null;
      this.sprites = new Map();
      this.byUsername = new Map();
      this.lastAnimatedStartBySrc = new Map();
      this.queue = [];
      this.paused = false;
      this.visible = true;
      this.rafId = null;
      this.lastTime = null;
      this.nextId = 1;
      this.overlaySettings = options.overlaySettings || {};
      this.previewZoom = 1;
      this.previewPanX = 0;
      this.previewPanY = 0;
    }

    updateOverlaySettings(overlaySettings) {
      this.overlaySettings = overlaySettings || {};
    }

    setPreviewTransform(zoom = 1, panX = 0, panY = 0) {
      this.previewZoom = clamp(Number(zoom) || 1, 0.25, 12);
      this.previewPanX = Number(panX) || 0;
      this.previewPanY = Number(panY) || 0;
    }

    getBounds() {
      if (!this.container) return { width: 1920, height: 1080 };
      const cw = this.container.clientWidth;
      const ch = this.container.clientHeight;
      if (cw > 0 && ch > 0) {
        return { width: cw, height: ch };
      }
      const rect = this.container.getBoundingClientRect();
      return {
        width: rect.width || 1920,
        height: rect.height || 1080
      };
    }

    getScaleFactor(bounds) {
      if (!this.previewMode) return 1;
      const baseScale = clamp((bounds.width || 640) / this.referenceWidth, 0.15, 1);
      return baseScale * (this.previewZoom || 1);
    }

    setPaused(paused) {
      this.paused = Boolean(paused);
    }

    setVisible(visible) {
      this.visible = Boolean(visible);
      if (this.container) {
        this.container.style.opacity = this.visible ? '1' : '0';
      }
    }

    spawn(profile) {
      if (!this.container || !profile) return null;

      const settings = this.overlaySettings || {};
      const concurrencyMode = settings.concurrencyMode || 'per-user';
      const maxSprites = Math.min(500, Math.max(1, Number(settings.maxSprites) || 50));
      const overflowPolicy = settings.overflowPolicy || 'replace-oldest';
      const usernameKey = (profile.username || '').toLowerCase();

      // Handle per-user mode refresh/update
      if (concurrencyMode === 'per-user' && usernameKey && !profile.forceMulti) {
        const existing = this._findByUsername(usernameKey);
        if (existing) {
          this._updateExistingSprite(existing, profile);
          return existing.id;
        }
      }

      // Handle queue mode when at capacity
      if (concurrencyMode === 'queue' && this.sprites.size >= 1 && !profile.bypassQueue) {
        this.queue.push(profile);
        return null;
      }

      // Enforce maxSprites for multi / per-user
      if (this.sprites.size >= maxSprites) {
        if (overflowPolicy === 'ignore') {
          return null;
        }
        // Replace oldest non-permanent sprite (or oldest overall)
        const oldest = this._findOldestRemovable();
        if (oldest) {
          this.removeById(oldest.id, true);
        }
      }

      const bounds = this.getBounds();
      const scaleFactor = this.getScaleFactor(bounds);
      const baseSize = Number(profile.size) || 96;
      const renderedSize = Math.max(this.previewMode ? 8 : 24, baseSize * scaleFactor);
      const spawnPos = computeSpawnPosition(profile.movement, bounds, renderedSize, scaleFactor);

      const id = profile.fixedId || `sprite_${this.nextId++}`;
      const el = document.createElement('div');
      el.className = 'sprite-entity';
      el.dataset.spriteId = id;

      const entrance = profile.entranceAnimation || settings.entranceAnimation || 'pop';
      if (entrance && entrance !== 'none') {
        el.classList.add(`anim-in-${entrance}`);
      }

      // Chat bubble
      const bubbleEl = document.createElement('div');
      bubbleEl.className = 'sprite-bubble';
      bubbleEl.style.display = 'none';
      el.appendChild(bubbleEl);

      // Visual container (rotates and flips)
      const visualEl = document.createElement('div');
      visualEl.className = 'sprite-visual';
      visualEl.style.width = `${renderedSize}px`;
      visualEl.style.height = `${renderedSize}px`;
      visualEl.style.opacity = String(profile.opacity ?? 1);
      el.appendChild(visualEl);

      // Nametag (kept outside visualEl so text stays upright; attached only when enabled)
      const nametagEl = document.createElement('div');
      nametagEl.className = 'sprite-nametag';

      const movCfg = profile.movement || {};
      const initialPhase = (!this.previewMode && movCfg.independentPhase !== false)
        ? Math.random() * Math.PI * 2
        : 0;
      const variance = (!this.previewMode && Number(movCfg.speedVariance) > 0)
        ? Number(movCfg.speedVariance)
        : 0;
      const speedMultiplier = variance > 0
        ? clamp(1 + (Math.random() * 2 - 1) * (variance / 100), 0.3, 2.0)
        : 1;

      const sprite = {
        id,
        username: usernameKey,
        displayName: profile.displayName || profile.username || '',
        profile: null,
        el,
        visualEl,
        bubbleEl,
        nametagEl,
        size: baseSize,
        x: spawnPos.x,
        y: spawnPos.y,
        baseX: spawnPos.x,
        baseY: spawnPos.y,
        anchorX: spawnPos.anchorX,
        anchorY: spawnPos.anchorY,
        vx: spawnPos.vx,
        vy: spawnPos.vy,
        phase: initialPhase,
        speedMultiplier,
        elapsed: 0,
        entered: false,
        facingX: 1,
        rotationDeg: 0,
        createdAt: Date.now(),
        expiresAt: null,
        bubbleExpiresAt: null,
        removing: false,
        mediaSlots: new Map(),
        alwaysVisible: Boolean(profile.alwaysVisible),
        persistentForStream: Boolean(profile.persistentForStream || profile.alwaysVisible || Number(profile.durationMs) === 0),
        permanent: Boolean(profile.alwaysVisible || profile.persistentForStream || Number(profile.durationMs) === 0)
      };

      this._applyProfileToElements(sprite, profile, renderedSize);
      this._renderTransform(sprite, renderedSize);

      this.container.appendChild(el);
      this.sprites.set(id, sprite);
      if (usernameKey) {
        this.byUsername.set(usernameKey, sprite);
      }
      this._resetExpiry(sprite, profile);
      this._ensureLoop();
      this._notifyCount();

      return id;
    }

    _applyProfileToElements(sprite, profile, renderedSize) {
      const prevMov = sprite.profile && sprite.profile.movement ? sprite.profile.movement : null;
      const nextMov = profile.movement || {};

      // Re-anchor live sprite if movement mode, spawn anchor, direction, or position offset changed
      if (prevMov) {
        const bounds = this.getBounds();
        const scaleFactor = this.getScaleFactor(bounds);
        const prevDir = (prevMov.directional && prevMov.directional.direction) || '';
        const nextDir = (nextMov.directional && nextMov.directional.direction) || '';
        const prevLoop = prevMov.loop || {};
        const nextLoop = nextMov.loop || {};
        const anchorChanged =
          prevMov.mode !== nextMov.mode ||
          prevMov.spawnAnchor !== nextMov.spawnAnchor ||
          (nextMov.spawnAnchor === 'custom' && (prevMov.spawnX !== nextMov.spawnX || prevMov.spawnY !== nextMov.spawnY)) ||
          (nextMov.mode === 'directional' && prevDir !== nextDir) ||
          (nextMov.mode === 'loop' && (
            prevLoop.pattern !== nextLoop.pattern ||
            prevLoop.epicenterX !== nextLoop.epicenterX ||
            prevLoop.epicenterY !== nextLoop.epicenterY
          ));

        if (anchorChanged) {
          const newPos = computeSpawnPosition(nextMov, bounds, renderedSize, scaleFactor);
          sprite.anchorX = newPos.anchorX;
          sprite.anchorY = newPos.anchorY;
          sprite.vx = newPos.vx;
          sprite.vy = newPos.vy;
          if (nextMov.mode === 'static' || nextMov.spawnAnchor === 'custom' || prevMov.mode !== nextMov.mode) {
            sprite.x = newPos.x;
            sprite.y = newPos.y;
            sprite.baseX = newPos.x;
            sprite.baseY = newPos.y;
          }
        } else {
          const dx = ((Number(nextMov.offsetX) || 0) - (Number(prevMov.offsetX) || 0)) * scaleFactor;
          const dy = ((Number(nextMov.offsetY) || 0) - (Number(prevMov.offsetY) || 0)) * scaleFactor;
          if (dx !== 0 || dy !== 0) {
            sprite.anchorX += dx;
            sprite.anchorY += dy;
            sprite.x += dx;
            sprite.y += dy;
            sprite.baseX += dx;
            sprite.baseY += dy;
          }
        }
      }

      sprite.profile = profile;
      sprite.displayName = profile.displayName || profile.username || '';
      sprite.size = Number(profile.size) || 96;
      sprite.alwaysVisible = Boolean(profile.alwaysVisible);
      sprite.persistentForStream = Boolean(profile.persistentForStream || profile.alwaysVisible || Number(profile.durationMs) === 0);
      sprite.permanent = sprite.alwaysVisible || sprite.persistentForStream;

      const variance = (!this.previewMode && Number(nextMov.speedVariance) > 0)
        ? Number(nextMov.speedVariance)
        : 0;
      if (variance === 0) {
        sprite.speedMultiplier = 1;
      }

      sprite.el.style.width = `${renderedSize}px`;
      sprite.el.style.height = `${renderedSize}px`;
      sprite.visualEl.style.width = `${renderedSize}px`;
      sprite.visualEl.style.height = `${renderedSize}px`;
      sprite.visualEl.style.opacity = String(profile.opacity ?? 1);

      if (!sprite.mediaSlots) {
        sprite.mediaSlots = new Map();
      }
      const prevSlots = sprite.mediaSlots;
      const nextSlots = new Map();
      const desiredImgOrder = [];

      // Base image (preserves existing GIF instance if canonical src is unchanged)
      const baseSrc = profile.baseImage || '/assets/bases/base.svg';
      const baseSlot = this._acquireMediaSlot(sprite, prevSlots, 'base', baseSrc, 'sprite-base');
      nextSlots.set('base', baseSlot);
      desiredImgOrder.push(baseSlot.imgEl);

      // Accessories sorted by zIndex
      const accessories = Array.isArray(profile.accessories) ? [...profile.accessories] : [];
      accessories.sort((a, b) => (Number(a.zIndex) || 0) - (Number(b.zIndex) || 0));

      accessories.forEach((acc, idx) => {
        if (!acc || !acc.src) return;
        let slotKey = `acc:${acc.id || idx}:${acc.src}`;
        if (nextSlots.has(slotKey)) {
          slotKey = `${slotKey}#${idx}`;
        }
        const accSlot = this._acquireMediaSlot(sprite, prevSlots, slotKey, acc.src, 'sprite-accessory');
        const accImg = accSlot.imgEl;
        const ox = Number(acc.offsetX) || 0;
        const oy = Number(acc.offsetY) || 0;
        const sc = (Number(acc.scale) || 100) / 100;
        const rot = Number(acc.rotation) || 0;
        accImg.style.opacity = String(acc.opacity ?? 1);
        accImg.style.zIndex = String(Number(acc.zIndex) || 1);
        accImg.style.transform = `translate(${ox}%, ${oy}%) scale(${sc}) rotate(${rot}deg)`;
        nextSlots.set(slotKey, accSlot);
        desiredImgOrder.push(accImg);
      });

      // Revoke and detach any removed or replaced media slots
      for (const [oldKey, oldSlot] of prevSlots.entries()) {
        if (nextSlots.get(oldKey) !== oldSlot) {
          if (oldSlot.imgEl && oldSlot.imgEl.parentNode === sprite.visualEl) {
            sprite.visualEl.removeChild(oldSlot.imgEl);
          }
          revokeMediaSlot(oldSlot);
        }
      }
      sprite.mediaSlots = nextSlots;

      // Remove any stray DOM nodes in visualEl not belonging to desiredImgOrder
      const desiredSet = new Set(desiredImgOrder);
      for (const child of Array.from(sprite.visualEl.children || sprite.visualEl.childNodes || [])) {
        if (!desiredSet.has(child) && child.parentNode === sprite.visualEl) {
          sprite.visualEl.removeChild(child);
        }
      }

      // Attach any newly created <img> nodes without re-parenting active GIFs
      for (let i = 0; i < desiredImgOrder.length; i++) {
        const imgNode = desiredImgOrder[i];
        if (imgNode.parentNode !== sprite.visualEl) {
          if (i === 0 && sprite.visualEl.firstChild && typeof sprite.visualEl.insertBefore === 'function') {
            sprite.visualEl.insertBefore(imgNode, sprite.visualEl.firstChild);
          } else {
            sprite.visualEl.appendChild(imgNode);
          }
        }
      }

      // Nametag (remove from DOM when disabled)
      const settings = this.overlaySettings || {};
      const showTag = profile.showNametag !== undefined ? Boolean(profile.showNametag) : settings.showNametag !== false;
      const tagPos = profile.nametagPosition || settings.nametagPosition || 'top';
      const tagOx = profile.nametagOffsetX !== undefined ? Number(profile.nametagOffsetX) : Number(settings.nametagOffsetX || 0);
      const tagOy = profile.nametagOffsetY !== undefined ? Number(profile.nametagOffsetY) : Number(settings.nametagOffsetY || 0);
      const tagFontSize = profile.nametagFontSize !== undefined ? Number(profile.nametagFontSize) : Number(settings.nametagFontSize || 13);
      const tagStyle = profile.nametagStyle || settings.nametagStyle || 'plain';
      const scaleFactor = this.getScaleFactor(this.getBounds());

      const validPositions = ['bottom', 'top', 'left', 'right', 'center', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];
      const safePos = validPositions.includes(tagPos) ? tagPos : 'top';

      for (const p of validPositions) {
        sprite.nametagEl.classList.remove(`tag-pos-${p}`);
      }
      sprite.el.classList.remove('has-top-tag');

      if (showTag && sprite.displayName) {
        if (!sprite.nametagEl.parentNode) {
          sprite.el.appendChild(sprite.nametagEl);
        }
        sprite.nametagEl.textContent = sprite.displayName;
        sprite.nametagEl.classList.add(`tag-pos-${safePos}`);
        sprite.nametagEl.classList.toggle('nametag-plain', tagStyle === 'plain');
        sprite.nametagEl.style.borderColor = profile.color || '#9146ff';
        sprite.nametagEl.style.boxShadow = tagStyle === 'plain' ? 'none' : `0 2px 10px ${profile.color || '#9146ff'}55`;
        sprite.nametagEl.style.setProperty('--nt-x', `${(tagOx * scaleFactor).toFixed(1)}px`);
        sprite.nametagEl.style.setProperty('--nt-y', `${(tagOy * scaleFactor).toFixed(1)}px`);
        sprite.nametagEl.style.setProperty('--nt-gap-v', `${(6 * scaleFactor).toFixed(1)}px`);
        sprite.nametagEl.style.setProperty('--nt-gap-h', `${(8 * scaleFactor).toFixed(1)}px`);
        sprite.nametagEl.style.fontSize = `${Math.max(this.previewMode ? 3 : 8, tagFontSize * scaleFactor).toFixed(1)}px`;
        if (this.previewMode) {
          sprite.nametagEl.style.padding = tagStyle === 'plain'
            ? `0 ${(4 * scaleFactor).toFixed(1)}px`
            : `${(3 * scaleFactor).toFixed(1)}px ${(10 * scaleFactor).toFixed(1)}px`;
          sprite.nametagEl.style.borderWidth = tagStyle === 'plain'
            ? '0px'
            : `${Math.max(1, 2 * scaleFactor).toFixed(1)}px`;
        }
        if (safePos === 'top' || safePos === 'top-left' || safePos === 'top-right') {
          sprite.el.classList.add('has-top-tag');
        }
      } else {
        sprite.nametagEl.textContent = '';
        if (sprite.nametagEl.parentNode) {
          sprite.nametagEl.parentNode.removeChild(sprite.nametagEl);
        }
      }

      // Chat bubble
      const showBubble = profile.showChatBubble !== undefined
        ? profile.showChatBubble
        : Boolean(settings.showChatBubble);
      if (showBubble && profile.message) {
        sprite.bubbleEl.textContent = profile.message;
        sprite.bubbleEl.style.display = 'block';
        if (this.previewMode) {
          const topGap = sprite.el.classList.contains('has-top-tag') ? 38 : 12;
          sprite.bubbleEl.style.fontSize = `${Math.max(4, 12 * scaleFactor).toFixed(1)}px`;
          sprite.bubbleEl.style.padding = `${(6 * scaleFactor).toFixed(1)}px ${(11 * scaleFactor).toFixed(1)}px`;
          sprite.bubbleEl.style.maxWidth = `${Math.max(60, Math.round(240 * scaleFactor))}px`;
          sprite.bubbleEl.style.borderRadius = `${(12 * scaleFactor).toFixed(1)}px`;
          sprite.bubbleEl.style.bottom = `calc(100% + ${(topGap * scaleFactor).toFixed(1)}px)`;
        }
        const bubbleDur = Number(settings.chatBubbleDurationMs) || 5000;
        sprite.bubbleExpiresAt = Date.now() + bubbleDur;
      } else {
        sprite.bubbleEl.style.display = 'none';
        sprite.bubbleExpiresAt = null;
      }
    }

    _updateExistingSprite(sprite, profile) {
      if (sprite.removing) return;
      const bounds = this.getBounds();
      const scaleFactor = this.getScaleFactor(bounds);
      const renderedSize = Math.max(this.previewMode ? 8 : 24, (Number(profile.size) || 96) * scaleFactor);
      this._applyProfileToElements(sprite, profile, renderedSize);

      const settings = this.overlaySettings || {};
      if (settings.refreshOnRepeat !== false || (profile && profile.durationMode === 'inactivity')) {
        this._resetExpiry(sprite, profile);
      }
    }

    touchUserActivity(username) {
      const key = String(username || '').trim().toLowerCase();
      if (!key) return false;
      let touched = false;
      for (const sprite of this.sprites.values()) {
        if (sprite.username === key && !sprite.removing && sprite.profile && sprite.profile.durationMode === 'inactivity') {
          this._resetExpiry(sprite, sprite.profile);
          touched = true;
        }
      }
      return touched;
    }

    _resetExpiry(sprite, profile) {
      const settings = this.overlaySettings || {};
      const dur = profile.durationMs !== undefined && profile.durationMs !== null
        ? Number(profile.durationMs)
        : Number(settings.displayDurationMs ?? 300000);
      if (profile.alwaysVisible || profile.persistentForStream || dur <= 0) {
        sprite.expiresAt = null;
      } else {
        sprite.expiresAt = Date.now() + dur;
      }
    }

    _findByUsername(usernameKey) {
      const cached = this.byUsername.get(usernameKey);
      if (cached && !cached.removing && this.sprites.has(cached.id)) {
        return cached;
      }
      for (const sprite of this.sprites.values()) {
        if (sprite.username === usernameKey && !sprite.removing) {
          this.byUsername.set(usernameKey, sprite);
          return sprite;
        }
      }
      return null;
    }

    _findOldestRemovable() {
      let oldest = null;
      const tier = (s) => (s.alwaysVisible ? 2 : (s.permanent ? 1 : 0));
      for (const sprite of this.sprites.values()) {
        if (sprite.removing) continue;
        if (!oldest) {
          oldest = sprite;
        } else if (tier(sprite) < tier(oldest)) {
          oldest = sprite;
        } else if (tier(sprite) === tier(oldest) && sprite.createdAt < oldest.createdAt) {
          oldest = sprite;
        }
      }
      return oldest;
    }

    removeById(id, immediate = false) {
      const sprite = this.sprites.get(id);
      if (!sprite || sprite.removing) return;
      sprite.removing = true;

      const exitAnim = (this.overlaySettings && this.overlaySettings.exitAnimation) || 'fade';
      if (immediate || exitAnim === 'none') {
        this._finalizeRemove(id);
        return;
      }

      sprite.el.classList.add(`anim-out-${exitAnim}`);
      setTimeout(() => {
        this._finalizeRemove(id);
      }, 320);
    }

    removeByUser(username) {
      const key = String(username || '').toLowerCase();
      for (const sprite of this.sprites.values()) {
        if (sprite.username === key) {
          this.removeById(sprite.id, false);
        }
      }
    }

    _computeAnimatedStaggerMs(canonicalSrc) {
      if (this.previewMode) return 0;
      const now = Date.now();
      const nextAllowed = this.lastAnimatedStartBySrc.get(canonicalSrc) || 0;
      const MIN_GAP_MS = 90;
      const MAX_STAGGER_MS = 900;
      if (now >= nextAllowed) {
        this.lastAnimatedStartBySrc.set(canonicalSrc, now + MIN_GAP_MS);
        return 0;
      }
      const delay = Math.min(MAX_STAGGER_MS, nextAllowed - now);
      this.lastAnimatedStartBySrc.set(canonicalSrc, Math.min(now + MAX_STAGGER_MS + MIN_GAP_MS, nextAllowed + MIN_GAP_MS));
      return delay;
    }

    _acquireMediaSlot(sprite, prevSlots, slotKey, canonicalSrc, className) {
      const existing = prevSlots.get(slotKey);
      if (existing && existing.canonicalSrc === canonicalSrc && !existing.disposed) {
        existing.imgEl.className = className;
        return existing;
      }

      const imgEl = document.createElement('img');
      imgEl.className = className;
      imgEl.alt = '';
      imgEl.draggable = false;

      const slot = {
        canonicalSrc,
        resolvedUrl: '',
        isBlob: false,
        imgEl,
        timerId: null,
        disposed: false
      };

      if (!isAnimatedAssetUrl(canonicalSrc)) {
        slot.resolvedUrl = canonicalSrc;
        imgEl.src = canonicalSrc;
        return slot;
      }

      const instanceToken = `${sprite.id}_${animatedInstanceSeq++}_${Date.now()}`;
      const staggerMs = this._computeAnimatedStaggerMs(canonicalSrc);

      const assignAnimatedSource = () => {
        slot.timerId = null;
        if (slot.disposed || sprite.removing) return;

        if (canUseBlobObjectUrls()) {
          const cached = animatedBinaryCache.get(canonicalSrc);
          if (cached) {
            try {
              const blobUrl = URL.createObjectURL(new Blob([cached.buffer], { type: cached.mime }));
              slot.resolvedUrl = blobUrl;
              slot.isBlob = true;
              imgEl.style.visibility = '';
              imgEl.src = blobUrl;
              return;
            } catch (_) {}
          }

          imgEl.style.visibility = 'hidden';
          loadAnimatedBinary(canonicalSrc)
            .then((entry) => {
              if (slot.disposed || sprite.removing) return;
              const blobUrl = URL.createObjectURL(new Blob([entry.buffer], { type: entry.mime }));
              slot.resolvedUrl = blobUrl;
              slot.isBlob = true;
              imgEl.style.visibility = '';
              imgEl.src = blobUrl;
            })
            .catch(() => {
              if (slot.disposed || sprite.removing) return;
              const fallbackUrl = makeUniqueQueryUrl(canonicalSrc, instanceToken);
              slot.resolvedUrl = fallbackUrl;
              slot.isBlob = false;
              imgEl.style.visibility = '';
              imgEl.src = fallbackUrl;
            });
          return;
        }

        const uniqueUrl = makeUniqueQueryUrl(canonicalSrc, instanceToken);
        slot.resolvedUrl = uniqueUrl;
        slot.isBlob = false;
        imgEl.style.visibility = '';
        imgEl.src = uniqueUrl;
      };

      if (staggerMs > 0) {
        imgEl.style.visibility = 'hidden';
        // Preload bytes into cache while waiting for stagger so frame-0 starts right on schedule
        if (canUseBlobObjectUrls() && !animatedBinaryCache.has(canonicalSrc)) {
          loadAnimatedBinary(canonicalSrc).catch(() => {});
        }
        slot.timerId = setTimeout(assignAnimatedSource, staggerMs);
      } else {
        assignAnimatedSource();
      }

      return slot;
    }

    _finalizeRemove(id) {
      const sprite = this.sprites.get(id);
      if (!sprite) return;
      if (sprite.mediaSlots) {
        for (const slot of sprite.mediaSlots.values()) {
          revokeMediaSlot(slot);
        }
        sprite.mediaSlots.clear();
      }
      if (sprite.el && sprite.el.parentNode) {
        sprite.el.parentNode.removeChild(sprite.el);
      }
      this.sprites.delete(id);
      if (sprite.username && this.byUsername.get(sprite.username) === sprite) {
        this.byUsername.delete(sprite.username);
      }
      this._notifyCount();

      // Dequeue if in queue mode
      if (this.queue.length > 0 && this.sprites.size === 0) {
        const nextProfile = this.queue.shift();
        this.spawn(nextProfile);
      }
    }

    clearAll(includePermanent = true) {
      this.queue = [];
      for (const sprite of Array.from(this.sprites.values())) {
        if (!includePermanent && sprite.permanent) continue;
        this._finalizeRemove(sprite.id);
      }
    }

    _notifyCount() {
      if (this.onSpriteCountChange) {
        this.onSpriteCountChange(this.sprites.size);
      }
    }

    _renderTransform(sprite, renderedSize) {
      const x = sprite.x - renderedSize / 2;
      const y = sprite.y - renderedSize / 2;
      sprite.el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;

      const baseFlip = sprite.profile && sprite.profile.flipX ? -1 : 1;
      const moveFlip = sprite.facingX || 1;
      const scaleX = baseFlip * moveFlip;
      const rot = (sprite.rotationDeg || 0).toFixed(2);
      const visualTransform = `rotate(${rot}deg) scaleX(${scaleX})`;
      if (sprite._lastVisualTransform !== visualTransform) {
        sprite._lastVisualTransform = visualTransform;
        sprite.visualEl.style.transform = visualTransform;
      }
    }

    _ensureLoop() {
      if (this.rafId !== null) return;
      this.lastTime = null;
      const tick = (now) => {
        if (this.sprites.size === 0) {
          this.rafId = null;
          this.lastTime = null;
          return;
        }
        if (this.lastTime === null) {
          this.lastTime = now;
        }
        const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
        this.lastTime = now;

        if (!this.paused) {
          const bounds = this.getBounds();
          const scaleFactor = this.getScaleFactor(bounds);
          const nowMs = Date.now();

          for (const sprite of Array.from(this.sprites.values())) {
            if (sprite.removing) continue;

            if (sprite.bubbleExpiresAt && nowMs >= sprite.bubbleExpiresAt) {
              sprite.bubbleEl.style.display = 'none';
              sprite.bubbleExpiresAt = null;
            }

            if (sprite.expiresAt && nowMs >= sprite.expiresAt) {
              this.removeById(sprite.id, false);
              continue;
            }

            const renderedSize = Math.max(this.previewMode ? 8 : 24, (Number(sprite.size) || 96) * scaleFactor);
            const stepDt = dt * (sprite.speedMultiplier || 1);
            const next = computeMovementStep(sprite, sprite.profile.movement, bounds, stepDt, scaleFactor);

            sprite.x = next.x;
            sprite.y = next.y;
            sprite.baseX = next.baseX;
            sprite.baseY = next.baseY;
            sprite.vx = next.vx;
            sprite.vy = next.vy;
            sprite.phase = next.phase;
            sprite.elapsed = next.elapsed;
            sprite.entered = next.entered;
            sprite.facingX = next.facingX;
            sprite.rotationDeg = next.rotationDeg;
            sprite.wanderTargetX = next.wanderTargetX;
            sprite.wanderTargetY = next.wanderTargetY;

            if (next.shouldDespawn) {
              this.removeById(sprite.id, true);
              continue;
            }

            this._renderTransform(sprite, renderedSize);
          }
        }

        if (typeof requestAnimationFrame === 'function') {
          this.rafId = requestAnimationFrame(tick);
        }
      };

      if (typeof requestAnimationFrame === 'function') {
        this.rafId = requestAnimationFrame(tick);
      }
    }

    destroy() {
      if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.rafId);
      }
      this.rafId = null;
      this.clearAll(true);
    }
  }

  return {
    SpriteStage,
    computeMovementStep,
    computeSpawnPosition,
    getDirectionAngleDeg,
    isAnimatedAssetUrl,
    makeUniqueQueryUrl
  };
});
