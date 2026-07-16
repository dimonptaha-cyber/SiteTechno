// Мастер расчёта режимов резания — общий компонент.
// Используется на странице «Режимы резания» (автономный калькулятор)
// и в карточке техпроцесса (добавление/редактирование операции).
// CutWizard.mount(host, { mode: 'standalone'|'process', batch, onSave, initial })

const CutWizard = (() => {
  let DEFS = null, MACHINES = [], MATERIALS = [], TOOLS = [];

  async function loadRefs() {
    if (DEFS) return;
    [DEFS, MACHINES, MATERIALS, TOOLS] = await Promise.all([
      API.get('/api/cutting/defs'),
      API.get('/api/machines'),
      API.get('/api/materials'),
      API.get('/api/cutting/tools')
    ]);
  }

  const GROUP_ORDER = ['turning', 'milling', 'drilling', 'grinding'];

  function opsForMachine(machineId) {
    const all = Object.keys(DEFS.op_defs);
    if (!machineId) return all;
    const m = MACHINES.find(x => x.id === Number(machineId));
    if (!m) return all;
    return all.filter(code => m.ops.includes(code));
  }

  function mount(host, opts = {}) {
    const state = {
      machine_id: opts.initial?.machine_id || '',
      op: opts.initial?.op || '',
      material_id: opts.initial?.material_id || (MATERIALS[0]?.id ?? ''),
      tool_code: opts.initial?.tool_code || '',
      params: { ...(opts.initial?.params || {}) },
      overrides: { ...(opts.initial?.overrides || {}) },
      batch: opts.batch || opts.initial?.batch || 1,
      seq: opts.initial?.seq || opts.nextSeq || 5,
      name: opts.initial?.name || '',
      result: null
    };
    let timer = null;

    host.innerHTML = `
      <div class="wiz-grid">
        <div class="wiz-steps">
          <div class="wiz-step">
            <div class="wiz-step-head"><span class="wiz-num">1</span> Станок</div>
            <div class="field"><select id="wzMachine"></select></div>
            <div class="muted mono" style="font-size:.8rem" id="wzMachineInfo"></div>
          </div>
          <div class="wiz-step">
            <div class="wiz-step-head"><span class="wiz-num">2</span> Вид операции</div>
            <div class="op-pick" id="wzOps"></div>
          </div>
          <div class="wiz-step">
            <div class="wiz-step-head"><span class="wiz-num">3</span> Исходные данные</div>
            <div class="field-row">
              <div><label>Материал заготовки</label><select id="wzMaterial"></select></div>
              <div><label>Материал инструмента</label><select id="wzTool"></select></div>
            </div>
            <div id="wzFields" class="wiz-fields"></div>
            <div class="field-row three" style="margin-top:.4rem">
              <div><label>Стойкость T, мин</label><input type="number" step="any" id="wzT" placeholder="по справочнику"></div>
              <div><label>Партия n, шт</label><input type="number" min="1" id="wzBatch" value="${state.batch}" ${opts.mode === 'process' ? 'disabled title="Размер партии задаётся в карточке детали"' : ''}></div>
              <div style="display:flex;align-items:flex-end;padding-bottom:.4rem">
                <label style="display:flex;gap:.5rem;align-items:center;margin:0;cursor:pointer">
                  <input type="checkbox" id="wzKorka" style="width:auto"> Корка / окалина
                </label>
              </div>
            </div>
            <details class="wiz-overrides" id="wzOvBox">
              <summary>Ручная корректировка режимов</summary>
              <div class="field-row three">
                <div><label>Глубина t, мм</label><input type="number" step="any" data-ov="t" placeholder="авто"></div>
                <div><label>Проходы i</label><input type="number" step="1" data-ov="i" placeholder="авто"></div>
                <div><label>Подача s</label><input type="number" step="any" data-ov="s" placeholder="авто"></div>
              </div>
              <div class="field-row three">
                <div><label>Обороты n, об/мин</label><input type="number" step="any" data-ov="n" placeholder="авто"></div>
                <div><label>Скорость V, м/мин</label><input type="number" step="any" data-ov="V" placeholder="авто"></div>
                <div><label>То, мин</label><input type="number" step="any" data-ov="To" placeholder="авто"></div>
              </div>
              <div class="field-row three">
                <div><label>Тв, мин</label><input type="number" step="any" data-ov="tv" placeholder="норматив"></div>
                <div><label>aобс+aотл, %</label><input type="number" step="any" data-ov="a_pct" placeholder="норматив"></div>
                <div><label>Тпз, мин</label><input type="number" step="any" data-ov="t_pz" placeholder="норматив"></div>
              </div>
            </details>
          </div>
          ${opts.mode === 'process' ? `
          <div class="wiz-step">
            <div class="wiz-step-head"><span class="wiz-num">4</span> Сохранение</div>
            <div class="field-row">
              <div><label>№ операции</label><input type="number" step="5" id="wzSeq" value="${state.seq}"></div>
              <div><label>Наименование операции</label><input id="wzName" placeholder="авто по виду операции"></div>
            </div>
          </div>` : ''}
        </div>
        <div class="wiz-result">
          <div class="wiz-step" style="position:sticky;top:76px">
            <div class="wiz-step-head">Результат расчёта</div>
            <div id="wzResult"><div class="empty" style="padding:2rem 0">Выберите операцию и заполните данные</div></div>
            <div id="wzActions" style="margin-top:.8rem"></div>
          </div>
        </div>
      </div>
    `;

    const $ = sel => host.querySelector(sel);

    // --- станок ---
    const mSel = $('#wzMachine');
    mSel.innerHTML = `<option value="">— без станка (свободный расчёт) —</option>` +
      GROUP_ORDER.map(g => {
        const list = MACHINES.filter(m => m.machine_group === g);
        if (!list.length) return '';
        const gi = DEFS.machine_groups[g] || { label: g };
        return `<optgroup label="${gi.label}">` +
          list.map(m => `<option value="${m.id}" ${state.machine_id == m.id ? 'selected' : ''}>${escapeHtml(m.name)}</option>`).join('') +
          `</optgroup>`;
      }).join('');

    function machineInfo() {
      const m = MACHINES.find(x => x.id === Number(state.machine_id));
      const el = $('#wzMachineInfo');
      if (!m) { el.innerHTML = 'Ограничения по мощности и оборотам проверяться не будут.'; return; }
      el.innerHTML = `n = ${m.n_min ?? '?'}…${m.n_max ?? '?'} об/мин · N = ${m.power_kw ?? '?'} кВт` +
        (m.passport_verified ? '' : ` · <span class="text-warn">паспорт не сверён</span>`);
    }

    // --- материал / инструмент ---
    $('#wzMaterial').innerHTML = MATERIALS.map(m =>
      `<option value="${m.id}" ${state.material_id == m.id ? 'selected' : ''}>${escapeHtml(m.grade)} — ${escapeHtml(m.category)}</option>`).join('');
    function renderTools() {
      const def = DEFS.op_defs[state.op];
      const preferHss = def && ['drilling', 'tapping'].includes(def.family);
      if (!state.tool_code) {
        const t = TOOLS.find(t => t.class === (preferHss ? 'hss' : 'carbide'));
        state.tool_code = t ? t.code : (TOOLS[0]?.code || '');
      }
      $('#wzTool').innerHTML = TOOLS.map(t =>
        `<option value="${t.code}" ${state.tool_code === t.code ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('');
    }
    renderTools();

    // --- операции ---
    function renderOps() {
      const avail = opsForMachine(state.machine_id);
      if (state.op && !avail.includes(state.op)) state.op = '';
      $('#wzOps').innerHTML = avail.map(code =>
        `<button type="button" class="op-chip ${state.op === code ? 'active' : ''}" data-op="${code}">${DEFS.op_defs[code].label}</button>`
      ).join('') || '<div class="muted">Для этого станка не назначены операции</div>';
      $('#wzOps').querySelectorAll('.op-chip').forEach(b => b.onclick = () => {
        state.op = b.dataset.op;
        state.params = {};
        state.overrides = {};
        host.querySelectorAll('[data-ov]').forEach(inp => inp.value = '');
        renderOps(); renderFields(); renderTools(); recalc();
      });
    }

    // --- поля операции ---
    function renderFields() {
      const box = $('#wzFields');
      if (!state.op) { box.innerHTML = ''; return; }
      const fields = DEFS.op_fields[state.op] || [];
      box.innerHTML = `<div class="field-row three">` + fields.map(f => {
        const val = state.params[f.key] ?? f.def ?? '';
        if (state.params[f.key] === undefined && f.def !== undefined) state.params[f.key] = f.def;
        return `<div><label>${f.label}${f.req ? ' *' : ''}</label>
          <input type="number" step="any" data-param="${f.key}" value="${val}"></div>`;
      }).join('') + `</div>`;
      box.querySelectorAll('[data-param]').forEach(inp => {
        inp.oninput = () => {
          state.params[inp.dataset.param] = inp.value === '' ? undefined : Number(inp.value);
          recalcDebounced();
        };
      });
    }

    // --- расчёт ---
    function collect() {
      const overrides = {};
      host.querySelectorAll('[data-ov]').forEach(inp => {
        if (inp.value !== '') overrides[inp.dataset.ov] = Number(inp.value);
      });
      const T = $('#wzT').value;
      if (T !== '') overrides.T = Number(T);
      return {
        op: state.op,
        machine_id: state.machine_id ? Number(state.machine_id) : null,
        material_id: Number(state.material_id) || null,
        tool_code: state.tool_code,
        params: { ...state.params, korka: $('#wzKorka').checked ? 1 : 0 },
        overrides,
        batch: Number($('#wzBatch').value) || 1
      };
    }

    async function recalc() {
      if (!state.op) return;
      try {
        state.result = await API.post('/api/cutting/calc', collect());
        renderResult();
      } catch (e) {
        $('#wzResult').innerHTML = `<div class="empty" style="padding:1rem 0;color:var(--err)">${escapeHtml(e.message)}</div>`;
        state.result = null;
        renderActions();
      }
    }
    function recalcDebounced() {
      clearTimeout(timer);
      timer = setTimeout(recalc, 280);
    }

    function powerBar(r) {
      if (r.power_pct == null) return '';
      const pct = Math.min(r.power_pct, 120);
      const cls = r.power_pct > 85 ? 'err' : r.power_pct > 70 ? 'warn' : 'ok';
      return `
        <div class="power-wrap">
          <div class="flex between" style="font-size:.78rem">
            <span class="muted mono">Загрузка привода</span>
            <span class="mono text-${cls === 'ok' ? 'green' : cls === 'warn' ? 'warn' : 'pink'}">${r.N} кВт · ${r.power_pct}%</span>
          </div>
          <div class="power-track"><div class="power-fill ${cls}" style="width:${Math.min(pct, 100)}%"></div><div class="power-mark"></div></div>
        </div>`;
    }

    function renderResult() {
      const r = state.result;
      if (!r) return;
      const cell = (label, val, unit) => val === null || val === undefined ? '' :
        `<div class="res-item"><div class="res-label">${label}</div><div class="res-value">${val}<span class="res-unit">${unit || ''}</span></div></div>`;
      $('#wzResult').innerHTML = `
        <div class="res-status ${r.status}">${r.status === 'ok' ? '● Режим в допуске' : r.status === 'near' ? '● Режим скорректирован / близко к пределу' : '● Превышение ограничений!'}</div>
        <div class="res-grid">
          ${cell('V, скорость', r.V, 'м/мин')}
          ${cell('n, обороты', r.n, 'об/мин')}
          ${cell('s, подача', r.s, r.s_unit)}
          ${r.Sm != null ? cell('Sм, минутная', r.Sm, 'мм/мин') : ''}
          ${cell('t × i', r.t != null ? `${r.t} × ${r.i}` : null, 'мм · проходов')}
          ${cell('Pz, сила', r.Pz, 'Н')}
          ${cell('Mкр', r.M, 'Н·м')}
          ${cell('N, мощность', r.N, 'кВт')}
        </div>
        ${powerBar(r)}
        ${r.limited_by.length ? `<div class="res-chips">${r.limited_by.map(l => `<span class="chip warn">${escapeHtml(l)}</span>`).join('')}</div>` : ''}
        <table class="res-times">
          <tr><td>То — основное</td><td class="mono">${r.To} мин</td></tr>
          <tr><td>Тв — вспомогательное</td><td class="mono">${r.Tv} мин</td></tr>
          <tr><td>Топ — оперативное</td><td class="mono">${r.Top} мин</td></tr>
          <tr><td>Тобс+отл (${r.a_pct}%)</td><td class="mono">${(Math.round((r.Tsht - r.Top) * 1000) / 1000)} мин</td></tr>
          <tr class="strong"><td>Тшт — штучное</td><td class="mono">${r.Tsht} мин</td></tr>
          <tr><td>Тпз (на партию ${r.batch} шт)</td><td class="mono">${r.Tpz} мин</td></tr>
          <tr class="strong"><td>Тшт.к — штучно-кальк.</td><td class="mono">${r.Tshtk} мин</td></tr>
          <tr><td>Цикл на партию</td><td class="mono">${r.cycle_batch} мин</td></tr>
        </table>
        ${r.warnings.length ? `<div class="res-warnings">${r.warnings.map(w => `<div>⚠ ${escapeHtml(w)}</div>`).join('')}</div>` : ''}
        <details class="res-trace"><summary>Как посчитано</summary>${r.trace.map(t => `<div>${escapeHtml(t)}</div>`).join('')}</details>
      `;
      renderActions();
    }

    function renderActions() {
      const box = $('#wzActions');
      if (!state.result) { box.innerHTML = ''; return; }
      box.innerHTML = opts.mode === 'process'
        ? `<button class="btn primary" style="width:100%" id="wzSave">Сохранить операцию</button>`
        : `<button class="btn primary" style="width:100%" id="wzExport">Экспорт в техпроцесс →</button>`;
      const btn = box.querySelector('button');
      if (btn) btn.onclick = () => {
        const r = state.result;
        const machine = MACHINES.find(m => m.id === Number(state.machine_id));
        const tool = TOOLS.find(t => t.code === state.tool_code);
        const payload = {
          seq: opts.mode === 'process' ? (Number($('#wzSeq').value) || state.seq) : undefined,
          op_type: 'cutting',
          op_code: state.op,
          machine_id: state.machine_id ? Number(state.machine_id) : null,
          name: (opts.mode === 'process' && $('#wzName').value.trim()) || r.op_label,
          equipment: machine ? machine.name : '',
          tooling: tool ? tool.name : '',
          params: { input: collect(), result: r },
          t_main: r.To,
          t_aux: r.Tv,
          t_piece: r.Tsht,
          t_pz: r.Tpz,
          notes: r.limited_by.join('; ')
        };
        opts.onSave && opts.onSave(payload, r);
      };
    }

    // --- события ---
    mSel.onchange = () => { state.machine_id = mSel.value; machineInfo(); renderOps(); recalcDebounced(); };
    $('#wzMaterial').onchange = e => { state.material_id = e.target.value; recalcDebounced(); };
    $('#wzTool').onchange = e => { state.tool_code = e.target.value; recalcDebounced(); };
    $('#wzT').oninput = recalcDebounced;
    $('#wzBatch').oninput = recalcDebounced;
    $('#wzKorka').onchange = recalcDebounced;
    host.querySelectorAll('[data-ov]').forEach(inp => inp.oninput = recalcDebounced);

    machineInfo();
    renderOps();
    renderFields();
    if (state.op) recalc();
  }

  return { loadRefs, mount, get machines() { return MACHINES; }, get defs() { return DEFS; } };
})();
