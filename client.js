window.__ModuleLoader__.load({
  id: 'dsh-kado-safety',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const {
      SettingsForm, SettingsFormModel, SettingsValueField, settingsTextField, Modal, Button,
    } = require('@deepseek-ai/dsh-client-ui-primitives/client');

    const NS = 'kadoSafety';
    const SETTINGS_NS = 'kado-safety';
    const BUNDLE_NAME = 'dsh-kado-safety';
    const STATE_URL = '/kado-safety/users';
    const REFRESH_SECONDS = 5;
    const ACTIONS = {
      clearState: {
        path: '/kado-safety/users/clear-state',
        titleKey: 'clearStateTitle',
        descriptionKey: 'clearStateDescription',
        confirmKey: 'actionConfirmClear',
      },
      resetRecords: {
        path: '/kado-safety/users/reset',
        titleKey: 'resetRecordsTitle',
        descriptionKey: 'resetRecordsDescription',
        confirmKey: 'actionConfirmReset',
      },
      restoreBackup: {
        path: '/kado-safety/users/restore',
        titleKey: 'restoreBackupTitle',
        descriptionKey: 'restoreBackupDescription',
        confirmKey: 'actionConfirmRestore',
      },
    };

    const DICT = {
      zh: {
        summary: '虚拟用户池、重试次数、匹配主机与日志路径设置',
        sectionBasic: '基础设置',
        sectionAdvanced: '高级设置',
        hostsLabel: '匹配主机名',
        hostsHint: '请求发往这些主机（精确或子域匹配）时注入安全标识；多个用逗号分隔。',
        hostsInvalid: '请输入有效主机名，多个用逗号分隔。',
        countLabel: '虚拟用户数量',
        countHint: '池中轮询使用的安全标识数量；不足时自动随机补齐。',
        countInvalid: '请输入大于等于 1 的整数。',
        rotateModeLabel: '轮询方式',
        rotateModeHint: '轮询方式（默认）：仅当前用户请求失败（429/408/5xx/网络异常）时切换用户；每次请求：每次请求后切换用户。',
        rotateModeFailure: '当前用户请求失败',
        rotateModeRequest: '每次请求',
        maxAttemptsLabel: '最大尝试次数',
        maxAttemptsHint: '单次请求最多尝试次数（含首次）；0 表示自动管理，按虚拟用户数量 / 2 向上取整。',
        maxAttemptsInvalid: '请输入大于等于 0 的整数。',
        fieldLabel: '注入字段名',
        fieldHint: '写入请求体的字段名，默认 safety_identifier。',
        logFileLabel: '请求日志路径',
        logFileHint: 'JSONL 日志文件路径；用户状态文件 kado-users.json 保存在同目录。',
        invalidValue: '请输入有效值，或留空恢复默认。',
        overridden: '已覆盖',
        reset: '恢复默认',
        readOnly: '本部署的设置为只读。',
        unavailable: '该插件当前未加载，暂时无法配置。',
        save: '保存',
        saving: '保存中…',
        saveFailed: '本部署没有接受这些值，已保留供你修改。',
        statusTitle: '当前本地记录的用户状态',
        statusSubtitle: '来自状态文件 kado-users.json。',
        statusRefresh: '手动刷新',
        statusRefreshing: '刷新中…',
        statusAutoRefresh: '自动刷新',
        statusCountdown: '{seconds} 秒后自动刷新',
        statusPaused: '自动刷新已暂停',
        clearStateButton: '清除用户状态',
        resetRecordsButton: '完全重置记录',
        clearStateTitle: '清除用户状态',
        clearStateDescription: '确认将所有虚拟用户的状态恢复为默认值吗？将清除请求数、最近状态、429 记录与使用时间，保留用户名称与轮询游标。此操作无法撤销。',
        resetRecordsTitle: '完全重置记录',
        resetRecordsDescription: '确认完全重置记录吗？将清空用户状态表中的全部用户与轮询游标，下次请求会重新生成虚拟用户。此操作无法撤销。',
        actionCancel: '取消',
        actionConfirmClear: '确认清除',
        actionConfirmReset: '确认重置',
        actionWorking: '处理中…',
        actionClose: '关闭',
        actionFailed: '操作失败：',
        backupHint: '本地有 {time} 的备份，',
        backupRestoreLink: '可手动恢复',
        restoreBackupTitle: '恢复本地备份',
        restoreBackupDescription: '确认使用 {time} 的备份覆盖当前用户状态吗？当前用户记录将被替换，此操作无法撤销。',
        actionConfirmRestore: '确认恢复',
        statusLoading: '正在读取本地用户状态…',
        statusError: '读取用户状态失败：',
        statusEmpty: '还没有记录到任何虚拟用户。',
        statusPool: '用户池',
        statusMaxAttempts: '最大尝试次数',
        statusAuto: '自动，ceil(count / 2)',
        statusCursor: '轮询游标',
        statusLogFile: '日志路径',
        statusUpdated: '更新时间',
        colUser: '用户',
        colState: '状态',
        colRequests: '请求数',
        colConsecutive429: '连续 429',
        colLastUsed: '上次使用',
        colTodayTokens: '当日 Token',
        colTodayTokensHint: '估算值：汇总当日（UTC）请求日志中的 totalTokens',
        statusTooltipUnused: '该用户尚未使用过。',
        statusTooltipSkipped: 'HTTP 429：当日配额已耗尽或仍在冷却中，重置时间前会自动跳过该用户。重置时间：{time}',
        statusTooltipOk: '最近一次请求成功（HTTP {status}）。',
        statusTooltipOkCanceled: '最近一次请求成功（HTTP {status}），但响应流被调用方取消。',
        statusTooltipOkAborted: '最近一次请求成功（HTTP {status}），但请求被调用方中止。',
        statusTooltipOkError: '最近一次请求收到 HTTP {status}，但后续流处理发生异常。',
        statusTooltip429Ready: '最近一次请求返回 HTTP 429（配额受限）；已过重置时间，下次轮询可再次使用。重置时间：{time}',
        statusTooltipHttp: '最近一次请求返回 HTTP {status}。',
        statusTooltipHttpOutcome: '最近一次请求返回 HTTP {status}，结果：{outcome}。',
        statusTooltipOutcomeError: '最近一次请求未获得 HTTP 响应：网络异常。',
        statusTooltipOutcomeCanceled: '最近一次请求未获得 HTTP 响应：请求被取消。',
        statusTooltipOutcomeAborted: '最近一次请求未获得 HTTP 响应：请求被中止。',
        stateUnused: '未使用',
        stateSkipped: '429 跳过中',
        stateInactive: '池外',
        outcomeError: '网络异常',
        outcomeCanceled: '已取消',
        outcomeAborted: '已中止',
      },
      en: {
        summary: 'User pool, retry attempts, matched hosts, and log path settings',
        sectionBasic: 'Basic settings',
        sectionAdvanced: 'Advanced settings',
        hostsLabel: 'Matched hosts',
        hostsHint: 'Inject the safety identifier for requests to these hosts (exact or subdomain match); separate with commas.',
        hostsInvalid: 'Enter valid host names separated by commas.',
        countLabel: 'User pool size',
        countHint: 'Number of rotating safety identifiers; the pool is auto-filled when short.',
        countInvalid: 'Enter an integer greater than or equal to 1.',
        rotateModeLabel: 'Rotation mode',
        rotateModeHint: 'Rotation mode (default): switch users only when a request from the current user fails (429/408/5xx/network error). Every request: switch users after every request.',
        rotateModeFailure: 'On failure',
        rotateModeRequest: 'Every request',
        maxAttemptsLabel: 'Max attempts',
        maxAttemptsHint: 'Maximum attempts per request (including the first); 0 means auto (ceil(user pool size / 2)).',
        maxAttemptsInvalid: 'Enter an integer greater than or equal to 0.',
        fieldLabel: 'Injected field name',
        fieldHint: 'Request body field name; defaults to safety_identifier.',
        logFileLabel: 'Request log path',
        logFileHint: 'JSONL request log path; kado-users.json is stored in the same directory.',
        invalidValue: 'Enter a valid value, or leave blank to restore the default.',
        overridden: 'Overridden',
        reset: 'Reset to default',
        readOnly: 'This deployment stores settings read-only.',
        unavailable: 'This plugin is not loaded, so it cannot be configured right now.',
        save: 'Save',
        saving: 'Saving…',
        saveFailed: 'The deployment did not accept these values; they were left for you to correct.',
        statusTitle: 'Current locally recorded user status',
        statusSubtitle: 'From kado-users.json.',
        statusRefresh: 'Refresh now',
        statusRefreshing: 'Refreshing…',
        statusAutoRefresh: 'Auto refresh',
        statusCountdown: 'Auto refresh in {seconds}s',
        statusPaused: 'Auto refresh paused',
        clearStateButton: 'Clear user states',
        resetRecordsButton: 'Reset all records',
        clearStateTitle: 'Clear user states',
        clearStateDescription: 'Reset every virtual user to its default state? Requests, last status, 429 records, and last-used times will be cleared, while user names and the rotation cursor are kept. This cannot be undone.',
        resetRecordsTitle: 'Reset all records',
        resetRecordsDescription: 'Reset all records? Every user and the rotation cursor will be removed from the table, and new virtual users will be generated on the next request. This cannot be undone.',
        actionCancel: 'Cancel',
        actionConfirmClear: 'Clear states',
        actionConfirmReset: 'Reset records',
        actionWorking: 'Working…',
        actionClose: 'Close',
        actionFailed: 'Action failed: ',
        backupHint: 'Local backup from {time}, ',
        backupRestoreLink: 'restore manually',
        restoreBackupTitle: 'Restore local backup',
        restoreBackupDescription: 'Restore from the backup taken at {time}? Current user records will be replaced. This cannot be undone.',
        actionConfirmRestore: 'Restore backup',
        statusLoading: 'Loading local user status…',
        statusError: 'Failed to load user status: ',
        statusEmpty: 'No virtual users recorded yet.',
        statusPool: 'Pool size',
        statusMaxAttempts: 'Max attempts',
        statusAuto: 'auto, ceil(count / 2)',
        statusCursor: 'Cursor',
        statusLogFile: 'Log path',
        statusUpdated: 'Updated',
        colUser: 'User',
        colState: 'Status',
        colRequests: 'Requests',
        colConsecutive429: 'Consecutive 429',
        colLastUsed: 'Last used',
        colTodayTokens: 'Today tokens',
        colTodayTokensHint: 'Estimate: sum of totalTokens in today\'s (UTC) request log',
        statusTooltipUnused: 'This user has not been used yet.',
        statusTooltipSkipped: 'HTTP 429: daily allowance is exhausted or still cooling down; this user is skipped until the reset time. Reset time: {time}',
        statusTooltipOk: 'Last request succeeded (HTTP {status}).',
        statusTooltipOkCanceled: 'Last request succeeded (HTTP {status}), but the response stream was canceled by the caller.',
        statusTooltipOkAborted: 'Last request succeeded (HTTP {status}), but the request was aborted by the caller.',
        statusTooltipOkError: 'Last request received HTTP {status}, but later stream processing failed.',
        statusTooltip429Ready: 'Last request returned HTTP 429 (rate limited); the reset time has passed, so the user can be used again on the next rotation. Reset time: {time}',
        statusTooltipHttp: 'Last request returned HTTP {status}.',
        statusTooltipHttpOutcome: 'Last request returned HTTP {status}; result: {outcome}.',
        statusTooltipOutcomeError: 'Last request received no HTTP response: network error.',
        statusTooltipOutcomeCanceled: 'Last request received no HTTP response: request canceled.',
        statusTooltipOutcomeAborted: 'Last request received no HTTP response: request aborted.',
        stateUnused: 'Unused',
        stateSkipped: '429 skipped',
        stateInactive: 'Out of pool',
        outcomeError: 'Network error',
        outcomeCanceled: 'Canceled',
        outcomeAborted: 'Aborted',
      },
    };

    function intField(field, min) {
      return {
        field,
        format: value => (typeof value === 'number' ? String(value) : ''),
        parse: (text) => {
          const trimmed = text.trim();
          if (trimmed === '') return { kind: 'clear' };
          const value = Number(trimmed);
          if (!Number.isInteger(value) || value < min) return undefined;
          return { kind: 'set', value };
        },
      };
    }

    const rotateModeField = {
      field: 'rotateMode',
      format: value => (value === 'request' ? 'request' : 'failure'),
      parse: (text) => {
        const trimmed = text.trim();
        if (trimmed === '') return { kind: 'clear' };
        if (trimmed !== 'failure' && trimmed !== 'request') return undefined;
        return { kind: 'set', value: trimmed };
      },
    };

    const hostsField = {
      field: 'hosts',
      format: value => (Array.isArray(value) ? value.join(', ') : ''),
      parse: (text) => {
        const trimmed = text.trim();
        if (trimmed === '') return { kind: 'clear' };
        const hosts = trimmed.split(',').map(item => item.trim().toLowerCase()).filter(Boolean);
        if (hosts.length === 0 || hosts.some(host => !/^[a-z0-9.-]+$/i.test(host))) return undefined;
        return { kind: 'set', value: hosts };
      },
    };

    function formatTime(value) {
      if (!value) return '—';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return String(value);
      return date.toLocaleString();
    }

    function formatText(t, key, params) {
      return t(key).replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
    }

    function formatCompactTokens(value) {
      const n = Number(value) || 0;
      if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
      if (n >= 1_000) {
        const text = (n / 1_000).toFixed(1).replace(/\.0$/, '');
        return text === '1000' ? '1M' : `${text}K`;
      }
      return String(Math.round(n));
    }

    function describeUser(user, t) {
      if (user.skipped) {
        return {
          text: t('stateSkipped'),
          tone: 'warn',
          tooltip: formatText(t, 'statusTooltipSkipped', { time: formatTime(user.skipUntil || user.last429ResetAt) }),
        };
      }
      const outcomeMap = {
        error: t('outcomeError'),
        canceled: t('outcomeCanceled'),
        aborted: t('outcomeAborted'),
      };
      const status = typeof user.lastStatus === 'number' ? user.lastStatus : 0;
      const outcomeText = user.lastOutcome && outcomeMap[user.lastOutcome] ? outcomeMap[user.lastOutcome] : '';
      const parts = [];
      if (status > 0) parts.push(String(status));
      if (outcomeText) parts.push(outcomeText);
      if (parts.length === 0) {
        return { text: t('stateUnused'), tone: 'muted', tooltip: t('statusTooltipUnused') };
      }
      let tone = 'muted';
      if (status >= 400 || (status === 0 && user.lastOutcome === 'error')) tone = 'danger';
      else if (status >= 200 && status < 300) tone = 'ok';
      else if (status === 0 && user.lastOutcome) tone = 'warn';
      let tooltip;
      if (status === 0) {
        if (user.lastOutcome === 'error') tooltip = t('statusTooltipOutcomeError');
        else if (user.lastOutcome === 'canceled') tooltip = t('statusTooltipOutcomeCanceled');
        else if (user.lastOutcome === 'aborted') tooltip = t('statusTooltipOutcomeAborted');
        else tooltip = t('statusTooltipUnused');
      } else if (status === 429) {
        tooltip = formatText(t, 'statusTooltip429Ready', { time: formatTime(user.skipUntil || user.last429ResetAt) });
      } else if (status >= 200 && status < 300) {
        if (user.lastOutcome === 'canceled') tooltip = formatText(t, 'statusTooltipOkCanceled', { status });
        else if (user.lastOutcome === 'aborted') tooltip = formatText(t, 'statusTooltipOkAborted', { status });
        else if (user.lastOutcome === 'error') tooltip = formatText(t, 'statusTooltipOkError', { status });
        else tooltip = formatText(t, 'statusTooltipOk', { status });
      } else if (outcomeText) {
        tooltip = formatText(t, 'statusTooltipHttpOutcome', { status, outcome: outcomeText });
      } else {
        tooltip = formatText(t, 'statusTooltipHttp', { status });
      }
      return { text: parts.join(' · '), tone, tooltip };
    }

    function toneColor(tone) {
      if (tone === 'warn') return 'var(--dsw-alias-label-warning, #d97706)';
      if (tone === 'danger') return 'var(--dsw-alias-label-danger, #dc2626)';
      if (tone === 'ok') return 'var(--dsw-alias-label-success, #16a34a)';
      return 'var(--dsw-alias-label-tertiary, #888)';
    }

    function UserStatusSection({ t }) {
      const [status, setStatus] = React.useState({ loading: true, data: null, error: null });
      const [autoRefresh, setAutoRefresh] = React.useState(true);
      const [countdown, setCountdown] = React.useState(REFRESH_SECONDS);
      const [pendingAction, setPendingAction] = React.useState(null);
      const [actionBusy, setActionBusy] = React.useState(false);
      const [actionError, setActionError] = React.useState(null);
      const seq = React.useRef(0);
      const load = React.useCallback(async () => {
        const id = ++seq.current;
        setStatus(prev => ({ ...prev, loading: true }));
        try {
          const res = await fetch(STATE_URL, { headers: { accept: 'application/json' }, cache: 'no-store' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          if (seq.current === id) setStatus({ loading: false, data, error: null });
        } catch (error) {
          if (seq.current === id) {
            setStatus(prev => ({ loading: false, data: prev.data, error: error?.message || String(error) }));
          }
        }
      }, []);
      React.useEffect(() => {
        load();
        return () => { seq.current += 1; };
      }, [load]);
      React.useEffect(() => {
        if (!autoRefresh) return undefined;
        const timer = setInterval(() => setCountdown(prev => Math.max(0, prev - 1)), 1000);
        return () => clearInterval(timer);
      }, [autoRefresh]);
      React.useEffect(() => {
        if (!autoRefresh || countdown > 0) return;
        load();
        setCountdown(REFRESH_SECONDS);
      }, [autoRefresh, countdown, load]);

      const toggleAutoRefresh = () => {
        if (autoRefresh) {
          setAutoRefresh(false);
        } else {
          setCountdown(REFRESH_SECONDS);
          setAutoRefresh(true);
          load();
        }
      };
      const manualRefresh = () => {
        if (autoRefresh) setCountdown(REFRESH_SECONDS);
        load();
      };
      const openDialog = (action) => {
        if (actionBusy) return;
        setActionError(null);
        setPendingAction(action);
      };
      const closeDialog = () => {
        if (actionBusy) return;
        setPendingAction(null);
        setActionError(null);
      };
      const confirmAction = async () => {
        const action = pendingAction ? ACTIONS[pendingAction] : null;
        if (!action || actionBusy) return;
        setActionBusy(true);
        setActionError(null);
        try {
          const res = await fetch(action.path, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            cache: 'no-store',
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          seq.current += 1;
          setStatus({ loading: false, data, error: null });
          setPendingAction(null);
          if (autoRefresh) setCountdown(REFRESH_SECONDS);
        } catch (error) {
          setActionError(error?.message || String(error));
        } finally {
          setActionBusy(false);
        }
      };

      const { data, loading, error } = status;
      const activeAction = pendingAction ? ACTIONS[pendingAction] : null;
      const labelStyle = { color: 'var(--dsw-alias-label-secondary, #aaa)', fontSize: 12 };
      const cellStyle = {
        padding: '6px 8px',
        borderBottom: '1px solid var(--dsw-alias-border-l2, #333)',
        color: 'var(--dsw-alias-label-primary, #eee)',
        fontSize: 12,
        textAlign: 'left',
        verticalAlign: 'middle',
      };
      const headerStyle = { ...cellStyle, color: 'var(--dsw-alias-label-secondary, #aaa)', fontWeight: 500 };

      let attemptsText = '';
      if (data) {
        const cfg = data.config;
        attemptsText = cfg.maxAttempts === 0 ? `${cfg.effectiveMaxAttempts} (${t('statusAuto')})` : String(cfg.maxAttempts);
      }

      return h('div', {
        style: {
          marginTop: 20,
          paddingTop: 16,
          borderTop: '1px solid var(--dsw-alias-border-l2, #333)',
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 6 } },
          h('div', null,
            h('div', { style: { color: 'var(--dsw-alias-label-primary, #eee)', fontSize: 14, fontWeight: 600 } }, t('statusTitle')),
            h('div', { style: { ...labelStyle, marginTop: 2 } }, t('statusSubtitle')),
          ),
          h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 8, flexShrink: 0 } },
            h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 } },
              h('button', {
                type: 'button',
                'aria-pressed': autoRefresh,
                onClick: toggleAutoRefresh,
                style: {
                  padding: '4px 10px',
                  borderRadius: 6,
                  border: `1px solid ${autoRefresh ? 'var(--dsw-alias-brand-primary, #247bbf)' : 'var(--dsw-alias-border-l3, #555)'}`,
                  background: autoRefresh ? 'color-mix(in srgb, var(--dsw-alias-brand-primary, #247bbf) 14%, transparent)' : 'transparent',
                  color: 'var(--dsw-alias-label-primary, #eee)',
                  fontSize: 12,
                  cursor: 'pointer',
                  flexShrink: 0,
                },
              }, t('statusAutoRefresh')),
              h('div', { style: { color: 'var(--dsw-alias-label-tertiary, #888)', fontSize: 11, lineHeight: 1.3, textAlign: 'right' } },
                autoRefresh ? formatText(t, 'statusCountdown', { seconds: countdown }) : t('statusPaused')),
            ),
            h('button', {
              type: 'button',
              onClick: manualRefresh,
              disabled: loading,
              style: {
                padding: '4px 10px',
                borderRadius: 6,
                border: '1px solid var(--dsw-alias-border-l3, #555)',
                background: 'transparent',
                color: 'var(--dsw-alias-label-primary, #eee)',
                fontSize: 12,
                cursor: loading ? 'default' : 'pointer',
                opacity: loading ? 0.6 : 1,
                flexShrink: 0,
              },
            }, loading ? t('statusRefreshing') : t('statusRefresh')),
          ),
        ),
        error ? h('div', { style: { color: toneColor('danger'), fontSize: 12, margin: '6px 0' } }, `${t('statusError')}${error}`) : null,
        !data && loading ? h('div', { style: { ...labelStyle, padding: '12px 0' } }, t('statusLoading')) : null,
        data ? h(React.Fragment, null,
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px 16px', margin: '8px 0 10px', ...labelStyle } },
            h('span', null, `${t('statusPool')}: ${data.config.count}`),
            h('span', null, `${t('statusMaxAttempts')}: ${attemptsText}`),
            h('span', null, `${t('statusCursor')}: ${data.cursor}`),
            h('span', null, `${t('statusLogFile')}: ${data.config.logFile}`),
            h('span', null, `${t('statusUpdated')}: ${formatTime(data.updatedAt)}`),
          ),
          data.users.length === 0
            ? h('div', { style: { ...labelStyle, padding: '12px 0' } }, t('statusEmpty'))
            : h('div', { style: { overflow: 'auto', maxHeight: 'min(60vh, 480px)' } },
              h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
                h('thead', null,
                  h('tr', null,
                    ['colUser', 'colState', 'colRequests', 'colConsecutive429', 'colLastUsed', 'colTodayTokens'].map((key, index) =>
                      h('th', {
                        key,
                        title: key === 'colTodayTokens' ? t('colTodayTokensHint') : undefined,
                        style: index === 0 ? { ...headerStyle, borderLeft: '3px solid transparent' } : headerStyle,
                      }, t(key))),
                  ),
                ),
                h('tbody', null,
                  data.users.map((user, index) => {
                    const statusInfo = describeUser(user, t);
                    const isCursor = index === data.cursor;
                    const rowCellStyle = isCursor ? { ...cellStyle, fontWeight: 700 } : cellStyle;
                    const rowBackground = isCursor
                      ? 'color-mix(in srgb, var(--dsw-alias-brand-primary, #247bbf) 18%, transparent)'
                      : undefined;
                    return h('tr', { key: user.name, style: { opacity: user.active ? 1 : 0.55, background: rowBackground } },
                      h('td', {
                        style: {
                          ...rowCellStyle,
                          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                          borderLeft: isCursor ? '3px solid var(--dsw-alias-brand-primary, #247bbf)' : '3px solid transparent',
                        },
                      },
                        user.name,
                        user.active ? null : ` (${t('stateInactive')})`,
                      ),
                      h('td', {
                        style: { ...rowCellStyle, color: toneColor(statusInfo.tone), fontWeight: isCursor ? 700 : 500, cursor: 'help' },
                        title: statusInfo.tooltip,
                      }, statusInfo.text),
                      h('td', { style: { ...rowCellStyle, fontVariantNumeric: 'tabular-nums' } }, String(user.requests ?? 0)),
                      h('td', { style: { ...rowCellStyle, fontVariantNumeric: 'tabular-nums' } }, String(user.consecutive429 ?? 0)),
                      h('td', { style: { ...rowCellStyle, title: user.lastUsedAt || '' } }, formatTime(user.lastUsedAt)),
                      h('td', {
                        style: { ...rowCellStyle, fontVariantNumeric: 'tabular-nums' },
                        title: Number(user.todayTokens || 0).toLocaleString(),
                      }, formatCompactTokens(user.todayTokens)),
                    );
                  }),
                ),
              ),
            ),
          h('div', {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              marginTop: 12,
              flexWrap: 'wrap',
            },
          },
            h('div', { style: { ...labelStyle, fontSize: 11, display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' } },
              data.backup?.exists
                ? h(React.Fragment, null,
                  h('span', null, formatText(t, 'backupHint', { time: formatTime(data.backup.savedAt) })),
                  h('button', {
                    type: 'button',
                    disabled: loading || actionBusy,
                    onClick: () => openDialog('restoreBackup'),
                    style: {
                      border: 'none',
                      background: 'none',
                      padding: 0,
                      color: 'var(--dsw-alias-brand-primary, #247bbf)',
                      fontSize: 11,
                      fontFamily: 'inherit',
                      textDecoration: 'underline',
                      cursor: loading || actionBusy ? 'default' : 'pointer',
                      opacity: loading || actionBusy ? 0.6 : 1,
                    },
                  }, t('backupRestoreLink')),
                )
                : null,
            ),
            h('div', { style: { display: 'flex', gap: 8 } },
              h(Button, {
                variant: 'outline',
                size: 'sm',
                disabled: loading || actionBusy || data.users.length === 0,
                onClick: () => openDialog('clearState'),
              }, t('clearStateButton')),
              h(Button, {
                variant: 'outline',
                size: 'sm',
                disabled: loading || actionBusy || data.users.length === 0,
                onClick: () => openDialog('resetRecords'),
                style: {
                  color: toneColor('danger'),
                  borderColor: 'var(--dsw-alias-state-error-primary, #dc2626)',
                },
              }, t('resetRecordsButton')),
            ),
          ),
          h(Modal, {
            open: activeAction !== null,
            onClose: closeDialog,
            title: activeAction ? t(activeAction.titleKey) : '',
            closeLabel: t('actionClose'),
            tone: 'warning',
            description: activeAction
              ? (pendingAction === 'restoreBackup'
                ? formatText(t, activeAction.descriptionKey, { time: formatTime(data.backup?.savedAt) })
                : t(activeAction.descriptionKey))
              : undefined,
            footer: activeAction ? h(React.Fragment, null,
              h(Button, { variant: 'outline', size: 'sm', disabled: actionBusy, onClick: closeDialog }, t('actionCancel')),
              h(Button, {
                variant: 'primary',
                size: 'sm',
                disabled: actionBusy,
                onClick: confirmAction,
                style: pendingAction === 'resetRecords' || pendingAction === 'restoreBackup'
                  ? { background: 'var(--dsw-alias-state-error-primary, #dc2626)', color: '#fff' }
                  : undefined,
              }, actionBusy ? t('actionWorking') : t(activeAction.confirmKey)),
            ) : undefined,
          }, actionError
            ? h('p', { style: { margin: 0, color: toneColor('danger'), fontSize: 12 } }, `${t('actionFailed')}${actionError}`)
            : null),
        ) : null,
      );
    }

    function KadoSafetySettings(props) {
      const { t } = props;
      const state = props.useKadoSafetyForm(snapshot => snapshot);
      const [basicOpen, setBasicOpen] = React.useState(true);
      const [advancedOpen, setAdvancedOpen] = React.useState(false);
      if (props.view === 'summary') return t('summary');
      const labels = {
        unavailable: t('unavailable'),
        readOnly: t('readOnly'),
        saveFailed: t('saveFailed'),
        save: t('save'),
        saving: t('saving'),
      };
      const defs = {
        hosts: { name: 'hosts', label: 'hostsLabel', hint: 'hostsHint', invalid: 'hostsInvalid' },
        count: { name: 'count', label: 'countLabel', hint: 'countHint', invalid: 'countInvalid', numeric: true },
        rotateMode: { name: 'rotateMode', custom: true },
        maxAttempts: { name: 'maxAttempts', label: 'maxAttemptsLabel', hint: 'maxAttemptsHint', invalid: 'maxAttemptsInvalid', numeric: true },
        field: { name: 'field', label: 'fieldLabel', hint: 'fieldHint', invalid: 'invalidValue' },
        logFile: { name: 'logFile', label: 'logFileLabel', hint: 'logFileHint', invalid: 'invalidValue' },
      };
      const disabled = !state.writable || state.saving;
      const renderModeControl = () => h('div', { key: 'kado-safety-rotate-mode', style: { display: 'flex', flexDirection: 'column', gap: 6, padding: '2px 0 10px' } },
        h('div', { style: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary, #eee)' } }, t('rotateModeLabel')),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
          ['failure', 'request'].map((mode) => {
            const selected = state.rotateMode.text === mode;
            return h('button', {
              key: mode,
              type: 'button',
              disabled,
              'aria-pressed': selected,
              onClick: () => props.edit('rotateMode', mode),
              style: {
                padding: '6px 14px',
                borderRadius: 6,
                fontSize: 12,
                fontFamily: 'inherit',
                cursor: disabled ? 'default' : 'pointer',
                border: selected
                  ? '1px solid var(--dsw-alias-accent-primary, #2563eb)'
                  : '1px solid var(--dsw-alias-border-l2, #333)',
                background: selected
                  ? 'var(--dsw-alias-accent-soft, rgba(37, 99, 235, 0.15))'
                  : 'none',
                color: 'var(--dsw-alias-label-primary, #eee)',
                opacity: disabled ? 0.6 : 1,
              },
            }, t(mode === 'failure' ? 'rotateModeFailure' : 'rotateModeRequest'));
          }),
        ),
        h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary, #888)' } }, t('rotateModeHint')),
      );
      const renderField = def => (def.custom ? renderModeControl() : h(SettingsValueField, {
        key: def.name,
        id: `plugin-config-kado-safety-${def.name}`,
        label: t(def.label),
        hint: t(def.hint),
        overriddenLabel: t('overridden'),
        resetLabel: t('reset'),
        invalidLabel: t(def.invalid),
        numeric: def.numeric === true,
        disabled,
        ...state[def.name],
        onEdit: text => props.edit(def.name, text),
        onReset: () => props.resetField(def.name),
      }));
      const renderSection = (titleKey, open, onToggle, fieldDefs, dividerTop) => h('div', {
        style: {
          display: 'flex',
          flexDirection: 'column',
          borderTop: dividerTop ? '0.5px solid var(--dsw-alias-border-l2, #333)' : undefined,
        },
      },
        h('button', {
          type: 'button',
          'aria-expanded': open,
          onClick: onToggle,
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            width: '100%',
            padding: '12px 0',
            border: 'none',
            background: 'none',
            color: 'var(--dsw-alias-label-primary, #eee)',
            fontSize: 13,
            fontWeight: 600,
            fontFamily: 'inherit',
            cursor: 'pointer',
            textAlign: 'left',
          },
        },
          h('span', {
            style: {
              display: 'inline-block',
              width: 12,
              fontSize: 11,
              color: 'var(--dsw-alias-label-tertiary, #888)',
              textAlign: 'center',
            },
          }, open ? '▾' : '▸'),
          t(titleKey),
        ),
        open
          ? h('div', {
            style: {
              display: 'flex',
              flexDirection: 'column',
              borderTop: '0.5px solid var(--dsw-alias-border-l2, #333)',
            },
          }, ...fieldDefs.map(renderField))
          : null,
      );
      const form = h(SettingsForm, { labels, state, onSave: props.save, onDiscard: props.discard },
        renderSection('sectionBasic', basicOpen, () => setBasicOpen(open => !open), [defs.rotateMode, defs.count], false),
        renderSection('sectionAdvanced', advancedOpen, () => setAdvancedOpen(open => !open), [defs.hosts, defs.maxAttempts, defs.field, defs.logFile], true),
      );
      return h(React.Fragment, null, form, h(UserStatusSection, { t }));
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, DICT), 'kado-safety-ui: dictionaries');
      const t = ctx.locale.bind(NS);
      const scope = ctx.configForms.get(SETTINGS_NS);
      const model = new SettingsFormModel(scope, [
        hostsField,
        intField('count', 1),
        rotateModeField,
        intField('maxAttempts', 0),
        settingsTextField('field'),
        settingsTextField('logFile'),
      ]);
      const store = model.bind(() => ({
        ...model.shell(),
        hosts: model.field('hosts'),
        count: model.field('count'),
        rotateMode: model.field('rotateMode'),
        maxAttempts: model.field('maxAttempts'),
        field: model.field('field'),
        logFile: model.field('logFile'),
      }));
      const face = { hooks: { kadoSafetyForm: store }, ...model.actions() };
      ctx.effect(() => ctx.configForms.whileServed([SETTINGS_NS], () => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
        name: 'plugins.bundle.config', key: BUNDLE_NAME, locale: NS, inject: () => face,
      }, KadoSafetySettings))), 'kado-safety-ui: settings page');
      ctx.effect(() => () => { model.dispose(); }, 'kado-safety-ui: form subscription');
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply,
    };
  },
});
