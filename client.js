window.__ModuleLoader__.load({
  id: '@local/kado-safety',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const {
      SettingsForm, SettingsFormModel, SettingsValueField, settingsTextField,
    } = require('@deepseek-ai/dsh-client-ui-primitives/client');

    const NS = 'kadoSafety';
    const SETTINGS_NS = 'kado-safety';
    const BUNDLE_NAME = '@local/kado-safety';

    const DICT = {
      zh: {
        summary: '虚拟用户池、重试次数、匹配主机与日志路径设置',
        hostsLabel: '匹配主机名',
        hostsHint: '请求发往这些主机（精确或子域匹配）时注入安全标识；多个用逗号分隔。',
        hostsInvalid: '请输入有效主机名，多个用逗号分隔。',
        countLabel: '虚拟用户数量',
        countHint: '池中轮询使用的安全标识数量；不足时自动随机补齐。',
        countInvalid: '请输入大于等于 1 的整数。',
        maxAttemptsLabel: '最大尝试次数',
        maxAttemptsHint: '单次请求最多尝试次数（含首次），错误时换用户重试。',
        maxAttemptsInvalid: '请输入大于等于 1 的整数。',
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
      },
      en: {
        summary: 'User pool, retry attempts, matched hosts, and log path settings',
        hostsLabel: 'Matched hosts',
        hostsHint: 'Inject the safety identifier for requests to these hosts (exact or subdomain match); separate with commas.',
        hostsInvalid: 'Enter valid host names separated by commas.',
        countLabel: 'User pool size',
        countHint: 'Number of rotating safety identifiers; the pool is auto-filled when short.',
        countInvalid: 'Enter an integer greater than or equal to 1.',
        maxAttemptsLabel: 'Max attempts',
        maxAttemptsHint: 'Maximum attempts per request (including the first), retrying with another user on errors.',
        maxAttemptsInvalid: 'Enter an integer greater than or equal to 1.',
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
      },
    };

    function positiveIntField(field) {
      return {
        field,
        format: value => (typeof value === 'number' ? String(value) : ''),
        parse: (text) => {
          const trimmed = text.trim();
          if (trimmed === '') return { kind: 'clear' };
          const value = Number(trimmed);
          if (!Number.isInteger(value) || value < 1) return undefined;
          return { kind: 'set', value };
        },
      };
    }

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

    function KadoSafetySettings(props) {
      const { t } = props;
      const state = props.useKadoSafetyForm(snapshot => snapshot);
      if (props.view === 'summary') return t('summary');
      const labels = {
        unavailable: t('unavailable'),
        readOnly: t('readOnly'),
        saveFailed: t('saveFailed'),
        save: t('save'),
        saving: t('saving'),
      };
      const fields = [
        { name: 'hosts', label: 'hostsLabel', hint: 'hostsHint', invalid: 'hostsInvalid' },
        { name: 'count', label: 'countLabel', hint: 'countHint', invalid: 'countInvalid', numeric: true },
        { name: 'maxAttempts', label: 'maxAttemptsLabel', hint: 'maxAttemptsHint', invalid: 'maxAttemptsInvalid', numeric: true },
        { name: 'field', label: 'fieldLabel', hint: 'fieldHint', invalid: 'invalidValue' },
        { name: 'logFile', label: 'logFileLabel', hint: 'logFileHint', invalid: 'invalidValue' },
      ];
      const disabled = !state.writable || state.saving;
      return h(SettingsForm, { labels, state, onSave: props.save, onDiscard: props.discard },
        ...fields.map(def => h(SettingsValueField, {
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
        })));
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, DICT), 'kado-safety-ui: dictionaries');
      const t = ctx.locale.bind(NS);
      const scope = ctx.configForms.get(SETTINGS_NS);
      const model = new SettingsFormModel(scope, [
        hostsField,
        positiveIntField('count'),
        positiveIntField('maxAttempts'),
        settingsTextField('field'),
        settingsTextField('logFile'),
      ]);
      const store = model.bind(() => ({
        ...model.shell(),
        hosts: model.field('hosts'),
        count: model.field('count'),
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
