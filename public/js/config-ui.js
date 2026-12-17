(function () {
  'use strict';

  const ROLE_LABELS = {
    broadcaster: 'Broadcaster',
    mod: 'Moderator',
    vip: 'VIP',
    founder: 'Founder',
    sub3: 'Subscriber Tier 3',
    sub2: 'Subscriber Tier 2',
    sub1: 'Subscriber Tier 1',
    sub: 'Subscriber (Generic)',
    artist: 'Artist',
    everyone: 'Everyone'
  };

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function makeMovementDefault() {
    return {
      mode: 'loop',
      spawnAnchor: 'bottom-random',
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
        edgeBehavior: 'wrap',
        autoFlip: true,
        bobAmplitude: 6,
        bobFrequency: 1.5
      },
      loop: {
        pattern: 'horizontal',
        speed: 0.15,
        amplitudeX: 140,
        amplitudeY: 30,
        epicenterX: 50,
        epicenterY: 50,
        autoFlip: true
      },
      rotation: {
        mode: 'none',
        speed: 40,
        rockAngle: 8
      }
    };
  }

  let config = null;
  let assets = { bases: [], accessories: [] };
  let obsStatus = { connected: false, connecting: false, currentScene: '', scenes: [], error: null };
  let dirty = false;
  let previewTarget = { type: 'default', key: null }; // { type: 'default'|'role'|'user', key }
  let expandedRole = 'broadcaster';
  let expandedUser = null;
  let accModalCallback = null;
  let previewStage = null;
  let previewTimer = null;
  let previewStillMode = false;
  const DEFAULT_STILL_ZOOM_PCT = 250;
  const MIN_STILL_ZOOM_PCT = 50;
  const MAX_STILL_ZOOM_PCT = 800;
  let stillZoomPct = DEFAULT_STILL_ZOOM_PCT;
  let stillPanX = 0;
  let stillPanY = 0;
  let sessionSpriteCount = 0;
  let sessionSpriteUsers = [];
  let movementTarget = { scope: 'default', roleKey: 'broadcaster', userKey: '' };
  const staticRanges = {};

  function makeDefaultUserRule() {
    return {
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
  }

  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove('show'), 2800);
  }

  function markDirty(val = true) {
    dirty = val;
    const dot = $('unsavedDot');
    if (dot) dot.classList.toggle('visible', dirty);
  }

  async function apiJson(url, options = {}) {
    const resp = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || `Request failed (${resp.status})`);
    }
    return data;
  }

  // ---- Reusable UI Builders ----

  function createField(labelText, inputEl, readoutEl) {
    const wrap = document.createElement('div');
    wrap.className = 'field';
    const lbl = document.createElement(readoutEl ? 'div' : 'label');
    if (readoutEl) lbl.className = 'field-label';
    const span = document.createElement('span');
    span.textContent = labelText;
    lbl.appendChild(span);
    if (readoutEl) lbl.appendChild(readoutEl);
    wrap.appendChild(lbl);
    wrap.appendChild(inputEl);
    return wrap;
  }

  function createSelect(options, value, onChange) {
    const sel = document.createElement('select');
    for (const opt of options) {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (opt.value === value) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener('change', () => onChange(sel.value));
    return sel;
  }

  function formatCleanNumber(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return 0;
    return Number(num.toFixed(4));
  }

  function bindRangeAndNumber(rangeInput, numInput, min, max, initialValue, onValue) {
    let lastValid = formatCleanNumber(initialValue);
    rangeInput.value = String(lastValid);
    numInput.value = String(lastValid);

    rangeInput.addEventListener('input', () => {
      const num = formatCleanNumber(rangeInput.value);
      lastValid = num;
      numInput.value = String(num);
      onValue(num);
    });

    numInput.addEventListener('input', () => {
      const raw = numInput.value.trim();
      if (raw === '' || raw === '-' || raw === '.' || raw === '-.') return;
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) return;
      if (parsed >= min && parsed <= max) {
        const clean = formatCleanNumber(parsed);
        lastValid = clean;
        rangeInput.value = String(clean);
        onValue(clean);
      }
    });

    const commitTypedValue = () => {
      const raw = numInput.value.trim();
      let parsed = raw === '' ? lastValid : Number(raw);
      if (!Number.isFinite(parsed)) {
        parsed = lastValid;
      }
      const clamped = formatCleanNumber(Math.min(max, Math.max(min, parsed)));
      lastValid = clamped;
      numInput.value = String(clamped);
      rangeInput.value = String(clamped);
      onValue(clamped);
    };

    numInput.addEventListener('change', commitTypedValue);
    numInput.addEventListener('blur', commitTypedValue);
    numInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitTypedValue();
        numInput.blur();
      }
    });

    return {
      setValue(nextVal) {
        const clean = formatCleanNumber(nextVal);
        lastValid = clean;
        rangeInput.value = String(clean);
        if (typeof document === 'undefined' || document.activeElement !== numInput) {
          numInput.value = String(clean);
        }
      }
    };
  }

  function createRange(min, max, step, value, unit, onInput) {
    const readout = document.createElement('span');
    readout.className = 'range-value-box';

    const numInput = document.createElement('input');
    numInput.type = 'number';
    numInput.className = 'range-num-input';
    numInput.min = String(min);
    numInput.max = String(max);
    numInput.step = Number.isInteger(Number(step)) ? '1' : '0.01';
    readout.appendChild(numInput);

    const cleanUnit = String(unit || '').trim();
    if (cleanUnit) {
      const unitSpan = document.createElement('span');
      unitSpan.className = 'range-unit';
      unitSpan.textContent = cleanUnit;
      readout.appendChild(unitSpan);
    }

    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);

    bindRangeAndNumber(input, numInput, Number(min), Number(max), value, onInput);

    return { input, readout, numInput };
  }

  function createCheckbox(labelText, checked, onChange) {
    const lbl = document.createElement('label');
    lbl.className = 'check-row';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = Boolean(checked);
    cb.addEventListener('change', () => onChange(cb.checked));
    lbl.appendChild(cb);
    const txt = document.createElement('span');
    txt.textContent = labelText;
    lbl.appendChild(txt);
    return lbl;
  }

  function createDurationOverrideControl(entity, onUpdate) {
    const wrap = document.createElement('div');
    wrap.className = 'field';
    const lbl = document.createElement('label');
    lbl.textContent = 'Duration Override';
    wrap.appendChild(lbl);

    const currentMode = entity.durationModeOverride
      ? entity.durationModeOverride
      : (entity.durationOverrideMs === 0
        ? 'persistent'
        : (entity.durationOverrideMs !== null && entity.durationOverrideMs !== undefined ? 'timed' : 'inherit'));

    const sel = createSelect([
      { value: 'inherit', label: 'Inherit Global' },
      { value: 'timed', label: 'Timed (custom ms)' },
      { value: 'inactivity', label: 'Inactivity (custom ms)' },
      { value: 'persistent', label: 'Persistent for Stream' }
    ], currentMode, (val) => {
      if (val === 'inherit') {
        entity.durationModeOverride = null;
        entity.durationOverrideMs = null;
        msInput.style.display = 'none';
      } else if (val === 'persistent') {
        entity.durationModeOverride = 'persistent';
        entity.durationOverrideMs = null;
        msInput.style.display = 'none';
      } else {
        entity.durationModeOverride = val;
        if (!entity.durationOverrideMs || entity.durationOverrideMs <= 0) {
          entity.durationOverrideMs = val === 'inactivity' ? 300000 : 15000;
        }
        msInput.value = entity.durationOverrideMs;
        msInput.placeholder = val === 'inactivity' ? 'Inactivity timeout in ms (e.g. 300000)' : 'Duration in ms (e.g. 15000)';
        msInput.style.display = 'block';
      }
      onUpdate();
    });

    const msInput = document.createElement('input');
    msInput.type = 'number';
    msInput.min = '500';
    msInput.step = '500';
    msInput.placeholder = currentMode === 'inactivity' ? 'Inactivity timeout in ms (e.g. 300000)' : 'Duration in ms (e.g. 15000)';
    msInput.value = entity.durationOverrideMs || (currentMode === 'inactivity' ? 300000 : 15000);
    msInput.style.marginTop = '6px';
    msInput.style.display = (currentMode === 'timed' || currentMode === 'inactivity') ? 'block' : 'none';
    msInput.addEventListener('input', () => {
      entity.durationOverrideMs = Math.max(500, Number(msInput.value) || 15000);
      onUpdate();
    });

    wrap.appendChild(sel);
    wrap.appendChild(msInput);
    return wrap;
  }

  function createNametagOverrideControl(entity, isUser, onUpdate) {
    const details = document.createElement('div');
    details.style.cssText = 'margin-top:12px; padding:10px; border:1px solid var(--border); border-radius:8px; background:var(--surface-2);';

    const title = document.createElement('div');
    title.className = 'field-label';
    title.style.marginBottom = '8px';
    title.textContent = 'Username (Nametag) Override';
    details.appendChild(title);

    const grid = document.createElement('div');
    grid.className = isUser ? 'grid-2' : 'grid-2';

    const visSel = createSelect([
      { value: 'inherit', label: 'Inherit Global' },
      { value: 'show', label: 'Always Show Username' },
      { value: 'hide', label: 'Disable & Remove Username' }
    ], entity.nametagOverride || 'inherit', (val) => {
      entity.nametagOverride = val === 'inherit' ? null : val;
      onUpdate();
    });
    grid.appendChild(createField('Username Visibility', visSel));

    const posSel = createSelect([
      { value: '', label: 'Inherit Global Position' },
      { value: 'bottom', label: 'Bottom Center' },
      { value: 'top', label: 'Top Center' },
      { value: 'left', label: 'Left' },
      { value: 'right', label: 'Right' },
      { value: 'center', label: 'Center (Over Sprite)' },
      { value: 'top-left', label: 'Top Left' },
      { value: 'top-right', label: 'Top Right' },
      { value: 'bottom-left', label: 'Bottom Left' },
      { value: 'bottom-right', label: 'Bottom Right' }
    ], entity.nametagPosition || '', (val) => {
      entity.nametagPosition = val;
      onUpdate();
    });
    grid.appendChild(createField('Username Position', posSel));

    const oxInput = document.createElement('input');
    oxInput.type = 'number';
    oxInput.placeholder = 'Inherit (px)';
    oxInput.value = entity.nametagOffsetX !== null && entity.nametagOffsetX !== undefined ? entity.nametagOffsetX : '';
    oxInput.addEventListener('input', () => {
      entity.nametagOffsetX = oxInput.value !== '' ? Number(oxInput.value) : null;
      onUpdate();
    });
    grid.appendChild(createField('Offset X (px)', oxInput));

    const oyInput = document.createElement('input');
    oyInput.type = 'number';
    oyInput.placeholder = 'Inherit (px)';
    oyInput.value = entity.nametagOffsetY !== null && entity.nametagOffsetY !== undefined ? entity.nametagOffsetY : '';
    oyInput.addEventListener('input', () => {
      entity.nametagOffsetY = oyInput.value !== '' ? Number(oyInput.value) : null;
      onUpdate();
    });
    grid.appendChild(createField('Offset Y (px)', oyInput));

    if (isUser) {
      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.placeholder = 'Leave blank to use Twitch display name';
      nameInput.value = entity.customDisplayName || '';
      nameInput.addEventListener('input', () => {
        entity.customDisplayName = nameInput.value;
        onUpdate();
      });
      grid.appendChild(createField('Custom Username Text', nameInput));
    }

    details.appendChild(grid);
    return details;
  }

  function updateSessionBadge(count, users) {
    sessionSpriteCount = Number(count) || 0;
    if (Array.isArray(users)) {
      sessionSpriteUsers = users;
    } else if (sessionSpriteCount === 0) {
      sessionSpriteUsers = [];
    }
    const badge = $('sessionCountBadge');
    if (badge) {
      badge.textContent = `${sessionSpriteCount} active`;
      badge.className = sessionSpriteCount > 0 ? 'badge ok' : 'badge';
    }
    const listEl = $('sessionUsersList');
    if (listEl) {
      listEl.innerHTML = '';
      for (const uname of sessionSpriteUsers) {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'small';
        pill.title = `Remove ${uname} from overlay & stream session`;
        pill.textContent = `${uname} ×`;
        pill.addEventListener('click', async () => {
          try {
            const resp = await apiJson(`/api/session/sprites?username=${encodeURIComponent(uname)}`, {
              method: 'DELETE'
            });
            updateSessionBadge(resp.count || 0, resp.users || []);
            showToast(`Removed ${uname} from stream overlay`);
          } catch (err) {
            showToast(err.message);
          }
        });
        listEl.appendChild(pill);
      }
    }
  }

  function updateDurationModeUi() {
    if (!config) return;
    const mode = config.overlay.durationMode || 'inactivity';
    const isPersistent = mode === 'persistent';
    const isInactivity = mode === 'inactivity';
    const msInput = $('displayDurationMs');
    const lbl = $('displayDurationLabel');
    const pHint = $('durationPersistentHint');
    const iHint = $('durationInactivityHint');
    if (msInput) msInput.disabled = isPersistent;
    if (lbl) lbl.textContent = isInactivity ? 'Inactivity Timeout (ms)' : 'Display Duration (ms)';
    if (pHint) pHint.style.display = isPersistent ? 'block' : 'none';
    if (iHint) iHint.style.display = isInactivity ? 'block' : 'none';
  }

  function updateNametagControlsUi() {
    if (!config) return;
    const wrap = $('nametagControlsWrap');
    if (wrap) {
      const enabled = config.overlay.showNametag !== false;
      wrap.style.opacity = enabled ? '1' : '0.45';
    }
  }

  function renderMovementTab() {
    if (!config) return;
    const scopeSel = $('movementTargetScope');
    const roleWrap = $('movementRolePickerWrap');
    const userWrap = $('movementUserPickerWrap');
    const roleSel = $('movementTargetRole');
    const userSel = $('movementTargetUser');
    const overrideWrap = $('movementOverrideWrap');
    const overrideCb = $('movementOverrideToggle');
    const overrideLbl = $('movementOverrideLabel');
    const container = $('defaultMovementContainer');
    if (!scopeSel || !container) return;

    scopeSel.value = movementTarget.scope;
    roleWrap.style.display = movementTarget.scope === 'role' ? 'flex' : 'none';
    userWrap.style.display = movementTarget.scope === 'user' ? 'flex' : 'none';

    // Populate role options
    roleSel.innerHTML = '';
    const order = config.roles.priorityOrder || Object.keys(ROLE_LABELS);
    for (const rKey of order) {
      const rItem = config.roles.items[rKey];
      const opt = document.createElement('option');
      opt.value = rKey;
      opt.textContent = (rItem && rItem.label) || ROLE_LABELS[rKey] || rKey;
      if (rKey === movementTarget.roleKey) opt.selected = true;
      roleSel.appendChild(opt);
    }

    // Populate user options
    const userKeys = Object.keys(config.users || {}).sort();
    userSel.innerHTML = '';
    if (userKeys.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '(No specific users yet — add one below)';
      userSel.appendChild(opt);
      movementTarget.userKey = '';
    } else {
      if (!movementTarget.userKey || !config.users[movementTarget.userKey]) {
        movementTarget.userKey = userKeys[0];
      }
      for (const uk of userKeys) {
        const opt = document.createElement('option');
        opt.value = uk;
        opt.textContent = uk;
        if (uk === movementTarget.userKey) opt.selected = true;
        userSel.appendChild(opt);
      }
    }

    if (movementTarget.scope === 'default') {
      overrideWrap.style.display = 'none';
      previewTarget = { type: 'default', key: null };
      renderMovementEditor(container, config.defaults.movement, () => {
        markDirty();
        updatePreview();
      });
    } else if (movementTarget.scope === 'role') {
      const roleObj = config.roles.items[movementTarget.roleKey];
      overrideWrap.style.display = 'block';
      overrideCb.checked = Boolean(roleObj && roleObj.overrideMovement);
      overrideLbl.textContent = `Use specific independent movement for ${(roleObj && roleObj.label) || movementTarget.roleKey}`;
      previewTarget = { type: 'role', key: movementTarget.roleKey };

      if (roleObj && roleObj.overrideMovement) {
        if (!roleObj.movement) roleObj.movement = clone(config.defaults.movement || makeMovementDefault());
        renderMovementEditor(container, roleObj.movement, () => {
          markDirty();
          updatePreview();
        });
      } else {
        container.innerHTML = '';
        const note = document.createElement('p');
        note.className = 'muted';
        note.textContent = 'Currently inheriting Global Default movement. Check the box above to give this Twitch role its own independent movement.';
        container.appendChild(note);
      }
    } else if (movementTarget.scope === 'user') {
      const uname = movementTarget.userKey;
      const userObj = uname ? config.users[uname] : null;
      previewTarget = uname ? { type: 'user', key: uname } : { type: 'default', key: null };

      if (!userObj) {
        overrideWrap.style.display = 'none';
        container.innerHTML = '';
        const note = document.createElement('p');
        note.className = 'muted';
        note.textContent = 'Add a Twitch username above to configure independent movement for that user.';
        container.appendChild(note);
      } else {
        overrideWrap.style.display = 'block';
        overrideCb.checked = Boolean(userObj.overrideMovement);
        overrideLbl.textContent = `Use independent custom movement for "${uname}"`;

        if (userObj.overrideMovement) {
          if (!userObj.movement) userObj.movement = clone(config.defaults.movement || makeMovementDefault());
          renderMovementEditor(container, userObj.movement, () => {
            markDirty();
            updatePreview();
          });
        } else {
          container.innerHTML = '';
          const note = document.createElement('p');
          note.className = 'muted';
          note.textContent = `"${uname}" currently inherits role/default movement. Check the box above to assign independent user movement.`;
          container.appendChild(note);
        }
      }
    }
  }

  function renderMovementEditor(container, movementObj, onChange) {
    container.innerHTML = '';
    const mov = movementObj;
    if (!mov.directional) mov.directional = makeMovementDefault().directional;
    if (!mov.loop) mov.loop = makeMovementDefault().loop;
    if (!mov.rotation) mov.rotation = makeMovementDefault().rotation;

    const topGrid = document.createElement('div');
    topGrid.className = 'grid-2';

    const modeSel = createSelect([
      { value: 'static', label: 'Static (Stay in Place)' },
      { value: 'directional', label: 'Directional Travel' },
      { value: 'loop', label: 'Looping Pattern' }
    ], mov.mode || 'loop', (val) => {
      mov.mode = val;
      renderMovementEditor(container, mov, onChange);
      onChange();
    });
    topGrid.appendChild(createField('Movement Mode', modeSel));

    const anchorSel = createSelect([
      { value: 'bottom-random', label: 'Bottom Random X' },
      { value: 'center', label: 'Center' },
      { value: 'top', label: 'Top Center' },
      { value: 'bottom', label: 'Bottom Center' },
      { value: 'left', label: 'Left Middle' },
      { value: 'right', label: 'Right Middle' },
      { value: 'random', label: 'Random Anywhere' },
      { value: 'custom', label: 'Custom X / Y %' }
    ], mov.spawnAnchor || 'bottom-random', (val) => {
      mov.spawnAnchor = val;
      renderMovementEditor(container, mov, onChange);
      onChange();
    });
    topGrid.appendChild(createField('Spawn Position', anchorSel));
    container.appendChild(topGrid);

    if (mov.spawnAnchor === 'custom') {
      const customGrid = document.createElement('div');
      customGrid.className = 'grid-2';
      const sx = createRange(0, 100, 1, mov.spawnX ?? 50, '%', (v) => { mov.spawnX = v; onChange(); });
      const sy = createRange(0, 100, 1, mov.spawnY ?? 88, '%', (v) => { mov.spawnY = v; onChange(); });
      customGrid.appendChild(createField('Spawn X %', sx.input, sx.readout));
      customGrid.appendChild(createField('Spawn Y %', sy.input, sy.readout));
      container.appendChild(customGrid);
    }

    // Position Offset (applies to all movement modes: static, directional, loop)
    const offsetGrid = document.createElement('div');
    offsetGrid.className = 'grid-2';
    const oxRange = createRange(-960, 960, 10, mov.offsetX ?? 0, ' px', (v) => {
      mov.offsetX = v;
      onChange();
    });
    const oyRange = createRange(-540, 540, 10, mov.offsetY ?? 0, ' px', (v) => {
      mov.offsetY = v;
      onChange();
    });
    offsetGrid.appendChild(createField('Position Offset X', oxRange.input, oxRange.readout));
    offsetGrid.appendChild(createField('Position Offset Y', oyRange.input, oyRange.readout));
    container.appendChild(offsetGrid);

    const resetOffRow = document.createElement('div');
    resetOffRow.style.cssText = 'display:flex; justify-content:flex-end; margin:-4px 0 8px;';
    const resetOffBtn = document.createElement('button');
    resetOffBtn.type = 'button';
    resetOffBtn.className = 'small';
    resetOffBtn.textContent = 'Reset Position Offset';
    resetOffBtn.addEventListener('click', () => {
      mov.offsetX = 0;
      mov.offsetY = 0;
      renderMovementEditor(container, mov, onChange);
      onChange();
    });
    resetOffRow.appendChild(resetOffBtn);
    container.appendChild(resetOffRow);

    if (mov.mode === 'directional') {
      const dirGrid = document.createElement('div');
      dirGrid.className = 'grid-2';

      const dirSel = createSelect([
        { value: 'left-to-right', label: 'Left → Right' },
        { value: 'right-to-left', label: 'Right → Left' },
        { value: 'top-to-bottom', label: 'Top → Bottom' },
        { value: 'bottom-to-top', label: 'Bottom → Top' },
        { value: 'diagonal-tl-br', label: 'Diagonal ↘ (TL to BR)' },
        { value: 'diagonal-tr-bl', label: 'Diagonal ↙ (TR to BL)' },
        { value: 'diagonal-bl-tr', label: 'Diagonal ↗ (BL to TR)' },
        { value: 'diagonal-br-tl', label: 'Diagonal ↖ (BR to TL)' },
        { value: 'custom-angle', label: 'Custom Angle (°)' }
      ], mov.directional.direction || 'left-to-right', (val) => {
        mov.directional.direction = val;
        renderMovementEditor(container, mov, onChange);
        onChange();
      });
      dirGrid.appendChild(createField('Direction', dirSel));

      const edgeSel = createSelect([
        { value: 'despawn', label: 'Exit & Despawn' },
        { value: 'wrap', label: 'Wrap Around Edges' },
        { value: 'bounce', label: 'Bounce Off Edges' }
      ], mov.directional.edgeBehavior || 'wrap', (val) => {
        mov.directional.edgeBehavior = val;
        onChange();
      });
      dirGrid.appendChild(createField('Screen Edge Behavior', edgeSel));

      if (mov.directional.direction === 'custom-angle') {
        const ang = createRange(0, 359, 5, mov.directional.angle ?? 0, '°', (v) => { mov.directional.angle = v; onChange(); });
        dirGrid.appendChild(createField('Custom Angle', ang.input, ang.readout));
      }

      const spd = createRange(20, 800, 10, mov.directional.speed ?? 110, ' px/s', (v) => { mov.directional.speed = v; onChange(); });
      dirGrid.appendChild(createField('Travel Speed', spd.input, spd.readout));

      const bobAmp = createRange(0, 80, 2, mov.directional.bobAmplitude ?? 6, ' px', (v) => { mov.directional.bobAmplitude = v; onChange(); });
      dirGrid.appendChild(createField('Walk Bob Amplitude', bobAmp.input, bobAmp.readout));

      const bobFreq = createRange(0, 6, 0.25, mov.directional.bobFrequency ?? 1.5, ' Hz', (v) => { mov.directional.bobFrequency = v; onChange(); });
      dirGrid.appendChild(createField('Walk Bob Frequency', bobFreq.input, bobFreq.readout));

      container.appendChild(dirGrid);
      container.appendChild(createCheckbox('Auto-flip sprite to face horizontal direction', mov.directional.autoFlip !== false, (v) => {
        mov.directional.autoFlip = v;
        onChange();
      }));
    }

    if (mov.mode === 'loop') {
      const loopGrid = document.createElement('div');
      loopGrid.className = 'grid-2';

      const patSel = createSelect([
        { value: 'horizontal', label: 'Left ↔ Right Sway' },
        { value: 'vertical', label: 'Up ↕ Down Float' },
        { value: 'circle-cw', label: 'Circle Orbit (Clockwise)' },
        { value: 'circle-ccw', label: 'Circle Orbit (Counter-Clockwise)' },
        { value: 'figure-eight', label: 'Figure-Eight (∞)' },
        { value: 'bounce', label: 'Hopping Bounce Loop' },
        { value: 'patrol-box', label: 'Rectangular Box Patrol' },
        { value: 'wander', label: 'Smooth Random Wander' }
      ], mov.loop.pattern || 'horizontal', (val) => {
        mov.loop.pattern = val;
        renderMovementEditor(container, mov, onChange);
        onChange();
      });
      loopGrid.appendChild(createField('Looping Pattern', patSel));

      const spd = createRange(0.05, 2.5, 0.05, mov.loop.speed ?? 0.15, ' cyc/s', (v) => { mov.loop.speed = v; onChange(); });
      loopGrid.appendChild(createField('Loop Speed', spd.input, spd.readout));

      const ax = createRange(0, 600, 10, mov.loop.amplitudeX ?? 140, ' px', (v) => { mov.loop.amplitudeX = v; onChange(); });
      loopGrid.appendChild(createField('Horizontal Radius / Span', ax.input, ax.readout));

      const ay = createRange(0, 400, 10, mov.loop.amplitudeY ?? 30, ' px', (v) => { mov.loop.amplitudeY = v; onChange(); });
      loopGrid.appendChild(createField('Vertical Radius / Span', ay.input, ay.readout));

      const isEpicenter = ['circle-cw', 'circle-ccw', 'figure-eight'].includes(mov.loop.pattern);
      if (isEpicenter) {
        const ex = createRange(0, 100, 1, mov.loop.epicenterX ?? 50, '%', (v) => { mov.loop.epicenterX = v; onChange(); });
        const ey = createRange(0, 100, 1, mov.loop.epicenterY ?? 50, '%', (v) => { mov.loop.epicenterY = v; onChange(); });
        loopGrid.appendChild(createField('Shared Epicenter X %', ex.input, ex.readout));
        loopGrid.appendChild(createField('Shared Epicenter Y %', ey.input, ey.readout));
      }

      container.appendChild(loopGrid);
      container.appendChild(createCheckbox('Auto-flip sprite to face horizontal movement', mov.loop.autoFlip !== false, (v) => {
        mov.loop.autoFlip = v;
        onChange();
      }));
    }

    // Self-rotation controls (available in all modes)
    const rotGrid = document.createElement('div');
    rotGrid.className = 'grid-3';
    rotGrid.style.marginTop = '8px';

    const rotSel = createSelect([
      { value: 'none', label: 'No Self-Rotation' },
      { value: 'spin-cw', label: 'Spin Clockwise' },
      { value: 'spin-ccw', label: 'Spin Counter-Clockwise' },
      { value: 'rock', label: 'Gentle Tilt / Rock' },
      { value: 'face-direction', label: 'Rotate Toward Velocity' }
    ], mov.rotation.mode || 'none', (val) => {
      mov.rotation.mode = val;
      renderMovementEditor(container, mov, onChange);
      onChange();
    });
    rotGrid.appendChild(createField('Self-Rotation', rotSel));

    if (mov.rotation.mode === 'spin-cw' || mov.rotation.mode === 'spin-ccw' || mov.rotation.mode === 'rock') {
      const rSpd = createRange(10, 360, 10, mov.rotation.speed ?? 40, ' °/s', (v) => { mov.rotation.speed = v; onChange(); });
      rotGrid.appendChild(createField('Rotation Speed', rSpd.input, rSpd.readout));
    }

    if (mov.rotation.mode === 'rock') {
      const rAng = createRange(2, 60, 1, mov.rotation.rockAngle ?? 8, '°', (v) => { mov.rotation.rockAngle = v; onChange(); });
      rotGrid.appendChild(createField('Rock Max Angle', rAng.input, rAng.readout));
    }

    container.appendChild(rotGrid);

    // Independent multi-user motion controls
    const indWrap = document.createElement('div');
    indWrap.style.cssText = 'margin-top:10px; padding-top:10px; border-top:1px solid var(--border);';
    indWrap.appendChild(createCheckbox('Independent starting phase & wander path per user (prevents sprites moving in sync)', mov.independentPhase !== false, (v) => {
      mov.independentPhase = v;
      onChange();
    }));
    const varRange = createRange(0, 50, 5, mov.speedVariance ?? 20, '%', (v) => {
      mov.speedVariance = v;
      onChange();
    });
    indWrap.appendChild(createField('Per-User Speed Variation', varRange.input, varRange.readout));
    container.appendChild(indWrap);
  }

  function renderAccessoryStack(container, list, onChange) {
    container.innerHTML = '';
    if (!Array.isArray(list) || list.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No accessories layered yet. Click "+ Add Accessory" to attach one.';
      container.appendChild(empty);
      return;
    }

    list.forEach((acc, idx) => {
      const item = document.createElement('div');
      item.className = 'acc-item';

      const header = document.createElement('div');
      header.className = 'acc-header';

      const title = document.createElement('div');
      title.className = 'acc-title';
      const thumb = document.createElement('img');
      thumb.src = acc.src;
      thumb.alt = '';
      const nameSpan = document.createElement('span');
      nameSpan.textContent = decodeURIComponent((acc.src || '').split('/').pop() || 'accessory');
      title.appendChild(thumb);
      title.appendChild(nameSpan);

      const btns = document.createElement('div');
      btns.style.display = 'flex';
      btns.style.gap = '4px';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'small';
      upBtn.textContent = '↑';
      upBtn.disabled = idx === 0;
      upBtn.title = 'Move Layer Down';
      upBtn.addEventListener('click', () => {
        [list[idx - 1], list[idx]] = [list[idx], list[idx - 1]];
        renderAccessoryStack(container, list, onChange);
        onChange();
      });

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'small';
      downBtn.textContent = '↓';
      downBtn.disabled = idx === list.length - 1;
      downBtn.title = 'Move Layer Up';
      downBtn.addEventListener('click', () => {
        [list[idx], list[idx + 1]] = [list[idx + 1], list[idx]];
        renderAccessoryStack(container, list, onChange);
        onChange();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'small danger';
      delBtn.textContent = 'Remove';
      delBtn.addEventListener('click', () => {
        list.splice(idx, 1);
        renderAccessoryStack(container, list, onChange);
        onChange();
      });

      btns.appendChild(upBtn);
      btns.appendChild(downBtn);
      btns.appendChild(delBtn);
      header.appendChild(title);
      header.appendChild(btns);
      item.appendChild(header);

      const controls = document.createElement('div');
      controls.className = 'acc-controls';

      const ox = createRange(-100, 100, 1, acc.offsetX ?? 0, '%', (v) => { acc.offsetX = v; onChange(); });
      const oy = createRange(-100, 100, 1, acc.offsetY ?? 0, '%', (v) => { acc.offsetY = v; onChange(); });
      const sc = createRange(20, 220, 2, acc.scale ?? 100, '%', (v) => { acc.scale = v; onChange(); });
      const rot = createRange(-180, 180, 2, acc.rotation ?? 0, '°', (v) => { acc.rotation = v; onChange(); });
      const op = createRange(10, 100, 5, Math.round((acc.opacity ?? 1) * 100), '%', (v) => { acc.opacity = Number((v / 100).toFixed(2)); onChange(); });
      const zInput = document.createElement('input');
      zInput.type = 'number';
      zInput.value = acc.zIndex ?? 1;
      zInput.addEventListener('input', () => { acc.zIndex = Number(zInput.value) || 1; onChange(); });

      controls.appendChild(createField('Offset X', ox.input, ox.readout));
      controls.appendChild(createField('Offset Y', oy.input, oy.readout));
      controls.appendChild(createField('Scale', sc.input, sc.readout));
      controls.appendChild(createField('Rotation', rot.input, rot.readout));
      controls.appendChild(createField('Opacity', op.input, op.readout));
      controls.appendChild(createField('Layer Z', zInput));

      item.appendChild(controls);
      container.appendChild(item);
    });
  }

  function renderAssetPicker(container, list, selectedUrl, allowInherit, onSelect, onDelete) {
    container.innerHTML = '';

    if (allowInherit) {
      const inheritCard = document.createElement('div');
      inheritCard.className = `asset-card ${!selectedUrl ? 'selected' : ''}`;
      const ph = document.createElement('div');
      ph.style.cssText = 'width:56px;height:56px;display:flex;align-items:center;justify-content:center;background:#1b1b22;border-radius:6px;font-size:11px;color:#adadb8;';
      ph.textContent = 'Default';
      const lbl = document.createElement('span');
      lbl.className = 'asset-name';
      lbl.textContent = 'Inherit Default';
      inheritCard.appendChild(ph);
      inheritCard.appendChild(lbl);
      inheritCard.addEventListener('click', () => onSelect(''));
      container.appendChild(inheritCard);
    }

    for (const asset of list) {
      const card = document.createElement('div');
      card.className = `asset-card ${selectedUrl === asset.url ? 'selected' : ''}`;

      const img = document.createElement('img');
      img.src = asset.url;
      img.alt = asset.name;

      const name = document.createElement('span');
      name.className = 'asset-name';
      name.textContent = asset.name;
      name.title = asset.name;

      card.appendChild(img);
      card.appendChild(name);

      if (asset.deletable && onDelete) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'asset-del';
        del.textContent = '×';
        del.title = `Delete ${asset.name}`;
        del.addEventListener('click', (ev) => {
          ev.stopPropagation();
          onDelete(asset);
        });
        card.appendChild(del);
      }

      card.addEventListener('click', () => onSelect(asset.url));
      container.appendChild(card);
    }
  }

  // ---- Accessory Picker Modal ----

  function openAccessoryModal(onPick) {
    accModalCallback = onPick;
    renderAssetPicker($('accModalGrid'), assets.accessories || [], null, false, (url) => {
      if (accModalCallback) {
        accModalCallback({
          id: `acc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          src: url,
          offsetX: 0,
          offsetY: 0,
          scale: 100,
          rotation: 0,
          opacity: 1,
          zIndex: 1
        });
      }
      closeAccessoryModal();
    }, (asset) => deleteAsset(asset));
    $('accModalBackdrop').classList.add('open');
  }

  function closeAccessoryModal() {
    $('accModalBackdrop').classList.remove('open');
    accModalCallback = null;
  }

  // ---- Asset Upload & Delete ----

  async function uploadAssetFile(file, category) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const data = await apiJson('/api/assets/upload', {
          method: 'POST',
          body: JSON.stringify({
            category,
            filename: file.name,
            dataUrl: reader.result
          })
        });
        await loadAssets();
        if (category === 'bases' && config) {
          config.defaults.baseImage = data.asset.url;
          markDirty();
          renderAll();
          updatePreview();
        }
        showToast(`Uploaded ${data.asset.name}`);
      } catch (err) {
        showToast(`Upload error: ${err.message}`);
      }
    };
    reader.readAsDataURL(file);
  }

  async function deleteAsset(asset) {
    try {
      await apiJson(`/api/assets?category=${encodeURIComponent(asset.category)}&filename=${encodeURIComponent(asset.name)}`, {
        method: 'DELETE'
      });
      await loadAssets();
      showToast(`Deleted ${asset.name}`);
      if ($('accModalBackdrop').classList.contains('open')) {
        openAccessoryModal(accModalCallback);
      }
    } catch (err) {
      showToast(`Delete failed: ${err.message}`);
    }
  }

  function setupUploadZone(zoneId, inputId, category) {
    const zone = $(zoneId);
    const input = $(inputId);
    if (!zone || !input) return;

    zone.addEventListener('click', () => input.click());
    zone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        input.click();
      }
    });
    input.addEventListener('change', () => {
      if (input.files && input.files[0]) {
        uploadAssetFile(input.files[0], category);
        input.value = '';
      }
    });
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('dragover');
    });
    zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('dragover');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        uploadAssetFile(e.dataTransfer.files[0], category);
      }
    });
  }

  // ---- Roles & Users Renderers ----

  function renderRolesList() {
    const container = $('rolesList');
    container.innerHTML = '';
    const order = config.roles.priorityOrder || [];

    order.forEach((roleKey, idx) => {
      const role = config.roles.items[roleKey];
      if (!role) return;

      const row = document.createElement('div');
      row.className = `entity-row ${expandedRole === roleKey ? 'active-edit' : ''}`;

      const head = document.createElement('div');
      head.className = 'entity-row-head';

      const left = document.createElement('div');
      left.className = 'entity-row-left';

      const enableCb = document.createElement('input');
      enableCb.type = 'checkbox';
      enableCb.checked = Boolean(role.enabled);
      enableCb.addEventListener('click', (e) => e.stopPropagation());
      enableCb.addEventListener('change', () => {
        role.enabled = enableCb.checked;
        markDirty();
        updatePreview();
      });

      const pill = document.createElement('span');
      pill.className = 'role-pill';
      pill.style.background = role.color || '#9146ff';
      pill.textContent = `#${idx + 1} ${role.label || ROLE_LABELS[roleKey] || roleKey}`;

      const summary = document.createElement('span');
      summary.className = 'muted';
      const buildRoleSummary = () => {
        const accCount = (role.accessories || []).length;
        const isRolePersistent = role.durationModeOverride === 'persistent' || role.durationOverrideMs === 0;
        const durNote = isRolePersistent ? ' • persistent' : (role.durationModeOverride === 'inactivity' ? ' • inactivity' : '');
        const tagNote = role.nametagOverride === 'hide' ? ' • username off' : (role.nametagPosition ? ` • tag: ${role.nametagPosition}` : '');
        return `${accCount} accessor${accCount === 1 ? 'y' : 'ies'}${role.overrideMovement ? ' • custom movement' : ''}${durNote}${tagNote}`;
      };
      summary.textContent = buildRoleSummary();

      left.appendChild(enableCb);
      left.appendChild(pill);
      left.appendChild(summary);

      const actions = document.createElement('div');
      actions.className = 'entity-row-actions';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'small';
      upBtn.textContent = '↑';
      upBtn.disabled = idx === 0;
      upBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        [order[idx - 1], order[idx]] = [order[idx], order[idx - 1]];
        markDirty();
        renderRolesList();
      });

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'small';
      downBtn.textContent = '↓';
      downBtn.disabled = idx === order.length - 1;
      downBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        [order[idx], order[idx + 1]] = [order[idx + 1], order[idx]];
        markDirty();
        renderRolesList();
      });

      actions.appendChild(upBtn);
      actions.appendChild(downBtn);
      head.appendChild(left);
      head.appendChild(actions);

      head.addEventListener('click', () => {
        expandedRole = expandedRole === roleKey ? null : roleKey;
        previewTarget = expandedRole ? { type: 'role', key: roleKey } : { type: 'default', key: null };
        renderRolesList();
        updatePreview();
      });

      row.appendChild(head);

      if (expandedRole === roleKey) {
        const body = document.createElement('div');
        body.className = 'entity-row-body';

        const metaGrid = document.createElement('div');
        metaGrid.className = 'grid-3';

        const colorInput = document.createElement('input');
        colorInput.type = 'color';
        colorInput.value = role.color || '#9146ff';
        colorInput.addEventListener('input', () => {
          role.color = colorInput.value;
          pill.style.background = role.color;
          markDirty();
          updatePreview();
        });
        metaGrid.appendChild(createField('Role Badge Color', colorInput));

        const sizeInput = document.createElement('input');
        sizeInput.type = 'number';
        sizeInput.placeholder = 'Inherit default';
        sizeInput.value = role.size || '';
        sizeInput.addEventListener('input', () => {
          role.size = sizeInput.value ? Number(sizeInput.value) : null;
          markDirty();
          updatePreview();
        });
        metaGrid.appendChild(createField('Size Override (px)', sizeInput));

        metaGrid.appendChild(createDurationOverrideControl(role, () => {
          markDirty();
          summary.textContent = buildRoleSummary();
        }));

        body.appendChild(metaGrid);

        body.appendChild(createNametagOverrideControl(role, false, () => {
          markDirty();
          summary.textContent = buildRoleSummary();
          updatePreview();
        }));

        // Base image override
        const baseLbl = document.createElement('div');
        baseLbl.className = 'field-label';
        baseLbl.style.marginTop = '8px';
        baseLbl.textContent = 'Role Base Image (Optional Override)';
        body.appendChild(baseLbl);

        const baseGrid = document.createElement('div');
        baseGrid.className = 'asset-grid';
        renderAssetPicker(baseGrid, assets.bases || [], role.baseImage || '', true, (url) => {
          role.baseImage = url;
          markDirty();
          renderRolesList();
          updatePreview();
        }, (a) => deleteAsset(a));
        body.appendChild(baseGrid);

        // Accessories
        const accHead = document.createElement('div');
        accHead.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-top:14px;';
        const accTitle = document.createElement('strong');
        accTitle.textContent = 'Role Accessories';
        const addAccBtn = document.createElement('button');
        addAccBtn.type = 'button';
        addAccBtn.className = 'primary small';
        addAccBtn.textContent = '+ Add Accessory';
        addAccBtn.addEventListener('click', () => {
          openAccessoryModal((newAcc) => {
            if (!Array.isArray(role.accessories)) role.accessories = [];
            role.accessories.push(newAcc);
            markDirty();
            renderRolesList();
            updatePreview();
          });
        });
        accHead.appendChild(accTitle);
        accHead.appendChild(addAccBtn);
        body.appendChild(accHead);

        body.appendChild(createCheckbox('Also include Global Default accessories', role.useDefaultAccessories, (v) => {
          role.useDefaultAccessories = v;
          markDirty();
          updatePreview();
        }));

        const accListEl = document.createElement('div');
        accListEl.className = 'acc-list';
        renderAccessoryStack(accListEl, role.accessories || [], () => {
          markDirty();
          updatePreview();
        });
        body.appendChild(accListEl);

        // Movement override
        body.appendChild(createCheckbox('Override default movement for this role', role.overrideMovement, (v) => {
          role.overrideMovement = v;
          if (v && !role.movement) {
            role.movement = clone(config.defaults.movement || makeMovementDefault());
          }
          markDirty();
          renderRolesList();
          updatePreview();
        }));

        if (role.overrideMovement) {
          const movWrap = document.createElement('div');
          movWrap.style.marginTop = '8px';
          renderMovementEditor(movWrap, role.movement, () => {
            markDirty();
            updatePreview();
          });
          body.appendChild(movWrap);
        }

        row.appendChild(body);
      }

      container.appendChild(row);
    });
  }

  function renderUsersList() {
    const container = $('usersList');
    container.innerHTML = '';
    const filter = ($('userSearchInput').value || '').trim().toLowerCase();
    const usernames = Object.keys(config.users || {}).sort().filter(u => !filter || u.includes(filter));

    if (usernames.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = filter ? 'No matching users found.' : 'No specific user rules configured yet. Add a Twitch username above!';
      container.appendChild(empty);
      return;
    }

    usernames.forEach((uname) => {
      const u = config.users[uname];
      const row = document.createElement('div');
      row.className = `entity-row ${expandedUser === uname ? 'active-edit' : ''}`;

      const head = document.createElement('div');
      head.className = 'entity-row-head';

      const left = document.createElement('div');
      left.className = 'entity-row-left';

      const enCb = document.createElement('input');
      enCb.type = 'checkbox';
      enCb.checked = u.enabled !== false;
      enCb.addEventListener('click', (e) => e.stopPropagation());
      enCb.addEventListener('change', () => {
        u.enabled = enCb.checked;
        markDirty();
      });

      const nameEl = document.createElement('strong');
      nameEl.textContent = uname;

      const badgesEl = document.createElement('span');
      badgesEl.className = 'muted';
      const buildUserSummary = () => {
        const isUserPersistent = u.durationModeOverride === 'persistent' || u.durationOverrideMs === 0;
        return [
          u.alwaysVisible ? 'Always Visible' : '',
          isUserPersistent ? 'Persistent' : (u.durationModeOverride === 'inactivity' ? 'Inactivity' : ''),
          u.nametagOverride === 'hide' ? 'Username Off' : (u.nametagPosition ? `Tag: ${u.nametagPosition}` : ''),
          u.baseImage ? 'Custom Base' : '',
          (u.accessories && u.accessories.length) ? `${u.accessories.length} acc` : '',
          u.overrideMovement ? 'Custom Move' : ''
        ].filter(Boolean).join(' • ') || 'Inherits role/default';
      };
      badgesEl.textContent = buildUserSummary();

      left.appendChild(enCb);
      left.appendChild(nameEl);
      left.appendChild(badgesEl);

      const actions = document.createElement('div');
      actions.className = 'entity-row-actions';
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'small danger';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        delete config.users[uname];
        if (expandedUser === uname) {
          expandedUser = null;
          previewTarget = { type: 'default', key: null };
        }
        markDirty();
        renderUsersList();
        updatePreview();
      });
      actions.appendChild(delBtn);

      head.appendChild(left);
      head.appendChild(actions);
      head.addEventListener('click', () => {
        expandedUser = expandedUser === uname ? null : uname;
        previewTarget = expandedUser ? { type: 'user', key: uname } : { type: 'default', key: null };
        renderUsersList();
        updatePreview();
      });
      row.appendChild(head);

      if (expandedUser === uname) {
        const body = document.createElement('div');
        body.className = 'entity-row-body';

        body.appendChild(createCheckbox('Always Visible on Overlay (stays permanently)', u.alwaysVisible, (v) => {
          u.alwaysVisible = v;
          markDirty();
        }));

        const metaGrid = document.createElement('div');
        metaGrid.className = 'grid-3';

        const colorInput = document.createElement('input');
        colorInput.type = 'color';
        colorInput.value = u.nametagColor || '#9146ff';
        colorInput.addEventListener('input', () => {
          u.nametagColor = colorInput.value;
          markDirty();
          updatePreview();
        });
        metaGrid.appendChild(createField('Nametag Color', colorInput));

        const sizeInput = document.createElement('input');
        sizeInput.type = 'number';
        sizeInput.placeholder = 'Inherit';
        sizeInput.value = u.size || '';
        sizeInput.addEventListener('input', () => {
          u.size = sizeInput.value ? Number(sizeInput.value) : null;
          markDirty();
          updatePreview();
        });
        metaGrid.appendChild(createField('Size Override (px)', sizeInput));

        metaGrid.appendChild(createDurationOverrideControl(u, () => {
          markDirty();
          badgesEl.textContent = buildUserSummary();
        }));

        body.appendChild(metaGrid);

        body.appendChild(createNametagOverrideControl(u, true, () => {
          markDirty();
          badgesEl.textContent = buildUserSummary();
          updatePreview();
        }));

        const baseLbl = document.createElement('div');
        baseLbl.className = 'field-label';
        baseLbl.style.marginTop = '8px';
        baseLbl.textContent = 'User Base Image (Optional Override)';
        body.appendChild(baseLbl);

        const baseGrid = document.createElement('div');
        baseGrid.className = 'asset-grid';
        renderAssetPicker(baseGrid, assets.bases || [], u.baseImage || '', true, (url) => {
          u.baseImage = url;
          markDirty();
          renderUsersList();
          updatePreview();
        }, (a) => deleteAsset(a));
        body.appendChild(baseGrid);

        const accHead = document.createElement('div');
        accHead.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-top:14px;';
        const accTitle = document.createElement('strong');
        accTitle.textContent = 'User Accessories';
        const addAccBtn = document.createElement('button');
        addAccBtn.type = 'button';
        addAccBtn.className = 'primary small';
        addAccBtn.textContent = '+ Add Accessory';
        addAccBtn.addEventListener('click', () => {
          openAccessoryModal((newAcc) => {
            if (!Array.isArray(u.accessories)) u.accessories = [];
            u.accessories.push(newAcc);
            markDirty();
            renderUsersList();
            updatePreview();
          });
        });
        accHead.appendChild(accTitle);
        accHead.appendChild(addAccBtn);
        body.appendChild(accHead);

        body.appendChild(createCheckbox('Combine with role/default accessories', u.useDefaultAccessories, (v) => {
          u.useDefaultAccessories = v;
          markDirty();
          updatePreview();
        }));

        const accListEl = document.createElement('div');
        accListEl.className = 'acc-list';
        renderAccessoryStack(accListEl, u.accessories || [], () => {
          markDirty();
          updatePreview();
        });
        body.appendChild(accListEl);

        body.appendChild(createCheckbox('Override movement for this user', u.overrideMovement, (v) => {
          u.overrideMovement = v;
          if (v && !u.movement) {
            u.movement = clone(config.defaults.movement || makeMovementDefault());
          }
          markDirty();
          renderUsersList();
          updatePreview();
        }));

        if (u.overrideMovement) {
          const movWrap = document.createElement('div');
          movWrap.style.marginTop = '8px';
          renderMovementEditor(movWrap, u.movement, () => {
            markDirty();
            updatePreview();
          });
          body.appendChild(movWrap);
        }

        row.appendChild(body);
      }

      container.appendChild(row);
    });
  }

  // ---- OBS Panel Renderer ----

  function renderObsStatus() {
    const headerBadge = $('obsHeaderBadge');
    const panelBadge = $('obsPanelBadge');
    const details = $('obsSceneDetails');
    const checklist = $('obsScenesChecklist');

    if (obsStatus.connected) {
      headerBadge.textContent = `OBS: ${obsStatus.currentScene || 'Connected'}`;
      headerBadge.className = 'badge ok';
      panelBadge.textContent = `Connected${obsStatus.obsVersion ? ` (v${obsStatus.obsVersion})` : ''}`;
      panelBadge.className = 'badge ok';
      details.textContent = `Current Scene: ${obsStatus.currentScene || '(none)'} • ${(obsStatus.scenes || []).length} scenes available`;
    } else if (obsStatus.connecting) {
      headerBadge.textContent = 'OBS: Connecting...';
      headerBadge.className = 'badge warn';
      panelBadge.textContent = 'Connecting...';
      panelBadge.className = 'badge warn';
      details.textContent = 'Connecting to OBS WebSocket...';
    } else {
      headerBadge.textContent = obsStatus.error ? 'OBS: Error' : 'OBS WS: Off';
      headerBadge.className = obsStatus.error ? 'badge err' : 'badge';
      panelBadge.textContent = obsStatus.error ? 'Error' : 'Disconnected';
      panelBadge.className = obsStatus.error ? 'badge err' : 'badge';
      details.textContent = obsStatus.error || 'Not connected to OBS.';
    }

    if (config && checklist) {
      checklist.innerHTML = '';
      const scenes = obsStatus.scenes && obsStatus.scenes.length > 0
        ? obsStatus.scenes
        : (config.obs.allowedScenes || []);
      if (scenes.length === 0) {
        const msg = document.createElement('span');
        msg.className = 'muted';
        msg.textContent = 'Connect to OBS WebSocket to load your scenes.';
        checklist.appendChild(msg);
      } else {
        for (const sceneName of scenes) {
          const checked = (config.obs.allowedScenes || []).includes(sceneName);
          checklist.appendChild(createCheckbox(sceneName, checked, (isChecked) => {
            const set = new Set(config.obs.allowedScenes || []);
            if (isChecked) set.add(sceneName);
            else set.delete(sceneName);
            config.obs.allowedScenes = Array.from(set);
            markDirty();
          }));
        }
      }
    }
  }

  // ---- Live Preview ----

  function buildPreviewProfile() {
    if (!config || !window.OverlayIdentifier) return null;
    if (previewTarget.type === 'role' && previewTarget.key) {
      const roleKey = previewTarget.key;
      const role = config.roles.items[roleKey];
      $('previewTargetLabel').textContent = `Role: ${role ? role.label : roleKey}`;
      return window.OverlayIdentifier.resolveProfile(
        `preview_${roleKey}`,
        role ? role.label : roleKey,
        {},
        config,
        { forcedRole: roleKey, forceMulti: true }
      );
    }

    if (previewTarget.type === 'user' && previewTarget.key) {
      const uname = previewTarget.key;
      $('previewTargetLabel').textContent = `User: ${uname}`;
      return window.OverlayIdentifier.resolveProfile(
        uname,
        uname,
        { username: uname },
        config,
        { forcedRole: 'everyone', forceMulti: true }
      );
    }

    $('previewTargetLabel').textContent = 'Default Profile';
    return {
      username: 'preview_default',
      displayName: config.channelName || 'icebirbs',
      baseImage: config.defaults.baseImage || '/assets/bases/base.svg',
      size: config.defaults.size || 96,
      opacity: config.defaults.opacity ?? 1,
      flipX: Boolean(config.defaults.flipX),
      accessories: clone(config.defaults.accessories || []),
      movement: clone(config.defaults.movement || makeMovementDefault()),
      color: '#9146ff',
      showNametag: config.overlay.showNametag !== false,
      nametagPosition: config.overlay.nametagPosition || 'top',
      nametagOffsetX: config.overlay.nametagOffsetX ?? 0,
      nametagOffsetY: config.overlay.nametagOffsetY ?? 0,
      nametagFontSize: config.overlay.nametagFontSize ?? 13,
      nametagStyle: config.overlay.nametagStyle || 'plain',
      durationMs: 0,
      alwaysVisible: true,
      message: config.overlay.showChatBubble ? 'Preview chat message!' : ''
    };
  }

  function clampStillPan(panX, panY, zoomPct = stillZoomPct) {
    const bounds = previewStage ? previewStage.getBounds() : { width: 480, height: 270 };
    const baseScale = Math.max(0.15, Math.min(1, (bounds.width || 480) / 1920));
    const existing = previewStage ? previewStage.sprites.get('preview_sprite') : null;
    const rawSize = (existing && Number(existing.size)) || (config && config.defaults && Number(config.defaults.size)) || 96;
    const spritePx = rawSize * baseScale * (zoomPct / 100);
    const maxX = Math.max(bounds.width * 0.45, spritePx * 0.85);
    const maxY = Math.max(bounds.height * 0.45, spritePx * 0.95);
    return {
      x: Math.max(-maxX, Math.min(maxX, panX)),
      y: Math.max(-maxY, Math.min(maxY, panY))
    };
  }

  function applyPreviewViewport() {
    const stageEl = $('previewStage');
    const wrapEl = $('previewStageWrap');
    const zoomBar = $('stillZoomBar');
    if (zoomBar) {
      zoomBar.classList.toggle('visible', previewStillMode);
    }
    if (wrapEl) {
      wrapEl.classList.toggle('still-mode', previewStillMode);
    }
    if (!previewStage) return;

    const activeZoom = previewStillMode ? (stillZoomPct / 100) : 1;
    const panX = previewStillMode ? stillPanX : 0;
    const panY = previewStillMode ? stillPanY : 0;
    previewStage.setPreviewTransform(activeZoom, panX, panY);

    if (stageEl) {
      stageEl.style.transform = (panX !== 0 || panY !== 0)
        ? `translate3d(${panX.toFixed(1)}px, ${panY.toFixed(1)}px, 0)`
        : '';
    }

    if (previewStillMode) {
      const existing = previewStage.sprites.get('preview_sprite');
      if (existing && existing.profile) {
        const bounds = previewStage.getBounds();
        const scaleFactor = previewStage.getScaleFactor(bounds);
        const renderedSize = Math.max(8, (Number(existing.profile.size) || 96) * scaleFactor);
        existing.x = bounds.width / 2;
        existing.y = bounds.height / 2;
        existing.anchorX = existing.x;
        existing.anchorY = existing.y;
        previewStage._applyProfileToElements(existing, existing.profile, renderedSize);
        previewStage._renderTransform(existing, renderedSize);
      }
    }
  }

  function setStillZoom(nextPct, focalOffsetX = 0, focalOffsetY = 0) {
    const clampedPct = formatCleanNumber(Math.min(MAX_STILL_ZOOM_PCT, Math.max(MIN_STILL_ZOOM_PCT, nextPct)));
    const prevPct = stillZoomPct || DEFAULT_STILL_ZOOM_PCT;
    if (prevPct > 0 && clampedPct !== prevPct) {
      const ratio = clampedPct / prevPct;
      const nextPanX = focalOffsetX - ratio * (focalOffsetX - stillPanX);
      const nextPanY = focalOffsetY - ratio * (focalOffsetY - stillPanY);
      const clampedPan = clampStillPan(nextPanX, nextPanY, clampedPct);
      stillPanX = clampedPan.x;
      stillPanY = clampedPan.y;
    }
    stillZoomPct = clampedPct;
    if (staticRanges.stillZoom) {
      staticRanges.stillZoom.setValue(stillZoomPct);
    }
    applyPreviewViewport();
  }

  function updatePreview(respawn = false) {
    if (!previewStage || !config) return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      previewStage.setPreviewTransform(
        previewStillMode ? (stillZoomPct / 100) : 1,
        previewStillMode ? stillPanX : 0,
        previewStillMode ? stillPanY : 0
      );
      previewStage.updateOverlaySettings({
        ...config.overlay,
        displayDurationMs: 0
      });
      const profile = buildPreviewProfile();
      if (!profile) return;
      profile.durationMs = 0;
      profile.alwaysVisible = true;
      profile.fixedId = 'preview_sprite';

      if (previewStillMode) {
        profile.movement = {
          mode: 'static',
          spawnAnchor: 'center',
          spawnX: 50,
          spawnY: 50,
          offsetX: 0,
          offsetY: 0,
          rotation: { mode: 'none', speed: 0, rockAngle: 0 }
        };
        profile.entranceAnimation = 'none';
      }

      const existing = previewStage.sprites.get('preview_sprite');
      if (existing && !respawn) {
        const bounds = previewStage.getBounds();
        const scaleFactor = previewStage.getScaleFactor(bounds);
        const renderedSize = Math.max(8, (Number(profile.size) || 96) * scaleFactor);
        previewStage._applyProfileToElements(existing, profile, renderedSize);
        previewStage._renderTransform(existing, renderedSize);
      } else {
        previewStage.clearAll(true);
        previewStage.spawn(profile);
      }
    }, 30);
  }

  // ---- Populate All Inputs ----

  function renderAll() {
    if (!config) return;

    $('channelNameInput').value = config.channelName || '';
    $('pauseBtn').textContent = config.overlay.paused ? 'Resume Overlay' : 'Pause Overlay';
    $('pauseBtn').classList.toggle('warn', Boolean(config.overlay.paused));

    // Appearance
    renderAssetPicker(
      $('defaultBaseGallery'),
      assets.bases || [],
      config.defaults.baseImage || '/assets/bases/base.svg',
      false,
      (url) => {
        config.defaults.baseImage = url;
        markDirty();
        renderAll();
        updatePreview();
      },
      (asset) => deleteAsset(asset)
    );

    if (staticRanges.defaultSize) staticRanges.defaultSize.setValue(config.defaults.size ?? 96);
    if (staticRanges.defaultOpacity) staticRanges.defaultOpacity.setValue(Math.round((config.defaults.opacity ?? 1) * 100));
    $('defaultFlipX').checked = Boolean(config.defaults.flipX);
    $('showNametag').checked = config.overlay.showNametag !== false;
    $('nametagPosition').value = config.overlay.nametagPosition || 'top';
    $('nametagStyle').value = config.overlay.nametagStyle || 'plain';
    if (staticRanges.nametagOffsetX) staticRanges.nametagOffsetX.setValue(config.overlay.nametagOffsetX ?? 0);
    if (staticRanges.nametagOffsetY) staticRanges.nametagOffsetY.setValue(config.overlay.nametagOffsetY ?? 0);
    if (staticRanges.nametagFontSize) staticRanges.nametagFontSize.setValue(config.overlay.nametagFontSize ?? 13);
    updateNametagControlsUi();
    $('showChatBubble').checked = Boolean(config.overlay.showChatBubble);
    $('chatBubbleDurationMs').value = config.overlay.chatBubbleDurationMs ?? 5000;

    renderAccessoryStack($('defaultAccessoriesList'), config.defaults.accessories, () => {
      markDirty();
      updatePreview();
    });

    // Movement
    renderMovementTab();
    $('entranceAnimation').value = config.overlay.entranceAnimation || 'pop';
    $('exitAnimation').value = config.overlay.exitAnimation || 'fade';

    // Triggers
    $('trigChat').checked = Boolean(config.triggers.onChatMessage);
    $('trigFirstMsg').checked = Boolean(config.triggers.onFirstMessageOnly);
    $('trigCommand').checked = Boolean(config.triggers.onCommand);
    $('trigCommandsList').value = (config.triggers.commands || []).join(', ');
    $('trigSub').checked = Boolean(config.triggers.onSubscription);
    $('trigCheer').checked = Boolean(config.triggers.onCheer);
    $('trigMinBits').value = config.triggers.minCheerBits ?? 1;
    $('trigRaid').checked = Boolean(config.triggers.onRaid);
    $('trigRedemption').checked = Boolean(config.triggers.onChannelPointRedemption);
    $('trigRewardIds').value = (config.triggers.rewardIds || []).join(', ');

    $('durationMode').value = ['timed', 'inactivity', 'persistent'].includes(config.overlay.durationMode)
      ? config.overlay.durationMode
      : 'inactivity';
    $('displayDurationMs').value = config.overlay.displayDurationMs ?? 300000;
    updateDurationModeUi();
    $('concurrencyMode').value = config.overlay.concurrencyMode || 'per-user';
    $('maxSprites').value = config.overlay.maxSprites ?? 50;
    $('overflowPolicy').value = config.overlay.overflowPolicy || 'replace-oldest';
    $('globalCooldownMs').value = config.overlay.globalCooldownMs ?? 0;
    $('userCooldownMs').value = config.overlay.userCooldownMs ?? 2000;
    $('refreshOnRepeat').checked = config.overlay.refreshOnRepeat !== false;

    $('alwaysShowUsers').value = (config.triggers.alwaysShowUsers || []).join('\n');
    $('ignoredUsers').value = (config.triggers.ignoredUsers || []).join('\n');

    // Roles
    $('stackRoleAccessories').checked = Boolean(config.roles.stackRoleAccessories);
    renderRolesList();

    // Users
    renderUsersList();

    // OBS
    const origin = window.location.origin;
    $('obsOverlayUrl').value = `${origin}/overlay`;
    $('obsDockUrl').value = `${origin}/config`;
    $('showStatusBadge').checked = Boolean(config.overlay.showStatusBadge);
    $('hideWhenInactive').checked = config.obs.hideWhenInactive !== false;
    $('obsWsEnabled').checked = Boolean(config.obs.wsEnabled);
    $('obsWsUrl').value = config.obs.wsUrl || 'ws://127.0.0.1:4455';
    $('obsWsPassword').value = config.obs.wsPassword || '';
    $('obsSourceName').value = config.obs.sourceName || "Icebirb's Chat Mascots";
    $('obsAutoClear').checked = Boolean(config.obs.autoClearOnSceneChange);
    renderObsStatus();
  }

  // ---- Wire Static Inputs ----

  function bindStaticInputs() {
    // Main Navigation Tabs (scoped strictly to .tabs .tab-btn[data-tab])
    const mainTabBtns = document.querySelectorAll('.tabs .tab-btn[data-tab]');
    mainTabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        const panel = $(`tab-${tab}`);
        if (!tab || !panel) return;

        mainTabBtns.forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        panel.classList.add('active');

        if (tab === 'appearance') {
          previewTarget = { type: 'default', key: null };
          updatePreview(true);
        } else if (tab === 'movement') {
          renderMovementTab();
          updatePreview(true);
        } else if (tab === 'roles' && expandedRole) {
          previewTarget = { type: 'role', key: expandedRole };
          updatePreview(true);
        } else if (tab === 'users' && expandedUser) {
          previewTarget = { type: 'user', key: expandedUser };
          updatePreview(true);
        }
      });
    });

    $('channelNameInput').addEventListener('input', (e) => {
      config.channelName = e.target.value.trim().toLowerCase().replace(/^#/, '');
      markDirty();
    });

    staticRanges.defaultSize = bindRangeAndNumber($('defaultSize'), $('defaultSizeNum'), 48, 600, 96, (v) => {
      if (!config) return;
      config.defaults.size = v;
      markDirty();
      updatePreview();
    });

    staticRanges.defaultOpacity = bindRangeAndNumber($('defaultOpacity'), $('defaultOpacityNum'), 10, 100, 100, (pct) => {
      if (!config) return;
      config.defaults.opacity = Number((pct / 100).toFixed(2));
      markDirty();
      updatePreview();
    });

    $('defaultFlipX').addEventListener('change', (e) => {
      config.defaults.flipX = e.target.checked;
      markDirty();
      updatePreview();
    });

    $('showNametag').addEventListener('change', (e) => {
      config.overlay.showNametag = e.target.checked;
      updateNametagControlsUi();
      markDirty();
      updatePreview();
    });

    $('nametagPosition').addEventListener('change', (e) => {
      config.overlay.nametagPosition = e.target.value;
      markDirty();
      updatePreview();
    });

    $('nametagStyle').addEventListener('change', (e) => {
      config.overlay.nametagStyle = e.target.value;
      markDirty();
      updatePreview();
    });

    staticRanges.nametagOffsetX = bindRangeAndNumber($('nametagOffsetX'), $('nametagOffsetXNum'), -200, 200, 0, (v) => {
      if (!config) return;
      config.overlay.nametagOffsetX = v;
      markDirty();
      updatePreview();
    });

    staticRanges.nametagOffsetY = bindRangeAndNumber($('nametagOffsetY'), $('nametagOffsetYNum'), -200, 200, 0, (v) => {
      if (!config) return;
      config.overlay.nametagOffsetY = v;
      markDirty();
      updatePreview();
    });

    staticRanges.nametagFontSize = bindRangeAndNumber($('nametagFontSize'), $('nametagFontSizeNum'), 8, 36, 13, (v) => {
      if (!config) return;
      config.overlay.nametagFontSize = v;
      markDirty();
      updatePreview();
    });

    $('resetNametagPosBtn').addEventListener('click', () => {
      config.overlay.nametagPosition = 'top';
      config.overlay.nametagOffsetX = 0;
      config.overlay.nametagOffsetY = 0;
      config.overlay.nametagFontSize = 13;
      config.overlay.nametagStyle = 'plain';
      markDirty();
      renderAll();
      updatePreview();
    });

    // Movement Target Switcher
    $('movementTargetScope').addEventListener('change', (e) => {
      movementTarget.scope = e.target.value;
      renderMovementTab();
      updatePreview(true);
    });

    $('movementTargetRole').addEventListener('change', (e) => {
      movementTarget.roleKey = e.target.value;
      renderMovementTab();
      updatePreview(true);
    });

    $('movementTargetUser').addEventListener('change', (e) => {
      movementTarget.userKey = e.target.value;
      renderMovementTab();
      updatePreview(true);
    });

    $('movementAddUserBtn').addEventListener('click', () => {
      const raw = $('movementNewUserInput').value.trim().toLowerCase();
      if (!raw) return;
      if (!config.users[raw]) {
        config.users[raw] = makeDefaultUserRule();
      }
      config.users[raw].overrideMovement = true;
      if (!config.users[raw].movement) {
        config.users[raw].movement = clone(config.defaults.movement || makeMovementDefault());
      }
      $('movementNewUserInput').value = '';
      movementTarget.scope = 'user';
      movementTarget.userKey = raw;
      expandedUser = raw;
      markDirty();
      renderMovementTab();
      renderUsersList();
      updatePreview(true);
    });

    $('movementOverrideToggle').addEventListener('change', (e) => {
      const checked = e.target.checked;
      if (movementTarget.scope === 'role') {
        const roleObj = config.roles.items[movementTarget.roleKey];
        if (roleObj) {
          roleObj.overrideMovement = checked;
          if (checked && !roleObj.movement) {
            roleObj.movement = clone(config.defaults.movement || makeMovementDefault());
          }
          markDirty();
          renderMovementTab();
          renderRolesList();
          updatePreview(true);
        }
      } else if (movementTarget.scope === 'user' && movementTarget.userKey) {
        const userObj = config.users[movementTarget.userKey];
        if (userObj) {
          userObj.overrideMovement = checked;
          if (checked && !userObj.movement) {
            userObj.movement = clone(config.defaults.movement || makeMovementDefault());
          }
          markDirty();
          renderMovementTab();
          renderUsersList();
          updatePreview(true);
        }
      }
    });

    $('showChatBubble').addEventListener('change', (e) => {
      config.overlay.showChatBubble = e.target.checked;
      markDirty();
      updatePreview();
    });

    $('chatBubbleDurationMs').addEventListener('input', (e) => {
      config.overlay.chatBubbleDurationMs = Number(e.target.value) || 5000;
      markDirty();
    });

    $('addDefaultAccBtn').addEventListener('click', () => {
      openAccessoryModal((newAcc) => {
        config.defaults.accessories.push(newAcc);
        markDirty();
        renderAccessoryStack($('defaultAccessoriesList'), config.defaults.accessories, () => {
          markDirty();
          updatePreview();
        });
        updatePreview();
      });
    });

    $('closeAccModalBtn').addEventListener('click', closeAccessoryModal);
    $('accModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('accModalBackdrop')) closeAccessoryModal();
    });

    $('entranceAnimation').addEventListener('change', (e) => {
      config.overlay.entranceAnimation = e.target.value;
      markDirty();
      updatePreview(true);
    });
    $('exitAnimation').addEventListener('change', (e) => {
      config.overlay.exitAnimation = e.target.value;
      markDirty();
    });

    // Triggers
    $('trigChat').addEventListener('change', (e) => { config.triggers.onChatMessage = e.target.checked; markDirty(); });
    $('trigFirstMsg').addEventListener('change', (e) => { config.triggers.onFirstMessageOnly = e.target.checked; markDirty(); });
    $('trigCommand').addEventListener('change', (e) => { config.triggers.onCommand = e.target.checked; markDirty(); });
    $('trigCommandsList').addEventListener('input', (e) => {
      config.triggers.commands = e.target.value.split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
      markDirty();
    });
    $('trigSub').addEventListener('change', (e) => { config.triggers.onSubscription = e.target.checked; markDirty(); });
    $('trigCheer').addEventListener('change', (e) => { config.triggers.onCheer = e.target.checked; markDirty(); });
    $('trigMinBits').addEventListener('input', (e) => { config.triggers.minCheerBits = Number(e.target.value) || 0; markDirty(); });
    $('trigRaid').addEventListener('change', (e) => { config.triggers.onRaid = e.target.checked; markDirty(); });
    $('trigRedemption').addEventListener('change', (e) => { config.triggers.onChannelPointRedemption = e.target.checked; markDirty(); });
    $('trigRewardIds').addEventListener('input', (e) => {
      config.triggers.rewardIds = e.target.value.split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
      markDirty();
    });

    $('durationMode').addEventListener('change', (e) => {
      const val = e.target.value;
      config.overlay.durationMode = ['timed', 'inactivity', 'persistent'].includes(val) ? val : 'inactivity';
      updateDurationModeUi();
      markDirty();
    });
    $('displayDurationMs').addEventListener('input', (e) => { config.overlay.displayDurationMs = Math.max(500, Number(e.target.value) || 300000); markDirty(); });
    $('resetSessionBtn').addEventListener('click', async () => {
      try {
        await apiJson('/api/session/reset', { method: 'POST', body: '{}' });
        updateSessionBadge(0);
        showToast('Stream session cleared');
      } catch (err) {
        showToast(err.message);
      }
    });
    $('concurrencyMode').addEventListener('change', (e) => { config.overlay.concurrencyMode = e.target.value; markDirty(); });
    $('maxSprites').addEventListener('input', (e) => {
      config.overlay.maxSprites = Math.min(500, Math.max(1, Number(e.target.value) || 50));
      markDirty();
    });
    $('overflowPolicy').addEventListener('change', (e) => { config.overlay.overflowPolicy = e.target.value; markDirty(); });
    $('globalCooldownMs').addEventListener('input', (e) => { config.overlay.globalCooldownMs = Number(e.target.value) || 0; markDirty(); });
    $('userCooldownMs').addEventListener('input', (e) => { config.overlay.userCooldownMs = Number(e.target.value) || 0; markDirty(); });
    $('refreshOnRepeat').addEventListener('change', (e) => { config.overlay.refreshOnRepeat = e.target.checked; markDirty(); });

    $('alwaysShowUsers').addEventListener('input', (e) => {
      config.triggers.alwaysShowUsers = e.target.value.split(/[\n,]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
      markDirty();
    });
    $('ignoredUsers').addEventListener('input', (e) => {
      config.triggers.ignoredUsers = e.target.value.split(/[\n,]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
      markDirty();
    });

    // Roles & Users
    $('stackRoleAccessories').addEventListener('change', (e) => {
      config.roles.stackRoleAccessories = e.target.checked;
      markDirty();
      updatePreview();
    });

    $('addUserBtn').addEventListener('click', () => {
      const raw = $('newUsernameInput').value.trim().toLowerCase();
      if (!raw) return;
      if (!config.users[raw]) {
        config.users[raw] = makeDefaultUserRule();
      }
      $('newUsernameInput').value = '';
      expandedUser = raw;
      previewTarget = { type: 'user', key: raw };
      markDirty();
      renderUsersList();
      updatePreview(true);
    });
    $('userSearchInput').addEventListener('input', renderUsersList);

    // OBS Panel
    $('copyOverlayUrlBtn').addEventListener('click', () => {
      navigator.clipboard.writeText($('obsOverlayUrl').value).then(() => showToast('Copied Browser Source URL'));
    });
    $('copyDockUrlBtn').addEventListener('click', () => {
      navigator.clipboard.writeText($('obsDockUrl').value).then(() => showToast('Copied OBS Dock URL'));
    });

    $('showStatusBadge').addEventListener('change', (e) => { config.overlay.showStatusBadge = e.target.checked; markDirty(); });
    $('hideWhenInactive').addEventListener('change', (e) => { config.obs.hideWhenInactive = e.target.checked; markDirty(); });
    $('obsWsEnabled').addEventListener('change', (e) => { config.obs.wsEnabled = e.target.checked; markDirty(); });
    $('obsWsUrl').addEventListener('input', (e) => { config.obs.wsUrl = e.target.value.trim(); markDirty(); });
    $('obsWsPassword').addEventListener('input', (e) => { config.obs.wsPassword = e.target.value; markDirty(); });
    $('obsSourceName').addEventListener('input', (e) => { config.obs.sourceName = e.target.value.trim(); markDirty(); });
    $('obsAutoClear').addEventListener('change', (e) => { config.obs.autoClearOnSceneChange = e.target.checked; markDirty(); });

    $('obsConnectBtn').addEventListener('click', async () => {
      try {
        obsStatus = await apiJson('/api/obs/connect', {
          method: 'POST',
          body: JSON.stringify({
            wsUrl: config.obs.wsUrl,
            wsPassword: config.obs.wsPassword
          })
        });
        config.obs.wsEnabled = true;
        renderAll();
        showToast('Connected to OBS WebSocket');
      } catch (err) {
        showToast(`OBS Connect failed: ${err.message}`);
      }
    });

    $('obsDisconnectBtn').addEventListener('click', async () => {
      try {
        obsStatus = await apiJson('/api/obs/disconnect', { method: 'POST', body: '{}' });
        config.obs.wsEnabled = false;
        renderAll();
        showToast('Disconnected from OBS');
      } catch (err) {
        showToast(err.message);
      }
    });

    $('obsAddSourceBtn').addEventListener('click', async () => {
      try {
        const resp = await apiJson('/api/obs/add-source', {
          method: 'POST',
          body: JSON.stringify({
            sourceName: config.obs.sourceName,
            overlayUrl: `${window.location.origin}/overlay`
          })
        });
        showToast(`Added "${resp.sourceName}" to scene "${resp.sceneName}"`);
      } catch (err) {
        showToast(`Add source failed: ${err.message}`);
      }
    });

    $('obsRefreshSourceBtn').addEventListener('click', async () => {
      try {
        await apiJson('/api/obs/refresh-source', {
          method: 'POST',
          body: JSON.stringify({ sourceName: config.obs.sourceName })
        });
        showToast('Refreshed OBS Browser Source');
      } catch (err) {
        showToast(`Refresh failed: ${err.message}`);
      }
    });

    // Topbar & Live Actions
    $('saveBtn').addEventListener('click', saveConfig);

    $('pauseBtn').addEventListener('click', async () => {
      config.overlay.paused = !config.overlay.paused;
      await saveConfig();
    });

    $('clearBtn').addEventListener('click', clearLiveOverlay);
    $('clearLiveBtn').addEventListener('click', clearLiveOverlay);

    $('resetBtn').addEventListener('click', async () => {
      if (!confirm('Reset all overlay customization settings to defaults? (Channel name and uploaded images are kept.)')) return;
      try {
        config = await apiJson('/api/config/reset', { method: 'POST', body: '{}' });
        markDirty(false);
        renderAll();
        updatePreview(true);
        showToast('Reset to defaults');
      } catch (err) {
        showToast(`Reset failed: ${err.message}`);
      }
    });

    $('replayPreviewBtn').addEventListener('click', () => updatePreview(true));

    const setPreviewMode = (isStill) => {
      previewStillMode = Boolean(isStill);
      if (previewStillMode) {
        stillPanX = 0;
        stillPanY = 0;
      }
      $('animatedPreviewBtn').classList.toggle('active', !previewStillMode);
      $('stillPreviewBtn').classList.toggle('active', previewStillMode);
      applyPreviewViewport();
      updatePreview(true);
    };

    $('animatedPreviewBtn').addEventListener('click', () => setPreviewMode(false));
    $('stillPreviewBtn').addEventListener('click', () => setPreviewMode(true));

    // Still Preview Zoom & Pan Controls
    if ($('stillZoomRange') && $('stillZoomNum')) {
      staticRanges.stillZoom = bindRangeAndNumber(
        $('stillZoomRange'),
        $('stillZoomNum'),
        MIN_STILL_ZOOM_PCT,
        MAX_STILL_ZOOM_PCT,
        DEFAULT_STILL_ZOOM_PCT,
        (pct) => {
          setStillZoom(pct, 0, 0);
        }
      );
    }

    if ($('stillZoomOutBtn')) {
      $('stillZoomOutBtn').addEventListener('click', () => {
        setStillZoom(stillZoomPct - 25, 0, 0);
      });
    }

    if ($('stillZoomInBtn')) {
      $('stillZoomInBtn').addEventListener('click', () => {
        setStillZoom(stillZoomPct + 25, 0, 0);
      });
    }

    if ($('stillZoom100Btn')) {
      $('stillZoom100Btn').addEventListener('click', () => {
        stillPanX = 0;
        stillPanY = 0;
        setStillZoom(100, 0, 0);
      });
    }

    if ($('stillZoomResetBtn')) {
      $('stillZoomResetBtn').addEventListener('click', () => {
        stillPanX = 0;
        stillPanY = 0;
        setStillZoom(DEFAULT_STILL_ZOOM_PCT, 0, 0);
      });
    }

    const previewWrapEl = $('previewStageWrap');
    if (previewWrapEl) {
      previewWrapEl.addEventListener('wheel', (e) => {
        if (!previewStillMode) return;
        e.preventDefault();
        const rect = previewWrapEl.getBoundingClientRect();
        const focalX = (e.clientX - rect.left) - rect.width / 2;
        const focalY = (e.clientY - rect.top) - rect.height / 2;
        const factor = e.deltaY < 0 ? 1.12 : (1 / 1.12);
        const rawNext = Math.round(stillZoomPct * factor);
        const nextPct = rawNext === stillZoomPct
          ? stillZoomPct + (e.deltaY < 0 ? 5 : -5)
          : rawNext;
        setStillZoom(nextPct, focalX, focalY);
      }, { passive: false });

      let activePanPointer = null;
      let panStartX = 0;
      let panStartY = 0;
      let panOriginX = 0;
      let panOriginY = 0;

      previewWrapEl.addEventListener('pointerdown', (e) => {
        if (!previewStillMode || e.button !== 0) return;
        activePanPointer = e.pointerId;
        panStartX = e.clientX;
        panStartY = e.clientY;
        panOriginX = stillPanX;
        panOriginY = stillPanY;
        previewWrapEl.classList.add('panning');
        try { previewWrapEl.setPointerCapture(e.pointerId); } catch (_) {}
      });

      previewWrapEl.addEventListener('pointermove', (e) => {
        if (!previewStillMode || activePanPointer !== e.pointerId) return;
        const dx = e.clientX - panStartX;
        const dy = e.clientY - panStartY;
        const clamped = clampStillPan(panOriginX + dx, panOriginY + dy, stillZoomPct);
        stillPanX = clamped.x;
        stillPanY = clamped.y;
        const stageEl = $('previewStage');
        if (stageEl) {
          stageEl.style.transform = (stillPanX !== 0 || stillPanY !== 0)
            ? `translate3d(${stillPanX.toFixed(1)}px, ${stillPanY.toFixed(1)}px, 0)`
            : '';
        }
      });

      const endPan = (e) => {
        if (activePanPointer !== e.pointerId) return;
        activePanPointer = null;
        previewWrapEl.classList.remove('panning');
        try { previewWrapEl.releasePointerCapture(e.pointerId); } catch (_) {}
      };
      previewWrapEl.addEventListener('pointerup', endPan);
      previewWrapEl.addEventListener('pointercancel', endPan);

      previewWrapEl.addEventListener('dblclick', () => {
        if (!previewStillMode) return;
        stillPanX = 0;
        stillPanY = 0;
        applyPreviewViewport();
      });
    }

    $('testLiveBtn').addEventListener('click', async () => {
      const payload = {
        eventType: 'chat',
        role: previewTarget.type === 'role' ? previewTarget.key : 'sub',
        username: previewTarget.type === 'user' ? previewTarget.key : ($('simUsername').value || 'testviewer'),
        message: 'Live Overlay Test!'
      };
      try {
        await apiJson('/api/test/trigger', { method: 'POST', body: JSON.stringify(payload) });
        showToast('Sent test sprite to live OBS overlay!');
      } catch (err) {
        showToast(err.message);
      }
    });

    $('simFireBtn').addEventListener('click', async () => {
      try {
        await apiJson('/api/test/trigger', {
          method: 'POST',
          body: JSON.stringify({
            eventType: $('simEventType').value,
            role: $('simRole').value,
            username: $('simUsername').value.trim() || 'testviewer',
            bits: Number($('simBits').value) || 100,
            message: $('simMessage').value
          })
        });
        showToast('Simulated event fired to overlay!');
      } catch (err) {
        showToast(err.message);
      }
    });

    setupUploadZone('baseUploadZone', 'baseUploadInput', 'bases');
    setupUploadZone('accUploadZone', 'accUploadInput', 'accessories');
  }

  async function saveConfig() {
    try {
      config = await apiJson('/api/config', {
        method: 'PUT',
        body: JSON.stringify(config)
      });
      markDirty(false);
      renderAll();
      showToast('Settings saved & applied live!');
    } catch (err) {
      showToast(`Save failed: ${err.message}`);
    }
  }

  async function clearLiveOverlay() {
    try {
      await apiJson('/api/overlay/clear', { method: 'POST', body: '{}' });
      showToast('Cleared active sprites');
    } catch (err) {
      showToast(err.message);
    }
  }

  async function loadAssets() {
    assets = await apiJson('/api/assets');
    if (config) {
      renderAll();
    }
  }

  function connectSse() {
    const badge = $('serverBadge');
    const es = new EventSource('/api/events');

    es.addEventListener('init', (ev) => {
      badge.textContent = 'Live Server Connected';
      badge.className = 'badge ok';
      try {
        const data = JSON.parse(ev.data);
        if (data.obsStatus) obsStatus = data.obsStatus;
        if (Array.isArray(data.sessionSprites)) {
          updateSessionBadge(data.sessionSprites.length, data.sessionSprites.map(s => s.username));
        }
        if (data.config && !dirty) {
          config = data.config;
          renderAll();
          updatePreview(true);
        } else {
          renderObsStatus();
        }
      } catch (_) {}
    });

    es.addEventListener('obs-status', (ev) => {
      try {
        obsStatus = JSON.parse(ev.data);
        renderObsStatus();
      } catch (_) {}
    });

    es.addEventListener('session-updated', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        updateSessionBadge(data.count || 0, Array.isArray(data.users) ? data.users : undefined);
      } catch (_) {}
    });

    es.addEventListener('assets-updated', (ev) => {
      try {
        assets = JSON.parse(ev.data);
        if (config) renderAll();
      } catch (_) {}
    });

    es.onerror = () => {
      badge.textContent = 'Server Disconnected';
      badge.className = 'badge err';
      es.close();
      setTimeout(connectSse, 2500);
    };
  }

  async function init() {
    if (window.location.protocol === 'file:') {
      $('serverBadge').textContent = 'Run npm start first';
      $('serverBadge').className = 'badge err';
      return;
    }

    if (window.OverlayMovement) {
      previewStage = new window.OverlayMovement.SpriteStage({
        container: $('previewStage'),
        previewMode: true,
        referenceWidth: 1920
      });
      if (typeof ResizeObserver === 'function' && $('previewStage')) {
        let lastPreviewWidth = 0;
        const ro = new ResizeObserver((entries) => {
          const w = Math.round(entries[0]?.contentRect?.width || 0);
          if (w > 0 && Math.abs(w - lastPreviewWidth) > 4) {
            lastPreviewWidth = w;
            if (config) updatePreview(true);
          }
        });
        ro.observe($('previewStage'));
      }
    }

    if (typeof ResizeObserver === 'function' && $('topbar')) {
      const updateTopbarHeight = () => {
        const h = Math.ceil($('topbar').getBoundingClientRect().height || 118);
        document.documentElement.style.setProperty('--topbar-height', `${h}px`);
      };
      updateTopbarHeight();
      new ResizeObserver(updateTopbarHeight).observe($('topbar'));
    }

    bindStaticInputs();

    try {
      const [cfg, assetData, obsData] = await Promise.all([
        apiJson('/api/config'),
        apiJson('/api/assets'),
        apiJson('/api/obs/status')
      ]);
      config = cfg;
      assets = assetData;
      obsStatus = obsData;
      renderAll();
      updatePreview(true);
    } catch (err) {
      showToast(`Failed to load config: ${err.message}`);
    }

    connectSse();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
