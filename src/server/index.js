'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const CONFIG_PATH = path.join(ROOT_DIR, 'config.json');
const ASSETS_DIR = path.join(ROOT_DIR, 'assets');
const BASES_DIR = path.join(ASSETS_DIR, 'bases');
const ACCESSORIES_DIR = path.join(ASSETS_DIR, 'accessories');
const PROTECTED_BASE_FILES = new Set(['base.svg']);

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
const ALLOWED_MIME_MAP = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg'
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function makeAccessoryItem(id, src, overrides = {}) {
  return {
    id,
    src,
    offsetX: 0,
    offsetY: 0,
    scale: 100,
    rotation: 0,
    opacity: 1,
    zIndex: 1,
    ...overrides
  };
}

const DEFAULT_CONFIG = {
  channelName: 'icebirbs',
  overlay: {
    paused: false,
    showStatusBadge: false,
    concurrencyMode: 'per-user', // 'per-user' | 'multi' | 'queue'
    maxSprites: 50,
    overflowPolicy: 'replace-oldest', // 'replace-oldest' | 'ignore'
    showNametag: true,
    nametagPosition: 'top', // 'bottom' | 'top' | 'left' | 'right' | 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
    nametagOffsetX: 0,
    nametagOffsetY: 0,
    nametagFontSize: 13,
    nametagStyle: 'plain', // 'pill' | 'plain'
    showChatBubble: false,
    chatBubbleDurationMs: 5000,
    durationMode: 'inactivity', // 'timed' | 'inactivity' | 'persistent'
    displayDurationMs: 300000,
    refreshOnRepeat: true,
    globalCooldownMs: 0,
    userCooldownMs: 2000,
    entranceAnimation: 'pop', // 'none' | 'fade' | 'pop' | 'slide-up' | 'drop'
    exitAnimation: 'fade' // 'none' | 'fade' | 'shrink' | 'slide-down'
  },
  defaults: {
    baseImage: '/assets/bases/base.svg',
    size: 96,
    opacity: 1,
    flipX: false,
    accessories: [],
    movement: {
      mode: 'loop', // 'static' | 'directional' | 'loop'
      spawnAnchor: 'bottom-random', // 'center' | 'top' | 'bottom' | 'left' | 'right' | 'bottom-random' | 'random' | 'custom'
      spawnX: 50,
      spawnY: 88,
      offsetX: 0,
      offsetY: 30,
      independentPhase: true,
      speedVariance: 20,
      directional: {
        direction: 'left-to-right',
        angle: 0,
        speed: 110,
        edgeBehavior: 'wrap', // 'despawn' | 'wrap' | 'bounce'
        autoFlip: true,
        bobAmplitude: 6,
        bobFrequency: 1.5
      },
      loop: {
        pattern: 'horizontal', // 'horizontal' | 'vertical' | 'circle-cw' | 'circle-ccw' | 'figure-eight' | 'bounce' | 'patrol-box' | 'wander'
        speed: 0.15,
        amplitudeX: 140,
        amplitudeY: 30,
        epicenterX: 50,
        epicenterY: 50,
        autoFlip: true
      },
      rotation: {
        mode: 'none', // 'none' | 'spin-cw' | 'spin-ccw' | 'rock' | 'face-direction'
        speed: 40,
        rockAngle: 8
      }
    }
  },
  triggers: {
    onChatMessage: true,
    onFirstMessageOnly: false,
    onCommand: false,
    commands: ['!mascot', '!join', '!hi'],
    onSubscription: true,
    onCheer: true,
    minCheerBits: 1,
    onRaid: true,
    onChannelPointRedemption: false,
    rewardIds: [],
    alwaysShowUsers: [],
    ignoredUsers: [
      'nightbot',
      'streamelements',
      'streamlabs',
      'fossabot',
      'moobot',
      'sery_bot',
      'wizebot',
      'pokemoncommunitygame',
      'soundalerts',
      'frostytoolsdotcom',
      'kofistreambot'
    ]
  },
  roles: {
    priorityOrder: ['broadcaster', 'mod', 'vip', 'founder', 'sub3', 'sub2', 'sub1', 'sub', 'artist', 'everyone'],
    stackRoleAccessories: false,
    items: {
      broadcaster: {
        enabled: true,
        label: 'Broadcaster',
        color: '#e91916',
        baseImage: '/assets/bases/base-gold.svg',
        size: null,
        accessories: [makeAccessoryItem('role-broadcaster-crown', '/assets/accessories/crown.svg', { offsetY: -33, scale: 88 })],
        useDefaultAccessories: true,
        overrideMovement: false,
        movement: null,
        durationModeOverride: null,
        durationOverrideMs: null,
        nametagOverride: null,
        nametagPosition: '',
        nametagOffsetX: null,
        nametagOffsetY: null,
        triggerOverride: null
      },
      mod: {
        enabled: true,
        label: 'Moderator',
        color: '#00ad03',
        baseImage: '/assets/bases/base-emerald.svg',
        size: null,
        accessories: [makeAccessoryItem('role-mod-sword', '/assets/accessories/sword.svg', { offsetX: 43, offsetY: 12, scale: 100, rotation: 8 })],
        useDefaultAccessories: true,
        overrideMovement: false,
        movement: null,
        durationModeOverride: null,
        durationOverrideMs: null,
        nametagOverride: null,
        nametagPosition: '',
        nametagOffsetX: null,
        nametagOffsetY: null,
        triggerOverride: null
      },
      vip: {
        enabled: true,
        label: 'VIP',
        color: '#e005b9',
        baseImage: '/assets/bases/base-violet.svg',
        size: null,
        accessories: [makeAccessoryItem('role-vip-hat', '/assets/accessories/hat.svg', { offsetY: -43, scale: 100 })],
        useDefaultAccessories: true,
        overrideMovement: false,
        movement: null,
        durationModeOverride: null,
        durationOverrideMs: null,
        nametagOverride: null,
        nametagPosition: '',
        nametagOffsetX: null,
        nametagOffsetY: null,
        triggerOverride: null
      },
      founder: {
        enabled: true,
        label: 'Founder',
        color: '#ff8c00',
        baseImage: '/assets/bases/base-ice.svg',
        size: null,
        accessories: [makeAccessoryItem('role-founder-halo', '/assets/accessories/halo.svg')],
        useDefaultAccessories: true,
        overrideMovement: false,
        movement: null,
        durationModeOverride: null,
        durationOverrideMs: null,
        nametagOverride: null,
        nametagPosition: '',
        nametagOffsetX: null,
        nametagOffsetY: null,
        triggerOverride: null
      },
      sub3: {
        enabled: true,
        label: 'Subscriber Tier 3',
        color: '#f59e0b',
        baseImage: '/assets/bases/base-gold.svg',
        size: null,
        accessories: [
          makeAccessoryItem('role-sub3-crown', '/assets/accessories/crown.svg', { offsetY: -33, scale: 88 }),
          makeAccessoryItem('role-sub3-star', '/assets/accessories/star.svg', { scale: 164, zIndex: 2 })
        ],
        useDefaultAccessories: true,
        overrideMovement: false,
        movement: null,
        durationModeOverride: null,
        durationOverrideMs: null,
        nametagOverride: null,
        nametagPosition: '',
        nametagOffsetX: null,
        nametagOffsetY: null,
        triggerOverride: null
      },
      sub2: {
        enabled: true,
        label: 'Subscriber Tier 2',
        color: '#c084fc',
        baseImage: '/assets/bases/base-ice.svg',
        size: null,
        accessories: [makeAccessoryItem('role-sub2-headphones', '/assets/accessories/headphones.svg')],
        useDefaultAccessories: true,
        overrideMovement: false,
        movement: null,
        durationModeOverride: null,
        durationOverrideMs: null,
        nametagOverride: null,
        nametagPosition: '',
        nametagOffsetX: null,
        nametagOffsetY: null,
        triggerOverride: null
      },
      sub1: {
        enabled: true,
        label: 'Subscriber Tier 1',
        color: '#9146ff',
        baseImage: '',
        size: null,
        accessories: [makeAccessoryItem('role-sub1-star', '/assets/accessories/star.svg', { scale: 164 })],
        useDefaultAccessories: true,
        overrideMovement: false,
        movement: null,
        durationModeOverride: null,
        durationOverrideMs: null,
        nametagOverride: null,
        nametagPosition: '',
        nametagOffsetX: null,
        nametagOffsetY: null,
        triggerOverride: null
      },
      sub: {
        enabled: true,
        label: 'Subscriber (Generic)',
        color: '#7c3aed',
        baseImage: '',
        size: null,
        accessories: [makeAccessoryItem('role-sub-star', '/assets/accessories/star.svg', { scale: 164 })],
        useDefaultAccessories: true,
        overrideMovement: false,
        movement: null,
        durationModeOverride: null,
        durationOverrideMs: null,
        nametagOverride: null,
        nametagPosition: '',
        nametagOffsetX: null,
        nametagOffsetY: null,
        triggerOverride: null
      },
      artist: {
        enabled: true,
        label: 'Artist',
        color: '#38bdf8',
        baseImage: '/assets/bases/base-crimson.svg',
        size: null,
        accessories: [makeAccessoryItem('role-artist-beanie', '/assets/accessories/beanie.svg')],
        useDefaultAccessories: true,
        overrideMovement: false,
        movement: null,
        durationModeOverride: null,
        durationOverrideMs: null,
        nametagOverride: null,
        nametagPosition: '',
        nametagOffsetX: null,
        nametagOffsetY: null,
        triggerOverride: null
      },
      everyone: {
        enabled: true,
        label: 'Everyone',
        color: '#94a3b8',
        baseImage: '',
        size: null,
        accessories: [],
        useDefaultAccessories: true,
        overrideMovement: false,
        movement: null,
        durationModeOverride: null,
        durationOverrideMs: null,
        nametagOverride: null,
        nametagPosition: '',
        nametagOffsetX: null,
        nametagOffsetY: null,
        triggerOverride: null
      }
    }
  },
  users: {},
  obs: {
    wsEnabled: false,
    wsUrl: 'ws://127.0.0.1:4455',
    wsPassword: '',
    sourceName: "Icebirb's Chat Mascots",
    allowedScenes: [],
    hideWhenInactive: true,
    autoClearOnSceneChange: false
  }
};

function clone(val) {
  return JSON.parse(JSON.stringify(val));
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function mergePlain(defaults, incoming) {
  const out = clone(defaults);
  if (!isPlainObject(incoming)) return out;
  for (const key of Object.keys(incoming)) {
    const val = incoming[key];
    if (val === undefined) continue;
    if (isPlainObject(defaults[key]) && isPlainObject(val)) {
      out[key] = mergePlain(defaults[key], val);
    } else if (Array.isArray(val)) {
      out[key] = clone(val);
    } else {
      out[key] = val;
    }
  }
  return out;
}

function normalizeUserEntry(entry) {
  const base = {
    enabled: true,
    alwaysVisible: false,
    nametagColor: '',
    customDisplayName: '',
    nametagOverride: null,
    nametagPosition: '',
    nametagOffsetX: null,
    nametagOffsetY: null,
    baseImage: '',
    size: null,
    accessories: [],
    useDefaultAccessories: true,
    overrideMovement: false,
    movement: null,
    durationModeOverride: null,
    durationOverrideMs: null
  };
  return mergePlain(base, isPlainObject(entry) ? entry : {});
}

function migrateDurationFields(entry, incomingEntry) {
  const hasMode = isPlainObject(incomingEntry) && incomingEntry.durationModeOverride !== undefined;
  if (!hasMode && entry.durationOverrideMs === 0) {
    entry.durationModeOverride = 'persistent';
    entry.durationOverrideMs = null;
  }
  if (entry.durationModeOverride !== 'timed' && entry.durationModeOverride !== 'inactivity' && entry.durationModeOverride !== 'persistent') {
    entry.durationModeOverride = null;
  }
}

function deepMergeConfig(incoming) {
  const merged = mergePlain(DEFAULT_CONFIG, incoming || {});

  // Backward compatibility for overlay displayDurationMs === 0 -> durationMode: 'persistent'
  const incOverlay = isPlainObject(incoming) && isPlainObject(incoming.overlay) ? incoming.overlay : null;
  const hasDurationMode = incOverlay && incOverlay.durationMode !== undefined;
  if (!hasDurationMode && merged.overlay.displayDurationMs === 0) {
    merged.overlay.durationMode = 'persistent';
    merged.overlay.displayDurationMs = DEFAULT_CONFIG.overlay.displayDurationMs;
  }
  if (merged.overlay.durationMode !== 'timed' && merged.overlay.durationMode !== 'inactivity' && merged.overlay.durationMode !== 'persistent') {
    merged.overlay.durationMode = 'timed';
  }
  const rawMax = Number(merged.overlay.maxSprites);
  merged.overlay.maxSprites = Number.isFinite(rawMax) ? Math.min(500, Math.max(1, Math.round(rawMax))) : DEFAULT_CONFIG.overlay.maxSprites;

  // Ensure channelName is non-empty string
  if (typeof merged.channelName !== 'string' || !merged.channelName.trim()) {
    merged.channelName = DEFAULT_CONFIG.channelName;
  } else {
    merged.channelName = merged.channelName.trim().toLowerCase().replace(/^#/, '');
  }

  // Ensure priorityOrder contains all canonical roles without duplicates
  const canonicalRoles = DEFAULT_CONFIG.roles.priorityOrder;
  const seen = new Set();
  const order = [];
  if (Array.isArray(merged.roles.priorityOrder)) {
    for (const r of merged.roles.priorityOrder) {
      if (canonicalRoles.includes(r) && !seen.has(r)) {
        seen.add(r);
        order.push(r);
      }
    }
  }
  const missingTiers = ['sub3', 'sub2', 'sub1'].filter(r => !seen.has(r));
  if (missingTiers.length > 0) {
    const subIdx = order.indexOf('sub');
    if (subIdx >= 0) {
      order.splice(subIdx, 0, ...missingTiers);
    } else {
      order.push(...missingTiers);
    }
    for (const t of missingTiers) seen.add(t);
  }
  for (const r of canonicalRoles) {
    if (!seen.has(r)) order.push(r);
  }
  merged.roles.priorityOrder = order;

  // Migrate legacy base & accessory paths to new assets
  const migrateBasePath = (val) => (
    val === '/ghost_ice.png' || val === '/assets/bases/ghost_ice.png'
      ? '/assets/bases/base.svg'
      : val
  );
  const LEGACY_ACCESSORY_MAP = {
    '/assets/accessories/mod-sword.svg': '/assets/accessories/sword.svg',
    '/assets/accessories/halo.svg': '/assets/accessories/hat.svg',
    '/assets/accessories/party-hat.svg': '/assets/accessories/hat.svg',
    '/assets/accessories/star-aura.svg': '/assets/accessories/star.svg'
  };
  const migrateAccessoryList = (list) => {
    if (!Array.isArray(list)) return [];
    return list
      .filter(acc => acc && acc.src !== '/assets/accessories/sunglasses.svg')
      .map(acc => ({
        ...acc,
        src: LEGACY_ACCESSORY_MAP[acc.src] || acc.src
      }));
  };
  merged.defaults.baseImage = migrateBasePath(merged.defaults.baseImage);
  merged.defaults.accessories = migrateAccessoryList(merged.defaults.accessories);

  // Ensure all role items exist with full schema
  const roleItems = {};
  for (const roleName of canonicalRoles) {
    const defRole = DEFAULT_CONFIG.roles.items[roleName];
    const incRole = merged.roles.items && merged.roles.items[roleName];
    const rawIncRole = isPlainObject(incoming) && isPlainObject(incoming.roles) && isPlainObject(incoming.roles.items)
      ? incoming.roles.items[roleName]
      : null;
    roleItems[roleName] = mergePlain(defRole, isPlainObject(incRole) ? incRole : {});
    roleItems[roleName].baseImage = migrateBasePath(roleItems[roleName].baseImage);
    roleItems[roleName].accessories = migrateAccessoryList(roleItems[roleName].accessories);
    migrateDurationFields(roleItems[roleName], rawIncRole);
    if (roleItems[roleName].overrideMovement && isPlainObject(roleItems[roleName].movement)) {
      roleItems[roleName].movement = mergePlain(DEFAULT_CONFIG.defaults.movement, roleItems[roleName].movement);
    }
  }
  merged.roles.items = roleItems;

  // Normalize users map (lowercase keys)
  const cleanUsers = {};
  if (isPlainObject(merged.users)) {
    for (const [uname, entry] of Object.entries(merged.users)) {
      const cleanName = String(uname).trim().toLowerCase();
      if (!cleanName) continue;
      const rawIncUser = isPlainObject(incoming) && isPlainObject(incoming.users)
        ? incoming.users[uname]
        : null;
      const normalized = normalizeUserEntry(entry);
      normalized.baseImage = migrateBasePath(normalized.baseImage);
      normalized.accessories = migrateAccessoryList(normalized.accessories);
      migrateDurationFields(normalized, rawIncUser);
      if (normalized.overrideMovement && isPlainObject(normalized.movement)) {
        normalized.movement = mergePlain(DEFAULT_CONFIG.defaults.movement, normalized.movement);
      }
      cleanUsers[cleanName] = normalized;
    }
  }
  merged.users = cleanUsers;

  return merged;
}

function computeObsAuth(password, salt, challenge) {
  const secretHash = crypto
    .createHash('sha256')
    .update(String(password) + String(salt))
    .digest('base64');
  return crypto
    .createHash('sha256')
    .update(secretHash + String(challenge))
    .digest('base64');
}

function ensureDirectories(paths) {
  fs.mkdirSync(paths.basesDir, { recursive: true });
  fs.mkdirSync(paths.accessoriesDir, { recursive: true });
}

function writeJsonAtomic(filePath, data) {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const text = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmpPath, text, 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    // Fallback for Windows locks if rename fails
    fs.writeFileSync(filePath, text, 'utf8');
    try { fs.unlinkSync(tmpPath); } catch (_) {}
  }
}

function sanitizeFilename(rawName, fallbackExt) {
  const parsed = path.parse(String(rawName || 'image'));
  const base = parsed.name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^_+|_+$/g, '') || 'image';
  let ext = (parsed.ext || fallbackExt || '.png').toLowerCase();
  if (!ALLOWED_IMAGE_EXTS.has(ext)) {
    ext = fallbackExt || '.png';
  }
  return `${base}${ext}`;
}

function scanAssets(paths) {
  ensureDirectories(paths);
  const bases = [];
  const accessories = [];

  // Root-level images (e.g., ghost_ice.png)
  try {
    const rootEntries = fs.readdirSync(paths.rootDir, { withFileTypes: true });
    for (const entry of rootEntries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (ALLOWED_IMAGE_EXTS.has(ext)) {
        bases.push({
          name: entry.name,
          url: `/${entry.name}`,
          category: 'bases',
          deletable: false
        });
      }
    }
  } catch (_) {}

  const readCategoryDir = (dirPath, category, targetList) => {
    try {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!ALLOWED_IMAGE_EXTS.has(ext)) continue;
        targetList.push({
          name: entry.name,
          url: `/assets/${category}/${encodeURIComponent(entry.name)}`,
          category,
          deletable: !(category === 'bases' && PROTECTED_BASE_FILES.has(entry.name))
        });
      }
    } catch (_) {}
  };

  readCategoryDir(paths.basesDir, 'bases', bases);
  readCategoryDir(paths.accessoriesDir, 'accessories', accessories);

  return { bases, accessories };
}

class ObsWebSocketManager {
  constructor(onStatusChange) {
    this.onStatusChange = onStatusChange;
    this.ws = null;
    this.pending = new Map();
    this.reqCounter = 0;
    this.wsUrl = 'ws://127.0.0.1:4455';
    this.wsPassword = '';
    this.manualDisconnect = false;
    this.status = {
      enabled: false,
      connected: false,
      connecting: false,
      error: null,
      currentScene: '',
      scenes: [],
      obsVersion: '',
      rpcVersion: null
    };
  }

  getStatus() {
    return clone(this.status);
  }

  _updateStatus(patch) {
    this.status = { ...this.status, ...patch };
    if (this.onStatusChange) {
      this.onStatusChange(this.getStatus());
    }
  }

  disconnect() {
    this.manualDisconnect = true;
    for (const [reqId, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('OBS WebSocket disconnected'));
      this.pending.delete(reqId);
    }
    if (this.ws) {
      try { this.ws.close(); } catch (_) {}
      this.ws = null;
    }
    this._updateStatus({
      connected: false,
      connecting: false
    });
  }

  connect(wsUrl, wsPassword, enabled = true) {
    this.disconnect();
    this.manualDisconnect = false;
    this.wsUrl = wsUrl || 'ws://127.0.0.1:4455';
    this.wsPassword = wsPassword || '';

    if (typeof WebSocket === 'undefined') {
      this._updateStatus({
        enabled,
        connected: false,
        connecting: false,
        error: 'WebSocket client not available in this Node runtime'
      });
      return Promise.reject(new Error('WebSocket unavailable'));
    }

    this._updateStatus({
      enabled,
      connected: false,
      connecting: true,
      error: null
    });

    return new Promise((resolve, reject) => {
      let settled = false;
      let ws;
      try {
        ws = new WebSocket(this.wsUrl);
      } catch (err) {
        this._updateStatus({
          connected: false,
          connecting: false,
          error: err.message
        });
        return reject(err);
      }

      this.ws = ws;

      const connectTimeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          this._updateStatus({
            connected: false,
            connecting: false,
            error: 'OBS WebSocket connection timed out'
          });
          try { ws.close(); } catch (_) {}
          reject(new Error('Connection timed out'));
        }
      }, 6000);

      ws.addEventListener('message', async (ev) => {
        let msg;
        try {
          msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString());
        } catch (_) {
          return;
        }

        const op = msg.op;
        const d = msg.d || {};

        // Op 0: Hello
        if (op === 0) {
          const identifyPayload = {
            rpcVersion: d.rpcVersion || 1,
            eventSubscriptions: 13 // General (1) | Scenes (4) | Inputs (8)
          };
          if (d.authentication) {
            if (!this.wsPassword) {
              // Still try empty password in case user left it blank, OBS will reject if invalid
            }
            identifyPayload.authentication = computeObsAuth(
              this.wsPassword,
              d.authentication.salt,
              d.authentication.challenge
            );
          }
          try {
            ws.send(JSON.stringify({ op: 1, d: identifyPayload }));
          } catch (err) {
            clearTimeout(connectTimeout);
            if (!settled) {
              settled = true;
              reject(err);
            }
          }
          return;
        }

        // Op 2: Identified
        if (op === 2) {
          clearTimeout(connectTimeout);
          this._updateStatus({
            connected: true,
            connecting: false,
            error: null,
            rpcVersion: d.negotiatedRpcVersion || 1
          });
          if (!settled) {
            settled = true;
            resolve(this.getStatus());
          }
          // Fetch initial version and scene list
          this.refreshSceneInfo().catch(() => {});
          return;
        }

        // Op 5: Event
        if (op === 5) {
          const eventType = d.eventType;
          const eventData = d.eventData || {};
          if (eventType === 'CurrentProgramSceneChanged') {
            this._updateStatus({ currentScene: eventData.sceneName || '' });
          } else if (eventType === 'SceneListChanged') {
            const scenes = Array.isArray(eventData.scenes)
              ? eventData.scenes.map(s => s.sceneName).reverse()
              : this.status.scenes;
            this._updateStatus({ scenes });
          }
          return;
        }

        // Op 7: RequestResponse
        if (op === 7) {
          const reqId = d.requestId;
          const pending = this.pending.get(reqId);
          if (pending) {
            clearTimeout(pending.timer);
            this.pending.delete(reqId);
            if (d.requestStatus && d.requestStatus.result) {
              pending.resolve(d.responseData || {});
            } else {
              const comment = (d.requestStatus && d.requestStatus.comment) || 'OBS request failed';
              pending.reject(new Error(comment));
            }
          }
        }
      });

      ws.addEventListener('error', () => {
        // Error detail typically follows on close
        if (!this.status.connected) {
          this._updateStatus({ error: 'Failed to connect to OBS WebSocket' });
        }
      });

      ws.addEventListener('close', (ev) => {
        clearTimeout(connectTimeout);
        const wasConnected = this.status.connected;
        for (const [reqId, entry] of this.pending.entries()) {
          clearTimeout(entry.timer);
          entry.reject(new Error('OBS WebSocket closed'));
          this.pending.delete(reqId);
        }
        if (this.ws === ws) {
          this.ws = null;
        }
        let errMsg = this.status.error;
        if (!this.manualDisconnect) {
          if (ev && ev.code === 4009) {
            errMsg = 'OBS WebSocket authentication failed (check password)';
          } else if (!errMsg && !wasConnected) {
            errMsg = 'Could not reach OBS WebSocket (is OBS open and WebSocket server enabled?)';
          }
        }
        this._updateStatus({
          connected: false,
          connecting: false,
          error: this.manualDisconnect ? null : errMsg
        });
        if (!settled) {
          settled = true;
          reject(new Error(errMsg || 'OBS WebSocket closed'));
        }
      });
    });
  }

  sendRequest(requestType, requestData = {}) {
    if (!this.ws || !this.status.connected) {
      return Promise.reject(new Error('OBS WebSocket is not connected'));
    }
    const requestId = `req_${++this.reqCounter}_${Date.now()}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`OBS request "${requestType}" timed out`));
      }, 5000);

      this.pending.set(requestId, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({
          op: 6,
          d: {
            requestType,
            requestId,
            requestData
          }
        }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(err);
      }
    });
  }

  async refreshSceneInfo() {
    try {
      const [ver, sceneResp] = await Promise.all([
        this.sendRequest('GetVersion').catch(() => ({})),
        this.sendRequest('GetSceneList')
      ]);
      const scenes = Array.isArray(sceneResp.scenes)
        ? sceneResp.scenes.map(s => s.sceneName).reverse()
        : [];
      this._updateStatus({
        obsVersion: ver.obsVersion || '',
        currentScene: sceneResp.currentProgramSceneName || '',
        scenes
      });
    } catch (_) {}
  }
}

function createServer(options = {}) {
  const paths = {
    rootDir: options.rootDir || ROOT_DIR,
    publicDir: options.publicDir || PUBLIC_DIR,
    configPath: options.configPath || CONFIG_PATH,
    assetsDir: options.assetsDir || ASSETS_DIR,
    basesDir: options.basesDir || BASES_DIR,
    accessoriesDir: options.accessoriesDir || ACCESSORIES_DIR
  };

  ensureDirectories(paths);

  let config = clone(DEFAULT_CONFIG);
  if (fs.existsSync(paths.configPath)) {
    try {
      const raw = fs.readFileSync(paths.configPath, 'utf8');
      if (raw.trim()) {
        config = deepMergeConfig(JSON.parse(raw));
      }
    } catch (err) {
      console.error('Failed to parse existing config.json, using defaults:', err.message);
      config = clone(DEFAULT_CONFIG);
    }
  } else {
    writeJsonAtomic(paths.configPath, config);
  }

  const sseClients = new Set();
  const sessionSprites = new Map();
  const MAX_SESSION_SPRITES = 500;

  function broadcastSse(eventName, payload) {
    const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(data);
      } catch (_) {
        sseClients.delete(res);
      }
    }
  }

  const obsManager = new ObsWebSocketManager((obsStatus) => {
    broadcastSse('obs-status', obsStatus);
  });

  if (config.obs && config.obs.wsEnabled) {
    obsManager.connect(config.obs.wsUrl, config.obs.wsPassword, true).catch(() => {});
  }

  const keepaliveTimer = setInterval(() => {
    for (const res of sseClients) {
      try {
        res.write(': keepalive\n\n');
      } catch (_) {
        sseClients.delete(res);
      }
    }
  }, 20000);
  if (keepaliveTimer.unref) keepaliveTimer.unref();

  function sendJson(res, statusCode, data) {
    const body = JSON.stringify(data);
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(body);
  }

  function readJsonBody(req, limitBytes = 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on('data', (chunk) => {
        total += chunk.length;
        if (total > limitBytes) {
          reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (!text.trim()) return resolve({});
        try {
          resolve(JSON.parse(text));
        } catch (_) {
          reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
        }
      });
      req.on('error', reject);
    });
  }

  function serveFile(res, filePath) {
    fs.readFile(filePath, (err, content) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache'
      });
      res.end(content);
    });
  }

  function reconcileObsConnection(prevObs, nextObs) {
    if (!nextObs.wsEnabled) {
      obsManager.disconnect();
      obsManager._updateStatus({ enabled: false, error: null });
      return;
    }
    const urlChanged = prevObs.wsUrl !== nextObs.wsUrl;
    const passChanged = prevObs.wsPassword !== nextObs.wsPassword;
    const newlyEnabled = !prevObs.wsEnabled && nextObs.wsEnabled;
    if (newlyEnabled || urlChanged || passChanged) {
      obsManager.connect(nextObs.wsUrl, nextObs.wsPassword, true).catch(() => {});
    }
  }

  const server = http.createServer(async (req, res) => {
    const hostHeader = req.headers.host || '127.0.0.1:3000';
    let urlObj;
    try {
      urlObj = new URL(req.url, `http://${hostHeader}`);
    } catch (_) {
      res.writeHead(400);
      return res.end('Bad Request');
    }

    const pathname = decodeURIComponent(urlObj.pathname);

    // Reject path traversal
    if (pathname.includes('..') || pathname.includes('\0')) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Invalid path');
    }

    try {
      // Routing
      if (req.method === 'GET' && pathname === '/') {
        res.writeHead(302, { Location: '/config' });
        return res.end();
      }

      if (req.method === 'GET' && (pathname === '/config' || pathname === '/config.html')) {
        return serveFile(res, path.join(paths.publicDir, 'config.html'));
      }

      if (req.method === 'GET' && (pathname === '/overlay' || pathname === '/overlay.html' || pathname === '/main.html')) {
        return serveFile(res, path.join(paths.publicDir, 'overlay.html'));
      }

      // API: Config
      if (req.method === 'GET' && pathname === '/api/config') {
        return sendJson(res, 200, config);
      }

      if ((req.method === 'PUT' || req.method === 'POST') && pathname === '/api/config') {
        const body = await readJsonBody(req, 2 * 1024 * 1024);
        const prevObs = clone(config.obs);
        config = deepMergeConfig(body);
        writeJsonAtomic(paths.configPath, config);
        broadcastSse('config-updated', config);
        reconcileObsConnection(prevObs, config.obs);
        return sendJson(res, 200, config);
      }

      if (req.method === 'POST' && pathname === '/api/config/reset') {
        const prevObs = clone(config.obs);
        const keepChannel = config.channelName || DEFAULT_CONFIG.channelName;
        config = deepMergeConfig({ ...clone(DEFAULT_CONFIG), channelName: keepChannel });
        writeJsonAtomic(paths.configPath, config);
        broadcastSse('config-updated', config);
        reconcileObsConnection(prevObs, config.obs);
        return sendJson(res, 200, config);
      }

      // API: Assets
      if (req.method === 'GET' && pathname === '/api/assets') {
        return sendJson(res, 200, scanAssets(paths));
      }

      if (req.method === 'POST' && pathname === '/api/assets/upload') {
        const body = await readJsonBody(req, MAX_UPLOAD_BYTES + 4096);
        const category = body.category === 'accessories' ? 'accessories' : (body.category === 'bases' ? 'bases' : null);
        if (!category) {
          return sendJson(res, 400, { error: 'Invalid asset category' });
        }
        const dataUrl = String(body.dataUrl || '');
        const match = /^data:([a-zA-Z0-9/+.-]+);base64,(.+)$/.exec(dataUrl);
        if (!match) {
          return sendJson(res, 400, { error: 'Expected base64 image data URL' });
        }
        const mime = match[1].toLowerCase();
        const fallbackExt = ALLOWED_MIME_MAP[mime];
        if (!fallbackExt) {
          return sendJson(res, 400, { error: `Unsupported image type: ${mime}` });
        }
        const buffer = Buffer.from(match[2], 'base64');
        if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
          return sendJson(res, 400, { error: 'Image must be between 1 byte and 10 MB' });
        }

        const targetDir = category === 'bases' ? paths.basesDir : paths.accessoriesDir;
        let filename = sanitizeFilename(body.filename, fallbackExt);
        let destPath = path.resolve(targetDir, filename);

        // Ensure strict containment
        if (!destPath.startsWith(path.resolve(targetDir) + path.sep)) {
          return sendJson(res, 400, { error: 'Invalid filename' });
        }

        // Avoid silent overwrite of existing file by appending short suffix if taken
        if (fs.existsSync(destPath)) {
          const parsed = path.parse(filename);
          filename = `${parsed.name}_${Date.now().toString(36)}${parsed.ext}`;
          destPath = path.resolve(targetDir, filename);
        }

        fs.writeFileSync(destPath, buffer);
        const asset = {
          name: filename,
          url: `/assets/${category}/${encodeURIComponent(filename)}`,
          category,
          deletable: true
        };
        broadcastSse('assets-updated', scanAssets(paths));
        return sendJson(res, 200, { asset });
      }

      if (req.method === 'DELETE' && pathname === '/api/assets') {
        const category = urlObj.searchParams.get('category');
        const filename = urlObj.searchParams.get('filename');
        if ((category !== 'bases' && category !== 'accessories') || !filename) {
          return sendJson(res, 400, { error: 'Invalid category or filename' });
        }
        const targetDir = path.resolve(category === 'bases' ? paths.basesDir : paths.accessoriesDir);
        const safeName = path.basename(filename);
        if (category === 'bases' && PROTECTED_BASE_FILES.has(safeName)) {
          return sendJson(res, 400, { error: 'Cannot delete built-in base image' });
        }
        const targetPath = path.resolve(targetDir, safeName);
        if (!targetPath.startsWith(targetDir + path.sep)) {
          return sendJson(res, 400, { error: 'Invalid path' });
        }
        if (!fs.existsSync(targetPath)) {
          return sendJson(res, 404, { error: 'Asset not found' });
        }
        fs.unlinkSync(targetPath);
        broadcastSse('assets-updated', scanAssets(paths));
        return sendJson(res, 200, { ok: true });
      }

      // API: Test & Clear
      if (req.method === 'POST' && pathname === '/api/test/trigger') {
        const body = await readJsonBody(req, 64 * 1024);
        broadcastSse('test-trigger', body);
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/overlay/clear') {
        const body = await readJsonBody(req, 16 * 1024).catch(() => ({}));
        if (!body || body.keepSession !== true) {
          sessionSprites.clear();
          broadcastSse('session-updated', { count: 0, users: [] });
        }
        broadcastSse('clear-sprites', { timestamp: Date.now(), includePersistent: true });
        return sendJson(res, 200, { ok: true, count: sessionSprites.size, users: Array.from(sessionSprites.keys()) });
      }

      // API: Stream Session Persistence
      if (req.method === 'GET' && pathname === '/api/session/sprites') {
        return sendJson(res, 200, { sprites: Array.from(sessionSprites.values()) });
      }

      if (req.method === 'POST' && pathname === '/api/session/sprites') {
        const body = await readJsonBody(req, 64 * 1024);
        const username = String(body.username || '').trim().toLowerCase();
        if (!username) {
          return sendJson(res, 400, { error: 'username is required' });
        }
        const record = {
          username,
          displayName: body.displayName || username,
          tags: isPlainObject(body.tags) ? body.tags : { username },
          forcedRole: body.forcedRole || null,
          message: body.message || '',
          spawnedAt: body.spawnedAt || Date.now()
        };
        if (sessionSprites.has(username)) {
          sessionSprites.delete(username);
        }
        sessionSprites.set(username, record);
        while (sessionSprites.size > MAX_SESSION_SPRITES) {
          const oldestKey = sessionSprites.keys().next().value;
          sessionSprites.delete(oldestKey);
        }
        const usersList = Array.from(sessionSprites.keys());
        broadcastSse('session-updated', { count: sessionSprites.size, users: usersList });
        return sendJson(res, 200, { ok: true, count: sessionSprites.size, users: usersList });
      }

      if (req.method === 'DELETE' && pathname === '/api/session/sprites') {
        const targetUser = (urlObj.searchParams.get('username') || '').trim().toLowerCase();
        if (targetUser) {
          sessionSprites.delete(targetUser);
          const usersList = Array.from(sessionSprites.keys());
          broadcastSse('remove-user', { username: targetUser });
          broadcastSse('session-updated', { count: sessionSprites.size, users: usersList });
          return sendJson(res, 200, { ok: true, count: sessionSprites.size, users: usersList });
        }
        sessionSprites.clear();
        broadcastSse('session-updated', { count: 0, users: [] });
        broadcastSse('clear-sprites', { timestamp: Date.now(), includePersistent: true });
        return sendJson(res, 200, { ok: true, count: 0, users: [] });
      }

      if (req.method === 'POST' && pathname === '/api/session/reset') {
        sessionSprites.clear();
        broadcastSse('session-updated', { count: 0, users: [] });
        broadcastSse('clear-sprites', { timestamp: Date.now(), includePersistent: true });
        return sendJson(res, 200, { ok: true, count: 0, users: [] });
      }

      // API: SSE Stream
      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        res.write(`event: init\ndata: ${JSON.stringify({ config, obsStatus: obsManager.getStatus(), sessionSprites: Array.from(sessionSprites.values()) })}\n\n`);
        sseClients.add(res);
        req.on('close', () => {
          sseClients.delete(res);
        });
        return;
      }

      // API: OBS WebSocket
      if (req.method === 'GET' && pathname === '/api/obs/status') {
        return sendJson(res, 200, obsManager.getStatus());
      }

      if (req.method === 'POST' && pathname === '/api/obs/connect') {
        const body = await readJsonBody(req, 64 * 1024);
        const wsUrl = (body.wsUrl !== undefined ? body.wsUrl : config.obs.wsUrl) || 'ws://127.0.0.1:4455';
        const wsPassword = body.wsPassword !== undefined ? body.wsPassword : config.obs.wsPassword;

        if (body.save !== false) {
          config = deepMergeConfig({
            ...config,
            obs: {
              ...config.obs,
              wsEnabled: true,
              wsUrl,
              wsPassword
            }
          });
          writeJsonAtomic(paths.configPath, config);
          broadcastSse('config-updated', config);
        }

        try {
          const status = await obsManager.connect(wsUrl, wsPassword, true);
          return sendJson(res, 200, status);
        } catch (err) {
          return sendJson(res, 502, { error: err.message, status: obsManager.getStatus() });
        }
      }

      if (req.method === 'POST' && pathname === '/api/obs/disconnect') {
        obsManager.disconnect();
        if (config.obs.wsEnabled) {
          config = deepMergeConfig({
            ...config,
            obs: { ...config.obs, wsEnabled: false }
          });
          writeJsonAtomic(paths.configPath, config);
          broadcastSse('config-updated', config);
        }
        obsManager._updateStatus({ enabled: false, error: null });
        return sendJson(res, 200, obsManager.getStatus());
      }

      if (req.method === 'POST' && pathname === '/api/obs/add-source') {
        const body = await readJsonBody(req, 64 * 1024);
        const obsStatus = obsManager.getStatus();
        if (!obsStatus.connected) {
          return sendJson(res, 400, { error: 'Not connected to OBS WebSocket' });
        }
        const sceneName = body.sceneName || obsStatus.currentScene;
        if (!sceneName) {
          return sendJson(res, 400, { error: 'No target OBS scene available' });
        }
        const sourceName = body.sourceName || config.obs.sourceName || "Icebirb's Chat Mascots";
        const overlayUrl = body.overlayUrl || `http://${hostHeader}/overlay`;

        try {
          await obsManager.sendRequest('CreateInput', {
            sceneName,
            inputName: sourceName,
            inputKind: 'browser_source',
            inputSettings: {
              url: overlayUrl,
              width: 1920,
              height: 1080,
              fps: 60,
              fps_custom: true,
              css: 'body { background-color: rgba(0, 0, 0, 0); margin: 0px auto; overflow: hidden; }',
              shutdown: false,
              restart_when_active: false
            },
            sceneItemEnabled: true
          });
          return sendJson(res, 200, { ok: true, sceneName, sourceName, overlayUrl });
        } catch (err) {
          return sendJson(res, 502, { error: err.message });
        }
      }

      if (req.method === 'POST' && pathname === '/api/obs/refresh-source') {
        const body = await readJsonBody(req, 64 * 1024);
        const obsStatus = obsManager.getStatus();
        if (!obsStatus.connected) {
          return sendJson(res, 400, { error: 'Not connected to OBS WebSocket' });
        }
        const sourceName = body.sourceName || config.obs.sourceName || "Icebirb's Chat Mascots";
        try {
          await obsManager.sendRequest('PressInputPropertiesButton', {
            inputName: sourceName,
            propertyName: 'refreshnocache'
          });
          return sendJson(res, 200, { ok: true, sourceName });
        } catch (err) {
          return sendJson(res, 502, { error: err.message });
        }
      }

      // Static files
      if (req.method === 'GET') {
        if (pathname === '/logo.svg') {
          return serveFile(res, path.join(paths.publicDir, 'logo.svg'));
        }
        if (pathname === '/logo.ico' || pathname === '/favicon.ico') {
          const icoFile = path.join(paths.publicDir, 'logo.ico');
          return serveFile(res, fs.existsSync(icoFile) ? icoFile : path.join(paths.publicDir, 'logo.svg'));
        }

        if (pathname.startsWith('/js/')) {
          const rel = pathname.slice('/js/'.length);
          const jsRoot = path.resolve(paths.publicDir, 'js');
          const resolved = path.resolve(jsRoot, rel);
          if (resolved.startsWith(jsRoot + path.sep) && resolved.endsWith('.js')) {
            return serveFile(res, resolved);
          }
        }

        if (pathname.startsWith('/css/')) {
          const rel = pathname.slice('/css/'.length);
          const cssRoot = path.resolve(paths.publicDir, 'css');
          const resolved = path.resolve(cssRoot, rel);
          if (resolved.startsWith(cssRoot + path.sep) && resolved.endsWith('.css')) {
            return serveFile(res, resolved);
          }
        }

        if (pathname.startsWith('/vendor/')) {
          const rel = pathname.slice('/vendor/'.length);
          const vendorRoot = path.resolve(paths.publicDir, 'vendor');
          const resolved = path.resolve(vendorRoot, rel);
          if (resolved.startsWith(vendorRoot + path.sep) && resolved.endsWith('.js')) {
            return serveFile(res, resolved);
          }
        }

        if (pathname.startsWith('/assets/bases/') || pathname.startsWith('/assets/accessories/')) {
          const isBases = pathname.startsWith('/assets/bases/');
          const baseDir = path.resolve(isBases ? paths.basesDir : paths.accessoriesDir);
          const fileName = pathname.slice((isBases ? '/assets/bases/' : '/assets/accessories/').length);
          const resolved = path.resolve(baseDir, fileName);
          const ext = path.extname(resolved).toLowerCase();
          if (resolved.startsWith(baseDir + path.sep) && ALLOWED_IMAGE_EXTS.has(ext)) {
            return serveFile(res, resolved);
          }
        }

        // Legacy root-level images fallback (e.g., /ghost_ice.png -> assets/bases/ghost_ice.png)
        if (!pathname.slice(1).includes('/')) {
          const ext = path.extname(pathname).toLowerCase();
          if (ALLOWED_IMAGE_EXTS.has(ext)) {
            const rootCandidate = path.resolve(paths.rootDir, pathname.slice(1));
            if (rootCandidate.startsWith(path.resolve(paths.rootDir) + path.sep) && fs.existsSync(rootCandidate)) {
              return serveFile(res, rootCandidate);
            }
            const basesDirResolved = path.resolve(paths.basesDir);
            const basesCandidate = path.resolve(basesDirResolved, pathname.slice(1));
            if (basesCandidate.startsWith(basesDirResolved + path.sep) && fs.existsSync(basesCandidate)) {
              return serveFile(res, basesCandidate);
            }
          }
        }
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (err) {
      const code = err.statusCode || 500;
      sendJson(res, code, { error: err.message || 'Internal server error' });
    }
  });

  const origClose = server.close.bind(server);
  server.close = (cb) => {
    clearInterval(keepaliveTimer);
    obsManager.disconnect();
    for (const res of sseClients) {
      try { res.end(); } catch (_) {}
    }
    sseClients.clear();
    return origClose(cb);
  };

  return {
    server,
    getConfig: () => clone(config),
    obsManager
  };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const { server } = createServer();
  server.listen(port, '127.0.0.1', () => {
    console.log('');
    console.log("=== Icebirb's Chat Mascots Server ===");
    console.log(`Config Dashboard : http://localhost:${port}/config`);
    console.log(`OBS Browser Source: http://localhost:${port}/overlay`);
    console.log('Press Ctrl+C to stop.');
    console.log('');
  });
}

module.exports = {
  createServer,
  DEFAULT_CONFIG,
  deepMergeConfig,
  computeObsAuth,
  normalizeUserEntry
};
