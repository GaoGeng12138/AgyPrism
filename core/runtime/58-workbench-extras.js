  // 工作台增强模块：快捷提示词胶囊、隐私脱敏模式与自动切换主题
  (function initWorkbenchExtras() {
    if (typeof IS_SWARM_PLUGIN_FRAME !== 'undefined' && IS_SWARM_PLUGIN_FRAME) return;

    if (typeof window.__ag_cleanup_workbench_extras === 'function') {
      try { window.__ag_cleanup_workbench_extras(); } catch (e) {}
    }

    const PALETTE_ID = 'ag-prompt-palette';
    const QUICK_PALETTE_ID = 'ag-quick-palette';
    const TOAST_ID = 'ag-workbench-toast';

    function normalizePrivacyMode(raw) {
      if (raw === true) return 'light';
      if (raw === false || raw == null) return 'off';
      const s = String(raw).trim().toLowerCase();
      if (s === 'deep' || s === '2' || s === 'full' || s === 'strict') return 'deep';
      if (s === 'light' || s === '1' || s === 'true' || s === 'soft' || s === 'mild') return 'light';
      return 'off';
    }

    let privacyMode = normalizePrivacyMode(boot && boot.privacyMode);
    let taskNotifySound = !boot || boot.taskNotifySound !== false;
    let taskNotifyDesktop = !boot || boot.taskNotifyDesktop !== false;
    let sendEffectEnabled = !boot || boot.sendEffect !== false;
    let introAnimationEnabled = !boot || boot.introAnimation !== false;
    let adaptivePowerEnabled = !boot || boot.adaptivePower !== false;
    let dynamicBgEnabled = !boot || boot.dynamicBackground !== false;
    let telemetryLayout = boot && boot.telemetryLayout === 'detailed' ? 'detailed' : 'compact';
    let autoThemeCfg = boot && boot.autoTheme && typeof boot.autoTheme === 'object' ? boot.autoTheme : {};
    let promptList = Array.isArray(boot && boot.prompts) ? boot.prompts : [];

    window.__ag_task_notify_sound = taskNotifySound;
    window.__ag_task_notify_desktop = taskNotifyDesktop;
    window.__ag_send_effect_enabled = sendEffectEnabled;
    window.__ag_intro_animation_enabled = introAnimationEnabled;
    window.__ag_adaptive_power = adaptivePowerEnabled;

    let quickSelectedIdx = 0;
    let quickFiltered = [];

    let autoThemeTimer = null;
    let lastAutoThemeApplied = '';
    let toastTimer = null;

    let paletteSelectedIdx = 0;
    let paletteFiltered = [];
    let paletteAnchorEl = null;
    let paletteTriggeredByPrefix = false;

    function escapeHtml(raw) {
      return String(raw || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function showWorkbenchToast(msg) {
      if (!document.body || !msg) return;
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      let el = document.getElementById(TOAST_ID);
      if (!el) {
        el = document.createElement('div');
        el.id = TOAST_ID;
        el.className = 'ag-mq-toast';
        el.setAttribute('data-ag-no-i18n', '1');
        document.body.appendChild(el);
      }
      el.textContent = msg;
      toastTimer = setTimeout(() => {
        toastTimer = null;
        const cur = document.getElementById(TOAST_ID);
        if (cur) cur.remove();
      }, 2400);
    }

    // 1. 隐私脱敏模式（分级：off / light / deep，纯 CSS 零运行时开销）
    function applyPrivacyMode(mode, silent) {
      privacyMode = normalizePrivacyMode(mode);
      try {
        if (privacyMode === 'off') {
          document.documentElement.removeAttribute('data-ag-privacy');
        } else {
          document.documentElement.setAttribute('data-ag-privacy', privacyMode);
        }
      } catch (e) {}
      if (!silent) {
        const tip =
          privacyMode === 'light'
            ? '隐私脱敏：轻度（侧栏、路径与配额） (Alt+Shift+P)'
            : privacyMode === 'deep'
              ? '隐私脱敏：深度（含当前对话，悬停查看） (Alt+Shift+P)'
              : '已关闭隐私脱敏模式';
        showWorkbenchToast(tip);
      }
    }
    applyPrivacyMode(privacyMode, true);

    // 2. 快捷提示词模糊搜索胶囊
    function isPromptPaletteEnabled() {
      return typeof MODULES === 'object' && MODULES ? MODULES.promptPalette !== false : true;
    }

    function findActiveComposer() {
      const active = document.activeElement;
      if (active && (active.tagName === 'TEXTAREA' || active.isContentEditable)) {
        return active;
      }
      const box = document.getElementById(SELECTORS.inputBoxId || 'antigravity.agentSidePanelInputBox');
      if (box) {
        const ed = box.querySelector('[contenteditable="true"], textarea');
        if (ed) return ed;
      }
      return document.querySelector('[data-lexical-editor="true"], [contenteditable="true"]');
    }

    function closePromptPalette() {
      const el = document.getElementById(PALETTE_ID);
      if (el) {
        el.removeAttribute('data-visible');
      }
      paletteAnchorEl = null;
      paletteTriggeredByPrefix = false;
    }

    function insertPromptTemplate(item) {
      if (!item || !item.content) return;
      const target = paletteAnchorEl && paletteAnchorEl.isConnected ? paletteAnchorEl : findActiveComposer();
      const selText = (() => {
        try {
          const s = window.getSelection ? String(window.getSelection() || '').trim() : '';
          return s;
        } catch (e) {
          return '';
        }
      })();
      const finalText = String(item.content).replace(/\{\{selection\}\}/g, selText);
      const stripTrigger = paletteTriggeredByPrefix;
      closePromptPalette();
      if (!target) {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(finalText);
            showWorkbenchToast('已复制到剪贴板：' + item.title);
          }
        } catch (e) {}
        return;
      }
      try {
        target.focus();
        if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') {
          const val = target.value || '';
          const start = typeof target.selectionStart === 'number' ? target.selectionStart : val.length;
          const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : val.length;
          const cutStart = stripTrigger && start >= 2 && val.slice(start - 2, start) === ';;' ? start - 2 : start;
          target.value = val.slice(0, cutStart) + finalText + val.slice(end);
          const nextPos = cutStart + finalText.length;
          target.setSelectionRange(nextPos, nextPos);
          target.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          if (stripTrigger && typeof document.execCommand === 'function') {
            document.execCommand('delete', false);
            document.execCommand('delete', false);
          }
          if (typeof document.execCommand === 'function') {
            document.execCommand('insertText', false, finalText);
          }
        }
      } catch (e) {
        showWorkbenchToast('插入提示词失败，请重试');
      }
    }

    function renderPromptPaletteList(query) {
      const el = document.getElementById(PALETTE_ID);
      if (!el) return;
      const listEl = el.querySelector('.ag-pp-list');
      if (!listEl) return;
      const q = String(query || '').trim().toLowerCase();
      paletteFiltered = (Array.isArray(promptList) ? promptList : []).filter((it) => {
        if (!q) return true;
        return (
          String(it.title || '').toLowerCase().includes(q) ||
          String(it.trigger || '').toLowerCase().includes(q) ||
          String(it.content || '').toLowerCase().includes(q)
        );
      });
      if (paletteSelectedIdx >= paletteFiltered.length) paletteSelectedIdx = 0;
      if (paletteFiltered.length === 0) {
        listEl.innerHTML = '<div class="ag-pp-empty">未找到匹配的快捷提示词，可在 AgyPrism Studio 设置中添加</div>';
        return;
      }
      let html = '';
      for (let i = 0; i < paletteFiltered.length; i++) {
        const it = paletteFiltered[i];
        const cls = i === paletteSelectedIdx ? 'ag-pp-item is-selected' : 'ag-pp-item';
        const trig = it.trigger ? '<span class="ag-pp-trigger">;;' + escapeHtml(it.trigger) + '</span>' : '';
        html +=
          '<button type="button" class="' + cls + '" data-pp-idx="' + i + '">' +
          '<div class="ag-pp-row"><span class="ag-pp-title">' + escapeHtml(it.title) + '</span>' + trig + '</div>' +
          '<div class="ag-pp-preview">' + escapeHtml(String(it.content || '').replace(/\s+/g, ' ')) + '</div>' +
          '</button>';
      }
      listEl.innerHTML = html;
    }

    function openPromptPalette(anchor, triggeredByPrefix) {
      if (!isPromptPaletteEnabled() || !document.body) return;
      paletteAnchorEl = anchor || findActiveComposer();
      paletteTriggeredByPrefix = Boolean(triggeredByPrefix);
      paletteSelectedIdx = 0;

      let el = document.getElementById(PALETTE_ID);
      if (!el) {
        el = document.createElement('div');
        el.id = PALETTE_ID;
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-label', '快捷提示词胶囊');
        el.setAttribute('data-ag-no-i18n', '1');
        el.innerHTML =
          '<div class="ag-pp-head">' +
          '<input type="text" class="ag-pp-input" placeholder="搜索提示词标题、短码或内容…" />' +
          '<span class="ag-pp-hint">↑↓ 选择 · Enter 插入</span>' +
          '</div>' +
          '<div class="ag-pp-list"></div>';
        const input = el.querySelector('.ag-pp-input');
        input.addEventListener('input', () => {
          paletteSelectedIdx = 0;
          renderPromptPaletteList(input.value);
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            closePromptPalette();
            if (paletteAnchorEl && paletteAnchorEl.isConnected) paletteAnchorEl.focus();
            return;
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (paletteFiltered.length > 0) {
              paletteSelectedIdx = (paletteSelectedIdx + 1) % paletteFiltered.length;
              renderPromptPaletteList(input.value);
            }
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (paletteFiltered.length > 0) {
              paletteSelectedIdx = (paletteSelectedIdx - 1 + paletteFiltered.length) % paletteFiltered.length;
              renderPromptPaletteList(input.value);
            }
            return;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            if (paletteFiltered[paletteSelectedIdx]) {
              insertPromptTemplate(paletteFiltered[paletteSelectedIdx]);
            }
          }
        });
        el.addEventListener('click', (e) => {
          const btn = e.target && e.target.closest ? e.target.closest('[data-pp-idx]') : null;
          if (!btn) return;
          const idx = Number(btn.getAttribute('data-pp-idx'));
          if (paletteFiltered[idx]) insertPromptTemplate(paletteFiltered[idx]);
        });
        document.body.appendChild(el);
      }

      const input = el.querySelector('.ag-pp-input');
      if (input) input.value = '';
      renderPromptPaletteList('');

      const rect = paletteAnchorEl && paletteAnchorEl.getBoundingClientRect ? paletteAnchorEl.getBoundingClientRect() : null;
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const left = rect && rect.width > 0 ? Math.max(12, Math.min(rect.left, vw - 392)) : Math.round((vw - 380) / 2);
      const bottom = rect && rect.top > 180 ? Math.max(16, vh - rect.top + 10) : 96;
      el.style.left = left + 'px';
      el.style.bottom = bottom + 'px';
      el.setAttribute('data-visible', '1');
      if (input) setTimeout(() => input.focus(), 0);
    }

    function patchConfigRemote(patch) {
      if (!patch || typeof patch !== 'object') return;
      if (typeof window.__agPatchConfig === 'function') {
        try { window.__agPatchConfig(JSON.stringify(patch)); } catch (e) {}
      }
    }

    function sendCompactCommand() {
      const target = findActiveComposer();
      if (!target) {
        showWorkbenchToast('未找到对话输入框，请先打开一个会话');
        return;
      }
      try {
        target.focus();
        if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') {
          target.value = '/compact';
          target.dispatchEvent(new Event('input', { bubbles: true }));
        } else if (typeof document.execCommand === 'function') {
          document.execCommand('selectAll', false);
          document.execCommand('insertText', false, '/compact');
        }
        setTimeout(() => {
          const ev = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true });
          target.dispatchEvent(ev);
        }, 30);
        showWorkbenchToast('已填入 /compact 上下文压缩指令');
      } catch (e) {
        showWorkbenchToast('填入 /compact 失败，请手动输入');
      }
    }

    // 3. AgyPrism 全局快捷命令面板（Alt+K，懒挂载单节点，关闭即彻底卸载 DOM）
    function closeQuickPalette() {
      const el = document.getElementById(QUICK_PALETTE_ID);
      if (el) el.remove();
      quickFiltered = [];
      quickSelectedIdx = 0;
    }

    function buildQuickCommands() {
      const cmds = [];
      const curTheme = document.documentElement.getAttribute('data-ag-theme') || (boot && boot.theme) || 'washi';
      const themes = Array.isArray(boot && boot.themes) ? boot.themes : [];

      cmds.push({
        id: 'privacy-cycle',
        group: '工作台',
        title: '切换隐私脱敏模式',
        desc: '当前：' + (privacyMode === 'deep' ? '深度' : privacyMode === 'light' ? '轻度' : '关闭') + '（Alt+Shift+P）',
        keywords: 'privacy 隐私 脱敏 模糊 录屏',
        run: () => {
          const nextMode = privacyMode === 'off' ? 'light' : privacyMode === 'light' ? 'deep' : 'off';
          applyPrivacyMode(nextMode, false);
          patchConfigRemote({ privacyMode: nextMode });
        }
      });
      cmds.push({
        id: 'share-ledger',
        group: '分享卡片',
        title: '导出今日用量战报卡片（自动脱敏）',
        desc: '使用当前主题美学渲染 PNG 并复制到剪贴板',
        keywords: 'share ledger 战报 分享 卡片 统计 导出',
        run: () => {
          if (window.__ag_share_card && typeof window.__ag_share_card.exportLedgerCard === 'function') {
            window.__ag_share_card.exportLedgerCard(showWorkbenchToast);
          }
        }
      });
      cmds.push({
        id: 'share-chat',
        group: '分享卡片',
        title: '导出当前对话精选卡片（自动脱敏）',
        desc: '优先截取当前选中文本，自动隐藏路径与密钥',
        keywords: 'share chat conversation 对话 分享 卡片 脱敏 截图',
        run: () => {
          if (window.__ag_share_card && typeof window.__ag_share_card.exportConversationCard === 'function') {
            window.__ag_share_card.exportConversationCard(showWorkbenchToast);
          }
        }
      });
      cmds.push({
        id: 'prompt-palette',
        group: '工作台',
        title: '打开快捷提示词胶囊',
        desc: '模糊搜索并插入常用提示词模板（Alt+/ 或 ;;）',
        keywords: 'prompt template 提示词 胶囊 模板',
        run: () => {
          setTimeout(() => openPromptPalette(findActiveComposer(), false), 16);
        }
      });
      cmds.push({
        id: 'toggle-paste-chips',
        group: '工作台',
        title: window.__ag_paste_chips_enabled === false ? '开启粘贴长文本自动折叠芯片' : '关闭粘贴长文本自动折叠芯片',
        desc: '粘贴大段日志/JSON 时自动折叠为紧凑胶囊，发送时无缝还原',
        keywords: 'paste chip fold 粘贴 折叠 芯片 长文本 日志',
        run: () => {
          const next = window.__ag_paste_chips_enabled === false;
          if (window.__ag_paste_chips_api && typeof window.__ag_paste_chips_api.setEnabled === 'function') {
            window.__ag_paste_chips_api.setEnabled(next);
          } else {
            window.__ag_paste_chips_enabled = next;
          }
          showWorkbenchToast(next ? '已开启粘贴长文本自动折叠芯片' : '已关闭粘贴长文本自动折叠芯片');
        }
      });
      cmds.push({
        id: 'compact-now',
        group: '上下文',
        title: '执行 /compact 压缩当前对话上下文',
        desc: '快速释放长对话 Token 水位',
        keywords: 'compact 压缩 上下文 token 瘦身',
        run: sendCompactCommand
      });
      cmds.push({
        id: 'toggle-dynamic-bg',
        group: '性能与视觉',
        title: dynamicBgEnabled ? '暂停动态背景（定格省电）' : '开启 WebGL2 动态背景',
        desc: '当前：' + (dynamicBgEnabled ? '运行中' : '已定格静态'),
        keywords: 'dynamic background webgl 动态 背景 省电 暂停',
        run: () => {
          dynamicBgEnabled = !dynamicBgEnabled;
          if (typeof window.__ag_apply_scene_prefs === 'function') {
            window.__ag_apply_scene_prefs({ dynamicBackground: dynamicBgEnabled });
          }
          patchConfigRemote({ dynamicBackground: dynamicBgEnabled });
          showWorkbenchToast(dynamicBgEnabled ? '已开启动态背景' : '已定格为静态背景（零 GPU 占用）');
        }
      });
      cmds.push({
        id: 'toggle-adaptive-power',
        group: '性能与视觉',
        title: adaptivePowerEnabled ? '关闭离电 / 低帧自适应省电' : '开启离电 / 低帧自适应省电',
        desc: '当前：' + (adaptivePowerEnabled ? '已开启（离电低电量自动停帧）' : '已关闭'),
        keywords: 'power battery fps 省电 离电 电池 自适应',
        run: () => {
          adaptivePowerEnabled = !adaptivePowerEnabled;
          window.__ag_adaptive_power = adaptivePowerEnabled;
          if (typeof window.__ag_apply_scene_prefs === 'function') {
            window.__ag_apply_scene_prefs({ adaptivePower: adaptivePowerEnabled });
          }
          patchConfigRemote({ adaptivePower: adaptivePowerEnabled });
          showWorkbenchToast(adaptivePowerEnabled ? '已开启离电/低帧自适应省电' : '已关闭自适应省电');
        }
      });
      cmds.push({
        id: 'toggle-send-effect',
        group: '性能与视觉',
        title: sendEffectEnabled ? '关闭消息发送动效与输入岛流光' : '开启消息发送动效与输入岛流光',
        desc: '当前：' + (sendEffectEnabled ? '已开启' : '已关闭'),
        keywords: 'send effect glow 发送 动效 流光',
        run: () => {
          sendEffectEnabled = !sendEffectEnabled;
          window.__ag_send_effect_enabled = sendEffectEnabled;
          if (typeof window.__ag_sync_send_effect_state === 'function') {
            window.__ag_sync_send_effect_state(sendEffectEnabled);
          }
          patchConfigRemote({ sendEffect: sendEffectEnabled });
          showWorkbenchToast(sendEffectEnabled ? '已开启消息发送主题光效' : '已关闭消息发送主题光效');
        }
      });
      cmds.push({
        id: 'replay-intro-animation',
        group: '性能与视觉',
        title: '重播进入 Antigravity 开场动画',
        desc: '立即预览当前主题配对的棱镜粒子汇聚与光圈揭幕动效',
        keywords: 'intro splash entrance animation 开场 动画 进入 预览 重播',
        run: () => {
          if (typeof window.__ag_play_intro_animation === 'function') {
            window.__ag_play_intro_animation({ force: true });
          }
        }
      });
      cmds.push({
        id: 'toggle-intro-animation',
        group: '性能与视觉',
        title: introAnimationEnabled ? '关闭进入 Antigravity 开场动画' : '开启进入 Antigravity 开场动画',
        desc: '当前：' + (introAnimationEnabled ? '已开启（每窗口首次进入播放）' : '已关闭'),
        keywords: 'intro splash entrance animation 开场 动画 进入',
        run: () => {
          introAnimationEnabled = !introAnimationEnabled;
          window.__ag_intro_animation_enabled = introAnimationEnabled;
          if (typeof window.__ag_sync_intro_animation_state === 'function') {
            window.__ag_sync_intro_animation_state(introAnimationEnabled);
          }
          patchConfigRemote({ introAnimation: introAnimationEnabled });
          showWorkbenchToast(introAnimationEnabled ? '已开启进入 Antigravity 开场动画' : '已关闭进入 Antigravity 开场动画');
        }
      });
      cmds.push({
        id: 'toggle-layout',
        group: '遥测',
        title: telemetryLayout === 'detailed' ? '状态栏切换为精简布局' : '状态栏切换为详细布局',
        desc: '当前：' + (telemetryLayout === 'detailed' ? '详细（含输出 Token）' : '精简'),
        keywords: 'telemetry layout 状态栏 精简 详细',
        run: () => {
          telemetryLayout = telemetryLayout === 'detailed' ? 'compact' : 'detailed';
          if (typeof window.__ag_apply_prefs === 'function') {
            window.__ag_apply_prefs({ telemetryLayout });
          }
          patchConfigRemote({ telemetryLayout });
          showWorkbenchToast('状态栏已切换为' + (telemetryLayout === 'detailed' ? '详细布局' : '精简布局'));
        }
      });
      cmds.push({
        id: 'toggle-desktop-notify',
        group: '提醒',
        title: taskNotifyDesktop ? '关闭长任务跨桌面原生通知' : '开启长任务跨桌面原生通知',
        desc: '切屏或最小化时提醒完成、等待审批与异常中断',
        keywords: 'notify desktop alert 通知 提醒 审批 桌面',
        run: () => {
          taskNotifyDesktop = !taskNotifyDesktop;
          window.__ag_task_notify_desktop = taskNotifyDesktop;
          patchConfigRemote({ taskNotifyDesktop });
          showWorkbenchToast(taskNotifyDesktop ? '已开启跨桌面任务通知' : '已关闭跨桌面任务通知');
        }
      });
      cmds.push({
        id: 'test-desktop-notify',
        group: '提醒',
        title: '发送测试桌面通知',
        desc: '验证系统原生通知与主题微音效是否正常触达',
        keywords: 'test notify 测试 通知 桌面',
        run: () => {
          if (typeof window.__agNotifyDesktop === 'function') {
            try {
              window.__agNotifyDesktop(JSON.stringify({
                kind: 'done',
                title: 'AgyPrism 桌面通知测试',
                body: '长任务完成、等待审批或异常中断时将通过此通道提醒你',
                force: true
              }));
            } catch (e) {}
          }
          showWorkbenchToast('已发送测试桌面通知');
        }
      });

      for (let i = 0; i < themes.length; i++) {
        const th = themes[i];
        if (!th || !th.id) continue;
        const active = th.id === curTheme;
        cmds.push({
          id: 'theme-' + th.id,
          group: '切换主题',
          title: '切换主题：' + (th.name || th.id) + (active ? '（当前）' : ''),
          desc: th.tagline || th.id,
          keywords: 'theme 主题 ' + th.id + ' ' + (th.name || ''),
          run: () => {
            if (typeof window.__ag_apply_theme === 'function') {
              try { window.__ag_apply_theme(th.id); } catch (e) {}
            }
            patchConfigRemote({ theme: th.id });
            showWorkbenchToast('已切换主题：' + (th.name || th.id));
          }
        });
      }
      return cmds;
    }

    function renderQuickPaletteList(query) {
      const el = document.getElementById(QUICK_PALETTE_ID);
      if (!el) return;
      const listEl = el.querySelector('.ag-qp-list');
      if (!listEl) return;
      const q = String(query || '').trim().toLowerCase();
      const all = buildQuickCommands();
      quickFiltered = all.filter((c) => {
        if (!q) return true;
        const hay = (c.title + ' ' + c.desc + ' ' + c.group + ' ' + (c.keywords || '')).toLowerCase();
        return q.split(/\s+/).every((tok) => hay.includes(tok));
      });
      if (quickSelectedIdx >= quickFiltered.length) quickSelectedIdx = 0;
      if (quickFiltered.length === 0) {
        listEl.innerHTML = '<div class="ag-pp-empty">未找到匹配的 AgyPrism 命令</div>';
        return;
      }
      let html = '';
      for (let i = 0; i < quickFiltered.length; i++) {
        const it = quickFiltered[i];
        const cls = i === quickSelectedIdx ? 'ag-pp-item ag-qp-item is-selected' : 'ag-pp-item ag-qp-item';
        html +=
          '<button type="button" class="' + cls + '" data-qp-idx="' + i + '">' +
          '<div class="ag-pp-row"><span class="ag-pp-title">' + escapeHtml(it.title) + '</span>' +
          '<span class="ag-pp-trigger">' + escapeHtml(it.group) + '</span></div>' +
          '<div class="ag-pp-preview">' + escapeHtml(it.desc) + '</div>' +
          '</button>';
      }
      listEl.innerHTML = html;
    }

    function openQuickPalette() {
      if (!document.body) return;
      closePromptPalette();
      const existing = document.getElementById(QUICK_PALETTE_ID);
      if (existing) {
        closeQuickPalette();
        return;
      }
      quickSelectedIdx = 0;
      const el = document.createElement('div');
      el.id = QUICK_PALETTE_ID;
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-label', 'AgyPrism 快捷命令面板');
      el.setAttribute('data-ag-no-i18n', '1');
      el.innerHTML =
        '<div class="ag-pp-head">' +
        '<input type="text" class="ag-pp-input" placeholder="输入命令：切换主题、脱敏、省电、分享卡片、/compact…" />' +
        '<span class="ag-pp-hint">Alt+K · ↑↓ Enter</span>' +
        '</div>' +
        '<div class="ag-pp-list ag-qp-list"></div>';
      const input = el.querySelector('.ag-pp-input');
      input.addEventListener('input', () => {
        quickSelectedIdx = 0;
        renderQuickPaletteList(input.value);
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeQuickPalette();
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (quickFiltered.length > 0) {
            quickSelectedIdx = (quickSelectedIdx + 1) % quickFiltered.length;
            renderQuickPaletteList(input.value);
          }
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (quickFiltered.length > 0) {
            quickSelectedIdx = (quickSelectedIdx - 1 + quickFiltered.length) % quickFiltered.length;
            renderQuickPaletteList(input.value);
          }
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          const cmd = quickFiltered[quickSelectedIdx];
          closeQuickPalette();
          if (cmd && typeof cmd.run === 'function') cmd.run();
        }
      });
      el.addEventListener('click', (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('[data-qp-idx]') : null;
        if (!btn) return;
        const idx = Number(btn.getAttribute('data-qp-idx'));
        const cmd = quickFiltered[idx];
        closeQuickPalette();
        if (cmd && typeof cmd.run === 'function') cmd.run();
      });
      document.body.appendChild(el);
      renderQuickPaletteList('');
      setTimeout(() => input.focus(), 0);
    }

    // 纯函数：三段式昼夜节律主题计算（日间 / 夜间 / 深夜护眼，兼容跨午夜与两段式配置）
    function resolveCircadianTheme(cfg, hour) {
      if (!cfg || typeof cfg !== 'object' || !cfg.scheduleEnabled) return '';
      const h = ((Math.floor(Number(hour)) % 24) + 24) % 24;
      const dayStart = Number.isFinite(Number(cfg.dayStartHour)) ? Math.max(0, Math.min(23, Math.floor(Number(cfg.dayStartHour)))) : 7;
      const nightStart = Number.isFinite(Number(cfg.nightStartHour)) ? Math.max(0, Math.min(23, Math.floor(Number(cfg.nightStartHour)))) : 19;
      const lateTheme = String(cfg.lateNightTheme || '').trim();
      const lateStart = Number.isFinite(Number(cfg.lateNightStartHour)) ? Math.max(0, Math.min(23, Math.floor(Number(cfg.lateNightStartHour)))) : 23;
      const dayTheme = String(cfg.dayTheme || '').trim();
      const nightTheme = String(cfg.nightTheme || '').trim();

      const inRange = (val, start, end) => {
        if (start === end) return false;
        return start < end ? val >= start && val < end : val >= start || val < end;
      };
      if (lateTheme && inRange(h, lateStart, dayStart)) {
        return lateTheme;
      }
      if (inRange(h, dayStart, nightStart)) {
        return dayTheme;
      }
      return nightTheme || lateTheme;
    }
    window.__ag_resolve_circadian_theme = resolveCircadianTheme;

    // 4. 按三段式昼夜节律与工作区自动切换主题
    function evaluateAutoTheme() {
      if (MODULES.theme === false || typeof window.__ag_apply_theme !== 'function') return;
      const cfg = autoThemeCfg;
      if (!cfg || typeof cfg !== 'object') return;
      let target = '';

      // 优先匹配工作区/窗口标题关键词规则
      const rules = Array.isArray(cfg.workspaceRules) ? cfg.workspaceRules : [];
      if (rules.length > 0) {
        const title = String(document.title || '').toLowerCase();
        const crumbEl = document.querySelector('[data-testid="breadcrumb-segment"]');
        const crumb = crumbEl ? String(crumbEl.textContent || '').toLowerCase() : '';
        const haystack = title + ' ' + crumb;
        for (let i = 0; i < rules.length; i++) {
          const r = rules[i];
          const kw = String(r && r.match || '').trim().toLowerCase();
          const th = String(r && r.theme || '').trim();
          if (kw && th && haystack.includes(kw)) {
            target = th;
            break;
          }
        }
      }

      // 其次按三段式昼夜节律（日间 / 夜间 / 深夜护眼）切换
      if (!target && cfg.scheduleEnabled) {
        target = resolveCircadianTheme(cfg, new Date().getHours());
      }

      if (!target) return;
      const current = document.documentElement.getAttribute('data-ag-theme') || '';
      if (target !== current && target !== lastAutoThemeApplied) {
        lastAutoThemeApplied = target;
        try { window.__ag_apply_theme(target); } catch (e) {}
      }
    }

    function syncAutoThemeTimer() {
      if (autoThemeTimer) {
        clearInterval(autoThemeTimer);
        autoThemeTimer = null;
      }
      const cfg = autoThemeCfg;
      const active = Boolean(
        cfg &&
        (cfg.scheduleEnabled || (Array.isArray(cfg.workspaceRules) && cfg.workspaceRules.length > 0))
      );
      if (!active) return;
      evaluateAutoTheme();
      autoThemeTimer = setInterval(() => {
        if (!document.hidden) evaluateAutoTheme();
      }, 60000);
    }
    syncAutoThemeTimer();

    // 全局快捷键与输入监听
    let lastSemicolonAt = 0;
    const onKeydown = (e) => {
      if (!e || e.isComposing) return;
      // Alt+K：打开 / 关闭 AgyPrism 全局快捷命令面板
      if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && String(e.key || '').toLowerCase() === 'k') {
        e.preventDefault();
        e.stopPropagation();
        openQuickPalette();
        return;
      }
      // Alt+Shift+P：循环切换隐私脱敏级别（关闭 -> 轻度 -> 深度 -> 关闭）
      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && String(e.key || '').toLowerCase() === 'p') {
        e.preventDefault();
        e.stopPropagation();
        const nextMode = privacyMode === 'off' ? 'light' : privacyMode === 'light' ? 'deep' : 'off';
        applyPrivacyMode(nextMode, false);
        return;
      }
      // Alt+/：打开快捷提示词胶囊
      if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === '/' || e.code === 'Slash')) {
        if (isPromptPaletteEnabled()) {
          e.preventDefault();
          e.stopPropagation();
          openPromptPalette(findActiveComposer(), false);
        }
        return;
      }
      // 在输入框内连续键入两次分号 ;; 呼出快捷提示词胶囊
      if (isPromptPaletteEnabled() && e.key === ';' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const t = e.target;
        const inEditor = t && (t.tagName === 'TEXTAREA' || t.isContentEditable);
        if (inEditor) {
          const now = Date.now();
          if (now - lastSemicolonAt <= 420) {
            lastSemicolonAt = 0;
            setTimeout(() => openPromptPalette(t, true), 16);
          } else {
            lastSemicolonAt = now;
          }
        }
      }
    };

    const onDocClick = (e) => {
      const pp = document.getElementById(PALETTE_ID);
      if (pp && pp.getAttribute('data-visible') === '1') {
        if (!pp.contains(e.target)) closePromptPalette();
      }
      const qp = document.getElementById(QUICK_PALETTE_ID);
      if (qp && !qp.contains(e.target)) {
        closeQuickPalette();
      }
    };

    window.addEventListener('keydown', onKeydown, true);
    document.addEventListener('click', onDocClick, true);

    window.__ag_apply_workbench_prefs = function (prefs) {
      if (!prefs || typeof prefs !== 'object') return;
      if (Object.prototype.hasOwnProperty.call(prefs, 'privacyMode')) {
        const next = normalizePrivacyMode(prefs.privacyMode);
        if (next !== privacyMode) {
          applyPrivacyMode(next, true);
        }
      }
      if (typeof prefs.taskNotifySound === 'boolean') {
        taskNotifySound = prefs.taskNotifySound;
        window.__ag_task_notify_sound = taskNotifySound;
      }
      if (typeof prefs.taskNotifyDesktop === 'boolean') {
        taskNotifyDesktop = prefs.taskNotifyDesktop;
        window.__ag_task_notify_desktop = taskNotifyDesktop;
      }
      if (typeof prefs.sendEffect === 'boolean') {
        sendEffectEnabled = prefs.sendEffect;
        window.__ag_send_effect_enabled = sendEffectEnabled;
        if (typeof window.__ag_sync_send_effect_state === 'function') {
          window.__ag_sync_send_effect_state(sendEffectEnabled);
        }
      }
      if (typeof prefs.introAnimation === 'boolean') {
        introAnimationEnabled = prefs.introAnimation;
        window.__ag_intro_animation_enabled = introAnimationEnabled;
        if (typeof window.__ag_sync_intro_animation_state === 'function') {
          window.__ag_sync_intro_animation_state(introAnimationEnabled);
        }
      }
      if (typeof prefs.adaptivePower === 'boolean') {
        adaptivePowerEnabled = prefs.adaptivePower;
        window.__ag_adaptive_power = adaptivePowerEnabled;
      }
      if (typeof prefs.dynamicBackground === 'boolean') {
        dynamicBgEnabled = prefs.dynamicBackground;
      }
      if (prefs.telemetryLayout === 'compact' || prefs.telemetryLayout === 'detailed') {
        telemetryLayout = prefs.telemetryLayout;
      }
      if (Object.prototype.hasOwnProperty.call(prefs, 'prompts') && Array.isArray(prefs.prompts)) {
        promptList = prefs.prompts;
        const ppEl = document.getElementById(PALETTE_ID);
        if (ppEl && ppEl.getAttribute('data-visible') === '1') {
          const ppInput = ppEl.querySelector('.ag-pp-input');
          renderPromptPaletteList(ppInput ? ppInput.value : '');
        }
      }
      if (Object.prototype.hasOwnProperty.call(prefs, 'autoTheme') && prefs.autoTheme && typeof prefs.autoTheme === 'object') {
        autoThemeCfg = prefs.autoTheme;
        lastAutoThemeApplied = '';
        syncAutoThemeTimer();
      }
    };

    window.__ag_cleanup_workbench_extras = function () {
      if (autoThemeTimer) {
        clearInterval(autoThemeTimer);
        autoThemeTimer = null;
      }
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      window.removeEventListener('keydown', onKeydown, true);
      document.removeEventListener('click', onDocClick, true);
      const pp = document.getElementById(PALETTE_ID);
      if (pp) pp.remove();
      closeQuickPalette();
      const t = document.getElementById(TOAST_ID);
      if (t) t.remove();
      try { document.documentElement.removeAttribute('data-ag-privacy'); } catch (e) {}
      window.__ag_resolve_circadian_theme = null;
      window.__ag_apply_workbench_prefs = null;
      window.__ag_cleanup_workbench_extras = null;
    };

    if (Array.isArray(window.__ag_cleanup_fns)) {
      window.__ag_cleanup_fns.push(() => {
        if (typeof window.__ag_cleanup_workbench_extras === 'function') {
          window.__ag_cleanup_workbench_extras();
        }
      });
    }
  })();
