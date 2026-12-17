(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    const exports = factory();
    root.OverlayIdentifier = exports;
    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => exports.startOverlay());
      } else {
        exports.startOverlay();
      }
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function detectRoles(tags) {
    const t = tags || {};
    const badges = t.badges || {};
    const matched = [];

    if (badges.broadcaster === '1') matched.push('broadcaster');
    if (t.mod === true || badges.moderator === '1') matched.push('mod');
    if (badges.vip === '1') matched.push('vip');
    if (badges.founder !== undefined) matched.push('founder');

    const subPlan = String(t['msg-param-sub-plan'] || '').trim();
    const subBadgeRaw = badges.subscriber !== undefined ? Number(badges.subscriber) : NaN;
    const isSub = t.subscriber === true || badges.subscriber !== undefined || subPlan !== '';
    if (isSub) {
      if (subPlan === '3000' || (Number.isFinite(subBadgeRaw) && subBadgeRaw >= 3000)) {
        matched.push('sub3');
      } else if (subPlan === '2000' || (Number.isFinite(subBadgeRaw) && subBadgeRaw >= 2000)) {
        matched.push('sub2');
      } else {
        matched.push('sub1');
      }
      matched.push('sub');
    }

    if (badges['artist-badge'] !== undefined || badges.artist !== undefined) matched.push('artist');
    matched.push('everyone');

    return matched;
  }

  function isIgnoredUser(username, config) {
    const ignored = (config && config.triggers && config.triggers.ignoredUsers) || [];
    const key = String(username || '').trim().toLowerCase();
    return ignored.some(u => String(u).trim().toLowerCase() === key);
  }

  function shouldTrigger(eventType, tags, message, extra, config) {
    const cfg = config || {};
    const triggers = cfg.triggers || {};
    const t = tags || {};
    const username = String(t.username || (extra && extra.username) || '').trim().toLowerCase();

    if (username && isIgnoredUser(username, cfg)) {
      return false;
    }

    // Channel Point Redemption
    if (t['custom-reward-id']) {
      if (triggers.onChannelPointRedemption) {
        const allowed = Array.isArray(triggers.rewardIds) ? triggers.rewardIds.filter(Boolean) : [];
        if (allowed.length === 0 || allowed.includes(t['custom-reward-id'])) {
          return true;
        }
      }
    }

    if (eventType === 'sub' || eventType === 'resub' || eventType === 'subgift' || eventType === 'submysterygift') {
      return Boolean(triggers.onSubscription);
    }

    if (eventType === 'cheer') {
      if (!triggers.onCheer) return false;
      const bits = Number(t.bits || (extra && extra.bits) || 0);
      const minBits = Math.max(0, Number(triggers.minCheerBits) || 0);
      return bits >= minBits;
    }

    if (eventType === 'raid') {
      return Boolean(triggers.onRaid);
    }

    if (eventType === 'chat') {
      const msg = String(message || '').trim();
      if (triggers.onCommand && msg) {
        const cmds = Array.isArray(triggers.commands) ? triggers.commands : [];
        const firstWord = msg.split(/\s+/)[0].toLowerCase();
        if (cmds.some(c => String(c).trim().toLowerCase() === firstWord)) {
          return true;
        }
      }

      if (triggers.onChatMessage) {
        if (triggers.onFirstMessageOnly) {
          return t['first-msg'] === true || t['first-msg'] === '1';
        }
        return true;
      }

      return false;
    }

    return false;
  }

  function resolveProfile(username, displayName, tags, config, extra = {}) {
    const cfg = config || {};
    const defaults = cfg.defaults || {};
    const rolesCfg = cfg.roles || {};
    const roleItems = rolesCfg.items || {};
    const priorityOrder = Array.isArray(rolesCfg.priorityOrder)
      ? rolesCfg.priorityOrder
      : ['broadcaster', 'mod', 'vip', 'founder', 'sub3', 'sub2', 'sub1', 'sub', 'artist', 'everyone'];

    const key = String(username || '').trim().toLowerCase();
    if (key && isIgnoredUser(key, cfg)) return null;

    const userRule = (cfg.users && key && cfg.users[key]) ? cfg.users[key] : null;
    if (userRule && userRule.enabled === false) {
      return null;
    }

    const matchedRoles = (extra.forcedRole)
      ? [extra.forcedRole]
      : detectRoles(tags);

    let winningRoleKey = null;
    let winningRole = null;
    for (const rKey of priorityOrder) {
      if (!matchedRoles.includes(rKey)) continue;
      const rItem = roleItems[rKey];
      if (rItem && rItem.enabled) {
        winningRoleKey = rKey;
        winningRole = rItem;
        break;
      }
    }

    // Must have either an active userRule or a winning enabled role
    if (!userRule && !winningRole) {
      return null;
    }

    let baseImage = defaults.baseImage || '/assets/bases/base.svg';
    let size = Number(defaults.size) || 96;
    let opacity = defaults.opacity !== undefined ? Number(defaults.opacity) : 1;
    let flipX = Boolean(defaults.flipX);
    let movement = clone(defaults.movement || {});
    let color = '#9146ff';
    const overlayCfg = cfg.overlay || {};
    let durationMs = overlayCfg.displayDurationMs !== undefined ? Number(overlayCfg.displayDurationMs) : 300000;
    let durationMode = ['timed', 'inactivity', 'persistent'].includes(overlayCfg.durationMode)
      ? overlayCfg.durationMode
      : 'inactivity';
    if (durationMs === 0 && !overlayCfg.durationMode) {
      durationMode = 'persistent';
    }
    let persistentForStream = durationMode === 'persistent' || durationMs === 0;
    let showNametag = overlayCfg.showNametag !== false;
    let nametagPosition = overlayCfg.nametagPosition || 'top';
    let nametagOffsetX = Number(overlayCfg.nametagOffsetX ?? 0);
    let nametagOffsetY = Number(overlayCfg.nametagOffsetY ?? 0);
    const nametagFontSize = Number(overlayCfg.nametagFontSize ?? 13);
    const nametagStyle = overlayCfg.nametagStyle || 'plain';
    let resolvedDisplayName = displayName || username || 'Viewer';
    let accessories = [];

    // Helper to merge accessories
    const defaultAccessories = Array.isArray(defaults.accessories) ? clone(defaults.accessories) : [];

    if (winningRole) {
      if (winningRole.baseImage) baseImage = winningRole.baseImage;
      if (winningRole.size !== null && winningRole.size !== undefined && winningRole.size !== '') {
        size = Number(winningRole.size) || size;
      }
      if (winningRole.color) color = winningRole.color;
      if (winningRole.overrideMovement && winningRole.movement) {
        movement = clone(winningRole.movement);
      }
      if (winningRole.durationModeOverride === 'persistent') {
        durationMode = 'persistent';
        persistentForStream = true;
      } else if (winningRole.durationModeOverride === 'timed' || winningRole.durationModeOverride === 'inactivity') {
        durationMode = winningRole.durationModeOverride;
        persistentForStream = false;
        if (winningRole.durationOverrideMs !== null && winningRole.durationOverrideMs !== undefined && winningRole.durationOverrideMs !== '') {
          durationMs = Number(winningRole.durationOverrideMs);
        }
      } else if (winningRole.durationOverrideMs !== null && winningRole.durationOverrideMs !== undefined && winningRole.durationOverrideMs !== '') {
        durationMs = Number(winningRole.durationOverrideMs);
        if (durationMs === 0) {
          durationMode = 'persistent';
          persistentForStream = true;
        }
      }
      if (winningRole.nametagOverride === 'show') showNametag = true;
      else if (winningRole.nametagOverride === 'hide') showNametag = false;
      if (winningRole.nametagPosition) nametagPosition = winningRole.nametagPosition;
      if (winningRole.nametagOffsetX !== null && winningRole.nametagOffsetX !== undefined && winningRole.nametagOffsetX !== '') {
        nametagOffsetX = Number(winningRole.nametagOffsetX);
      }
      if (winningRole.nametagOffsetY !== null && winningRole.nametagOffsetY !== undefined && winningRole.nametagOffsetY !== '') {
        nametagOffsetY = Number(winningRole.nametagOffsetY);
      }

      if (rolesCfg.stackRoleAccessories) {
        // Stack from lowest priority to highest priority matched enabled roles
        const reversed = [...priorityOrder].reverse();
        if (winningRole.useDefaultAccessories) {
          accessories.push(...defaultAccessories);
        }
        for (const rKey of reversed) {
          if (!matchedRoles.includes(rKey)) continue;
          const rItem = roleItems[rKey];
          if (rItem && rItem.enabled && Array.isArray(rItem.accessories)) {
            accessories.push(...clone(rItem.accessories));
          }
        }
      } else {
        if (winningRole.useDefaultAccessories) {
          accessories.push(...defaultAccessories);
        }
        if (Array.isArray(winningRole.accessories)) {
          accessories.push(...clone(winningRole.accessories));
        }
      }
    } else {
      accessories.push(...defaultAccessories);
    }

    const alwaysListed = ((cfg.triggers && cfg.triggers.alwaysShowUsers) || [])
      .some(u => String(u).trim().toLowerCase() === key);
    let alwaysVisible = alwaysListed;

    if (userRule) {
      if (userRule.baseImage) baseImage = userRule.baseImage;
      if (userRule.size !== null && userRule.size !== undefined && userRule.size !== '') {
        size = Number(userRule.size) || size;
      }
      if (userRule.nametagColor) color = userRule.nametagColor;
      if (userRule.overrideMovement && userRule.movement) {
        movement = clone(userRule.movement);
      }
      if (userRule.durationModeOverride === 'persistent') {
        durationMode = 'persistent';
        persistentForStream = true;
      } else if (userRule.durationModeOverride === 'timed' || userRule.durationModeOverride === 'inactivity') {
        durationMode = userRule.durationModeOverride;
        persistentForStream = false;
        if (userRule.durationOverrideMs !== null && userRule.durationOverrideMs !== undefined && userRule.durationOverrideMs !== '') {
          durationMs = Number(userRule.durationOverrideMs);
        }
      } else if (userRule.durationOverrideMs !== null && userRule.durationOverrideMs !== undefined && userRule.durationOverrideMs !== '') {
        durationMs = Number(userRule.durationOverrideMs);
        if (durationMs === 0) {
          durationMode = 'persistent';
          persistentForStream = true;
        }
      }
      if (userRule.alwaysVisible) alwaysVisible = true;
      if (userRule.customDisplayName && String(userRule.customDisplayName).trim()) {
        resolvedDisplayName = String(userRule.customDisplayName).trim();
      }
      if (userRule.nametagOverride === 'show') showNametag = true;
      else if (userRule.nametagOverride === 'hide') showNametag = false;
      if (userRule.nametagPosition) nametagPosition = userRule.nametagPosition;
      if (userRule.nametagOffsetX !== null && userRule.nametagOffsetX !== undefined && userRule.nametagOffsetX !== '') {
        nametagOffsetX = Number(userRule.nametagOffsetX);
      }
      if (userRule.nametagOffsetY !== null && userRule.nametagOffsetY !== undefined && userRule.nametagOffsetY !== '') {
        nametagOffsetY = Number(userRule.nametagOffsetY);
      }

      if (Array.isArray(userRule.accessories) && userRule.accessories.length > 0) {
        if (userRule.useDefaultAccessories) {
          accessories = [...accessories, ...clone(userRule.accessories)];
        } else {
          accessories = clone(userRule.accessories);
        }
      } else if (userRule.useDefaultAccessories && accessories.length === 0) {
        accessories = clone(defaultAccessories);
      }
    }

    const finalPersistent = Boolean(persistentForStream || alwaysVisible);
    const finalDurationMs = finalPersistent ? 0 : durationMs;
    const finalDurationMode = finalPersistent ? 'persistent' : durationMode;

    return {
      username: key,
      displayName: resolvedDisplayName,
      roleKey: winningRoleKey,
      baseImage,
      size,
      opacity,
      flipX,
      accessories,
      movement,
      color,
      showNametag,
      nametagPosition,
      nametagOffsetX,
      nametagOffsetY,
      nametagFontSize,
      nametagStyle,
      durationMode: finalDurationMode,
      durationMs: finalDurationMs,
      persistentForStream: finalPersistent,
      alwaysVisible,
      message: extra.message || '',
      forceMulti: Boolean(extra.forceMulti)
    };
  }

  function startOverlay() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const statusEl = document.getElementById('status');
    const stageEl = document.getElementById('stage');
    const MovementLib = window.OverlayMovement;

    if (!stageEl || !MovementLib) return;

    const stage = new MovementLib.SpriteStage({
      container: stageEl,
      previewMode: false
    });

    let config = null;
    let obsStatus = { connected: false, currentScene: '' };
    let obsSourceActive = true;
    let obsSourceVisible = true;
    let tmiClient = null;
    let connectedChannel = '';
    let lastGlobalTrigger = 0;
    const lastUserTrigger = new Map();

    function updateStatusBadge(text, stateClass) {
      if (!statusEl) return;
      statusEl.textContent = text;
      statusEl.className = stateClass || '';
    }

    function updateVisibilityAndPause() {
      if (!config) return;
      const paused = Boolean(config.overlay && config.overlay.paused);
      const hideWhenInactive = !config.obs || config.obs.hideWhenInactive !== false;

      let sceneAllowed = true;
      if (
        config.obs &&
        Array.isArray(config.obs.allowedScenes) &&
        config.obs.allowedScenes.length > 0 &&
        obsStatus.connected &&
        obsStatus.currentScene
      ) {
        sceneAllowed = config.obs.allowedScenes.includes(obsStatus.currentScene);
      }

      const activeOk = !hideWhenInactive || (obsSourceActive && obsSourceVisible);
      const visible = activeOk && sceneAllowed;

      stage.setVisible(visible);
      stage.setPaused(paused || !visible);

      const showBadge = Boolean(config.overlay && config.overlay.showStatusBadge);
      document.body.classList.toggle('hide-status', !showBadge);
    }

    function syncPermanentUsers() {
      if (!config) return;
      const wanted = new Set();
      const alwaysList = (config.triggers && config.triggers.alwaysShowUsers) || [];
      for (const u of alwaysList) {
        const clean = String(u).trim().toLowerCase();
        if (clean) wanted.add(clean);
      }
      if (config.users) {
        for (const [u, entry] of Object.entries(config.users)) {
          if (entry && entry.enabled !== false && entry.alwaysVisible) {
            wanted.add(u.toLowerCase());
          }
        }
      }

      // Remove only pinned alwaysVisible sprites no longer wanted (preserve stream-persistent sprites)
      for (const sprite of Array.from(stage.sprites.values())) {
        if (sprite.alwaysVisible && !wanted.has(sprite.username)) {
          stage.removeById(sprite.id, false);
        }
      }

      // Spawn/update wanted permanent sprites
      for (const uname of wanted) {
        const profile = resolveProfile(uname, uname, { username: uname }, config, {
          forcedRole: 'everyone'
        });
        if (profile) {
          profile.alwaysVisible = true;
          profile.persistentForStream = true;
          profile.durationMs = 0;
          stage.spawn(profile);
        }
      }
    }

    function refreshExistingSpritesForConfig() {
      if (!config) return;
      const bounds = stage.getBounds();
      const scaleFactor = stage.getScaleFactor(bounds);
      for (const sprite of Array.from(stage.sprites.values())) {
        if (sprite.removing || sprite.alwaysVisible) continue;
        const oldProfile = sprite.profile || {};
        const updated = resolveProfile(
          sprite.username,
          sprite.displayName,
          oldProfile.sourceTags || { username: sprite.username },
          config,
          {
            message: oldProfile.message || '',
            forcedRole: oldProfile.forcedRole || null
          }
        );
        if (!updated) continue;
        updated.sourceTags = oldProfile.sourceTags || null;
        updated.forcedRole = oldProfile.forcedRole || null;
        const renderedSize = Math.max(24, (Number(updated.size) || 96) * scaleFactor);
        stage._applyProfileToElements(sprite, updated, renderedSize);
        stage._resetExpiry(sprite, updated);
      }
    }

    function restoreSessionSprites(sessionList) {
      if (!config || !Array.isArray(sessionList)) return;
      for (const rec of sessionList) {
        if (!rec || !rec.username) continue;
        const tags = rec.tags || { username: rec.username };
        const profile = resolveProfile(
          rec.username,
          rec.displayName || rec.username,
          tags,
          config,
          {
            message: rec.message || '',
            forcedRole: rec.forcedRole || undefined
          }
        );
        if (!profile) continue;
        profile.persistentForStream = true;
        profile.durationMs = 0;
        profile.sourceTags = tags;
        profile.forcedRole = rec.forcedRole || null;
        stage.spawn(profile);
      }
    }

    function handleIncomingEvent(eventType, tags, message, extra = {}) {
      if (!config) return;
      const isTest = Boolean(extra.isTest);
      const username = String((tags && tags.username) || extra.username || '').trim().toLowerCase();

      if (!isTest) {
        if (config.overlay && config.overlay.paused) return;
        if (!shouldTrigger(eventType, tags, message, extra, config)) {
          if (username) stage.touchUserActivity(username);
          return;
        }

        // Scene filter check
        if (
          config.obs &&
          Array.isArray(config.obs.allowedScenes) &&
          config.obs.allowedScenes.length > 0 &&
          obsStatus.connected &&
          obsStatus.currentScene &&
          !config.obs.allowedScenes.includes(obsStatus.currentScene)
        ) {
          return;
        }
      }

      const displayName = (tags && tags['display-name']) || extra.displayName || username || 'Viewer';

      const profile = resolveProfile(username, displayName, tags, config, {
        message,
        forcedRole: extra.forcedRole,
        forceMulti: isTest
      });
      if (!profile) return;
      profile.sourceTags = tags || { username };
      profile.forcedRole = extra.forcedRole || null;

      if (!isTest && !profile.alwaysVisible) {
        const now = Date.now();
        const globalCd = Number(config.overlay && config.overlay.globalCooldownMs) || 0;
        const userCd = Number(config.overlay && config.overlay.userCooldownMs) || 0;
        if (globalCd > 0 && now - lastGlobalTrigger < globalCd) return;
        if (userCd > 0 && username) {
          const prev = lastUserTrigger.get(username) || 0;
          if (now - prev < userCd) return;
        }
        lastGlobalTrigger = now;
        if (username) lastUserTrigger.set(username, now);
      }

      stage.spawn(profile);

      if (!isTest && profile.persistentForStream && !profile.alwaysVisible && username) {
        fetch('/api/session/sprites', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username,
            displayName,
            tags: tags || { username },
            forcedRole: extra.forcedRole || null,
            message: message || ''
          })
        }).catch(() => {});
      }
    }

    function connectTwitch(channelName) {
      const target = String(channelName || '').trim().toLowerCase().replace(/^#/, '');
      if (!target) return;
      if (tmiClient && connectedChannel === target) return;

      if (tmiClient) {
        try { tmiClient.disconnect(); } catch (_) {}
        tmiClient = null;
      }

      if (typeof window.tmi === 'undefined') {
        updateStatusBadge('tmi.min.js missing', '');
        return;
      }

      connectedChannel = target;
      updateStatusBadge(`Connecting #${target}...`, 'connecting');

      const client = new window.tmi.Client({
        options: { debug: false },
        connection: { reconnect: true, secure: true },
        channels: [target]
      });

      client.on('connected', () => {
        if (tmiClient === client) {
          updateStatusBadge(`Twitch: #${target}`, 'connected');
        }
      });

      client.on('disconnected', () => {
        if (tmiClient === client) {
          updateStatusBadge(`Disconnected (#${target})`, '');
        }
      });

      client.on('message', (channel, tags, message, self) => {
        if (self) return;
        handleIncomingEvent('chat', tags, message);
      });

      client.on('subscription', (channel, username, method, message, userstate) => {
        const plan = (method && method.plan) || (userstate && userstate['msg-param-sub-plan']) || '1000';
        const tags = { ...(userstate || {}), username, subscriber: true, 'msg-param-sub-plan': plan };
        handleIncomingEvent('sub', tags, message || 'New Subscriber!');
      });

      client.on('resub', (channel, username, months, message, userstate, methods) => {
        const plan = (methods && methods.plan) || (userstate && userstate['msg-param-sub-plan']) || '1000';
        const tags = { ...(userstate || {}), username, subscriber: true, 'msg-param-sub-plan': plan };
        handleIncomingEvent('resub', tags, message || `${months}mo Resub!`);
      });

      client.on('subgift', (channel, username, streakMonths, recipient, methods, userstate) => {
        const plan = (methods && methods.plan) || (userstate && userstate['msg-param-sub-plan']) || '1000';
        const tags = { ...(userstate || {}), username, subscriber: true, 'msg-param-sub-plan': plan };
        handleIncomingEvent('subgift', tags, `Gifted a sub to ${recipient}!`);
      });

      client.on('submysterygift', (channel, username, numbOfSubs, methods, userstate) => {
        const plan = (methods && methods.plan) || (userstate && userstate['msg-param-sub-plan']) || '1000';
        const tags = { ...(userstate || {}), username, subscriber: true, 'msg-param-sub-plan': plan };
        handleIncomingEvent('submysterygift', tags, `Gifted ${numbOfSubs} subs!`);
      });

      client.on('cheer', (channel, userstate, message) => {
        const tags = { ...(userstate || {}) };
        handleIncomingEvent('cheer', tags, message);
      });

      client.on('raided', (channel, username, viewers) => {
        const tags = { username, 'display-name': username };
        handleIncomingEvent('raid', tags, `Raid with ${viewers} viewers!`, {
          username,
          displayName: username
        });
      });

      tmiClient = client;
      client.connect().catch(() => {
        updateStatusBadge(`Retry #${target}...`, 'connecting');
      });
    }

    function applyConfig(nextConfig) {
      config = nextConfig;
      stage.updateOverlaySettings(config.overlay);
      updateVisibilityAndPause();
      connectTwitch(config.channelName);
      syncPermanentUsers();
      refreshExistingSpritesForConfig();
    }

    // OBS Studio Browser Source events
    if (window.obsstudio) {
      document.body.classList.add('obs-mode');
      window.addEventListener('obsSourceActiveChanged', (ev) => {
        obsSourceActive = Boolean(ev && ev.detail ? ev.detail.active : true);
        updateVisibilityAndPause();
      });
      window.addEventListener('obsSourceVisibleChanged', (ev) => {
        obsSourceVisible = Boolean(ev && ev.detail ? ev.detail.visible : true);
        updateVisibilityAndPause();
      });
    }

    // Check file:// warning
    if (window.location.protocol === 'file:') {
      document.body.classList.remove('hide-status');
      updateStatusBadge('Run "npm start" and open http://localhost:3000/overlay', '');
      return;
    }

    // Load initial config
    fetch('/api/config', { cache: 'no-store' })
      .then(r => r.json())
      .then(applyConfig)
      .catch(() => {
        updateStatusBadge('Server unreachable', '');
      });

    // Subscribe to Server-Sent Events
    function connectSse() {
      const es = new EventSource('/api/events');

      es.addEventListener('init', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.obsStatus) obsStatus = data.obsStatus;
          if (data.config) applyConfig(data.config);
          if (Array.isArray(data.sessionSprites)) restoreSessionSprites(data.sessionSprites);
        } catch (_) {}
      });

      es.addEventListener('config-updated', (ev) => {
        try {
          applyConfig(JSON.parse(ev.data));
        } catch (_) {}
      });

      es.addEventListener('obs-status', (ev) => {
        try {
          const prevScene = obsStatus.currentScene;
          obsStatus = JSON.parse(ev.data);
          if (
            config &&
            config.obs &&
            config.obs.autoClearOnSceneChange &&
            prevScene &&
            obsStatus.currentScene &&
            prevScene !== obsStatus.currentScene
          ) {
            stage.clearAll(false);
          }
          updateVisibilityAndPause();
        } catch (_) {}
      });

      es.addEventListener('test-trigger', (ev) => {
        try {
          const payload = JSON.parse(ev.data);
          const role = payload.role || 'sub';
          const username = (payload.username || 'testviewer').toLowerCase();
          const tags = {
            username,
            'display-name': payload.displayName || payload.username || 'TestViewer',
            bits: payload.bits || 100,
            'first-msg': true,
            badges: {},
            mod: role === 'mod',
            subscriber: role === 'sub' || role === 'sub1' || role === 'sub2' || role === 'sub3' || role === 'founder'
          };
          if (role === 'broadcaster') tags.badges.broadcaster = '1';
          if (role === 'mod') tags.badges.moderator = '1';
          if (role === 'vip') tags.badges.vip = '1';
          if (role === 'founder') tags.badges.founder = '0';
          if (role === 'sub' || role === 'sub1') tags.badges.subscriber = '0';
          if (role === 'sub2') tags.badges.subscriber = '2000';
          if (role === 'sub3') tags.badges.subscriber = '3000';
          if (role === 'artist') tags.badges['artist-badge'] = '1';

          handleIncomingEvent(
            payload.eventType || 'chat',
            tags,
            payload.message || 'Hello from OBS test!',
            {
              isTest: true,
              forcedRole: role,
              username,
              displayName: tags['display-name'],
              bits: payload.bits
            }
          );
        } catch (_) {}
      });

      es.addEventListener('clear-sprites', () => {
        stage.clearAll(true);
      });

      es.addEventListener('remove-user', (ev) => {
        try {
          const payload = JSON.parse(ev.data);
          if (payload && payload.username) {
            stage.removeByUser(payload.username);
          }
        } catch (_) {}
      });

      es.onerror = () => {
        es.close();
        setTimeout(connectSse, 2500);
      };
    }

    connectSse();
  }

  return {
    detectRoles,
    shouldTrigger,
    resolveProfile,
    startOverlay
  };
});
