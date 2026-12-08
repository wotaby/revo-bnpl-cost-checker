/* BL-054 クレカ分割・リボ・BNPL 実質年率＆返済泥沼防衛チェッカー (client-side only) */
(function (root) {
  'use strict';
  var STORAGE_KEY = 'revo_bnpl_cost_checker_v1';
  var MAX_MONTHS = 600;

  // 参考目安（2026年12月時点）— すべて手入力で上書き可能
  var PRESETS = {
    smbc:   { name: '三井住友カード', revoApr: 18.0, instApr: 17.91, per100: { 3: 2.46, 6: 4.92, 10: 8.20, 12: 9.84, 24: 19.68, 36: 29.52 } },
    rakuten:{ name: '楽天カード', revoApr: 17.64, instApr: 15.00, afterApr: 17.64, per100: { 3: 2.04, 6: 4.08, 12: 8.16, 24: 16.32 } },
    paypay: { name: 'PayPayカード', revoApr: 18.0, instApr: 18.0, per100: { 3: 3.01, 6: 5.32, 12: 10.02, 24: 19.82, 36: 30.15 } },
    merpay: { name: 'メルペイ定額払い', revoApr: 18.0, instApr: 18.0, per100: {} },
    custom: { name: 'カスタム手入力', revoApr: 18.0, instApr: 15.0, per100: {} }
  };
  var MERPAY_KONBINI = [[2000, 220], [15000, 330], [20000, 440], [26000, 550], [35000, 660], [40000, 770], [45000, 880], [Infinity, 990]];
  function merpayKonbiniFee(amount) {
    for (var i = 0; i < MERPAY_KONBINI.length; i++) if (amount < MERPAY_KONBINI[i][0]) return MERPAY_KONBINI[i][1];
    return 990;
  }
  // Paidy 3/6/12回 コンビニ手数料/回: 設計書で確認済みは 月4,000〜6,999円=264円、7,000円以上=371円のみ。
  // それ未満の区分(109/151円)の境界は未確認のため、手動上書き前提の目安値とする。
  function paidyKonbiniFeePerPay(monthlyPay) {
    if (monthlyPay >= 7000) return 371;
    if (monthlyPay >= 4000) return 264;
    return 151; // 未確認区分: 要・公式確認（109〜151円）
  }

  function num(v, d) { var n = typeof v === 'number' ? v : parseFloat(v); return (isFinite(n) && n >= 0) ? n : (d === undefined ? 0 : d); }
  function yen(n) { return isFinite(n) ? Math.round(n).toLocaleString('ja-JP') + '円' : '-'; }
  function pct(n) { return isFinite(n) ? (Math.round(n * 10) / 10) + '%' : '-'; }

  // 元利定額リボ: 月利=APR/12。支払額が初月利息以下なら完済不可(無限ループ防止)。
  function revo(balance, aprPct, pay) {
    balance = num(balance); aprPct = num(aprPct); pay = num(pay);
    var r = aprPct / 100 / 12;
    var res = { principal: balance, apr: aprPct, pay: pay, months: 0, interest: 0, total: 0, impossible: false, firstInterest: Math.round(balance * r) };
    if (balance <= 0) return res;
    if (pay <= 0) { res.impossible = true; return res; }
    if (r > 0 && pay <= balance * r) { res.impossible = true; res.minPay = Math.floor(balance * r) + 1; return res; }
    var bal = balance, paid = 0, m = 0;
    while (bal > 0 && m < MAX_MONTHS) {
      var intr = bal * r; var p = Math.min(pay, bal + intr);
      bal = bal + intr - p; paid += p; m++;
      if (bal < 0.5) bal = 0;
    }
    if (bal > 0) { res.impossible = true; return res; }
    res.months = m; res.total = paid; res.interest = paid - balance;
    return res;
  }

  function installment(amount, count, presetKey, aprOverride, per100Override) {
    amount = num(amount); count = Math.max(1, Math.round(num(count, 1)));
    var P = PRESETS[presetKey] || PRESETS.custom;
    var per100 = per100Override > 0 ? per100Override : P.per100[count];
    var fee, basis;
    if (count <= 2 && !aprOverride) { fee = 0; basis = '2回以内は手数料0円（一括・2回払い）'; }
    else if (per100 > 0) { fee = amount / 100 * per100; basis = '100円あたり' + per100 + '円（参考目安）'; }
    else {
      var apr = aprOverride > 0 ? aprOverride : P.instApr, r = apr / 100 / 12;
      var pay = r > 0 ? amount * r / (1 - Math.pow(1 + r, -count)) : amount / count;
      fee = pay * count - amount; basis = '実質年率' + apr + '%で元利均等として概算';
    }
    return { count: count, fee: fee, total: amount + fee, monthly: (amount + fee) / count, basis: basis };
  }

  // BNPL: 毎月 pay を count 回、実質年率を月次IRR(二分法)で換算
  function bnpl(amount, count, method, feeOverride, presetKey) {
    amount = num(amount); count = Math.max(1, Math.round(num(count, 1)));
    var base = amount / count, feePer = 0, note = '';
    if (method === 'konbini') {
      if (feeOverride > 0) { feePer = feeOverride; note = '手入力の手数料'; }
      else if (presetKey === 'merpay') { feePer = count === 1 ? merpayKonbiniFee(amount) : merpayKonbiniFee(base); note = 'メルペイ清算時手数料（参考目安）'; }
      else if (count === 1) { feePer = 390; note = 'ペイディ1回払いコンビニ手数料390円（参考目安）'; }
      else { feePer = paidyKonbiniFeePerPay(base); note = 'ペイディ3・6・12回 コンビニ手数料（参考目安／区分により要確認）'; }
    } else note = '口座振替・残高払い等は手数料0円（参考目安）';
    var fee = feePer * count;
    var irr = 0;
    if (fee > 0 && count > 1) {
      var lo = 0, hi = 5, pmt = base + feePer;
      for (var i = 0; i < 100; i++) {
        var mid = (lo + hi) / 2, pv = 0;
        for (var k = 1; k <= count; k++) pv += pmt / Math.pow(1 + mid, k);
        if (pv > amount) lo = mid; else hi = mid;
      }
      irr = ((lo + hi) / 2) * 12 * 100;
    }
    return { count: count, method: method, feePer: feePer, fee: fee, total: amount + fee, monthly: base + feePer, aprEquiv: irr, note: note };
  }

  var DEF = { amount: 100000, preset: 'smbc', installCount: 12, revoPay: 5000, revoApr: 0, extra: 5000,
    bnplCount: 3, bnplMethod: 'konbini', bnplFee: 0, instApr: 0, instPer100: 0, afterKara: false };

  function compute(input) {
    var o = {}, k; input = input || {};
    for (k in DEF) o[k] = (typeof DEF[k] === 'number') ? num(input[k], DEF[k]) : (input[k] !== undefined ? input[k] : DEF[k]);
    if (!PRESETS[o.preset]) o.preset = 'custom';
    var P = PRESETS[o.preset];
    var apr = o.revoApr > 0 ? o.revoApr : P.revoApr;
    var routes = {};
    routes.A = { name: 'A：一括・2回・ボーナス1回払い', fee: 0, total: o.amount, months: 1, note: '手数料0円（最安基準）' };
    var ins = installment(o.amount, o.installCount, o.preset, o.instApr, o.instPer100);
    routes.B = { name: 'B：分割払い（' + ins.count + '回）', fee: ins.fee, total: ins.total, months: ins.count, monthly: ins.monthly, note: ins.basis };
    var rv = revo(o.amount, apr, o.revoPay);
    routes.C = { name: 'C：リボ・定額払い', fee: rv.interest, total: rv.impossible ? NaN : rv.total, months: rv.impossible ? NaN : rv.months,
      impossible: rv.impossible, firstInterest: rv.firstInterest, minPay: rv.minPay, apr: apr, note: '実質年率' + apr + '%・毎月' + yen(o.revoPay) + '（元利定額・月利近似）' };
    var bn = bnpl(o.amount, o.bnplCount, o.bnplMethod, o.bnplFee, o.preset);
    routes.D = { name: 'D：あと払い（BNPL・' + (o.bnplMethod === 'konbini' ? 'コンビニ' : '口座振替') + '）', fee: bn.fee, total: bn.total, months: bn.count, monthly: bn.monthly, aprEquiv: bn.aprEquiv, note: bn.note };

    // 増額返済
    var rv2 = revo(o.amount, apr, o.revoPay + o.extra), saving = null;
    if (!rv.impossible && !rv2.impossible) saving = { months: rv.months - rv2.months, saved: rv.interest - rv2.interest, newMonths: rv2.months, newInterest: rv2.interest };
    else if (rv.impossible && !rv2.impossible) saving = { months: null, saved: null, newMonths: rv2.months, newInterest: rv2.interest, rescue: true };

    // alerts
    var al = [];
    if (rv.impossible) al.push({ id: 'revo-loop', level: 'danger', title: '完済不可：毎月支払額が初月利息以下',
      text: '初月利息' + yen(rv.firstInterest) + '以下の支払額（' + yen(o.revoPay) + '）では元金が減りません。最低でも' + yen(rv.minPay || rv.firstInterest + 1) + '以上に引き上げてください。' });
    else if (rv.months >= 12 || rv.interest > o.amount * 0.15) al.push({ id: 'revo-swamp', level: 'danger', title: 'リボ・定額払いの泥沼警告',
      text: '完済まで' + rv.months + 'ヶ月、手数料総額' + yen(rv.interest) + '（元本の' + pct(rv.interest / o.amount * 100) + '）。' });
    if (o.preset === 'rakuten' && o.afterKara) {
      al.push({ id: 'atokara', level: 'warn', title: '「あとから分割」変更で年率アップ',
        text: '楽天カードは利用時指定の分割（12.25〜15.00%）に対し、あとから分割は実質年率' + P.afterApr + '%（参考目安）。' });
    }
    if (o.bnplMethod === 'konbini' && bn.fee > 0) al.push({ id: 'bnpl-konbini', level: 'danger', title: 'BNPLコンビニ払いの手数料',
      text: '手数料合計' + yen(bn.fee) + (bn.aprEquiv > 0 ? '（年率換算 約' + pct(bn.aprEquiv) + '相当）' : '') + '。口座振替に切り替えれば0円です。' });
    if (saving && !saving.rescue) al.push({ id: 'extra', level: 'info', title: '増額返済の効果',
      text: '毎月+' + yen(o.extra) + 'で' + saving.months + 'ヶ月短縮・' + yen(saving.saved) + '節約（試算）。' });
    if (saving && saving.rescue) al.push({ id: 'extra', level: 'info', title: '増額返済の効果',
      text: '毎月+' + yen(o.extra) + 'に増やすと' + saving.newMonths + 'ヶ月で完済でき、手数料は' + yen(saving.newInterest) + 'になります。' });
    al.push({ id: 'hotline', level: 'info', title: '消費者ホットライン188', text: '契約・支払いで困ったら局番なしの188（いやや！）へ。' });
    return { input: o, apr: apr, routes: routes, saving: saving, alerts: al };
  }

  function checklist(res) {
    return ['【クレカ分割・リボ・あと払い 設定見直しチェックリスト】',
      '□ カード明細の「支払区分（1回／分割／リボ）」を確認した',
      '□ 自動リボ設定がOFFであることを確認した',
      '□ 2回払い・ボーナス1回払い（手数料0円）で足りないか検討した',
      '□ あと払い（BNPL）は口座振替・残高払いに切り替えた（コンビニ払いは手数料あり）',
      '□ リボ・定額払いは毎月支払額を初月利息より大きく設定（現在試算：' + yen(res.input.revoPay) + '）',
      '□ 余裕があれば繰上返済・増額返済を行う',
      '□ 困ったら消費者ホットライン188へ相談',
      '※手数料率等は参考目安（2026年12月時点）。公式明細・アプリで最終確認してください。'].join('\n');
  }

  var api = { STORAGE_KEY: STORAGE_KEY, PRESETS: PRESETS, compute: compute, revo: revo, installment: installment, bnpl: bnpl,
    merpayKonbiniFee: merpayKonbiniFee, checklist: checklist, yen: yen };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BL054 = api;

  // ---------- UI ----------
  if (typeof document === 'undefined') return;
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function load() { try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch (e) { return {}; } }
  function save(s) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch (e) { /* ignore */ } }
  var state = load();
  var NUMS = [['amount', '利用額（円）'], ['installCount', '分割回数（3/6/10/12/24/36）'], ['revoPay', 'リボ毎月支払額（円）'],
    ['revoApr', 'リボ実質年率（%・0でプリセット）', 1], ['instApr', '分割実質年率（%・0でプリセット）', 1], ['extra', '増額返済額（円/月）'],
    ['bnplCount', 'BNPL支払回数（1/3/6/12）'], ['bnplFee', 'BNPL固定手数料/回（円・0でプリセット）', 1]];
  function build() {
    var f = document.getElementById('fields'); if (!f) return;
    var h = '<label>決済サービス <span class="badge">参考目安（2026年12月時点）</span><select data-k="preset">' +
      Object.keys(PRESETS).map(function (k) { return '<option value="' + k + '"' + ((state.preset || 'smbc') === k ? ' selected' : '') + '>' + esc(PRESETS[k].name) + '（リボ' + PRESETS[k].revoApr + '%）</option>'; }).join('') + '</select></label>';
    NUMS.forEach(function (x) { var v = state[x[0]] !== undefined ? state[x[0]] : (x[2] ? '' : DEF[x[0]]);
      h += '<label>' + esc(x[1]) + (x[2] ? ' <span class="badge">上書き可</span>' : '') + '<input type="number" min="0" inputmode="decimal" data-k="' + x[0] + '" value="' + esc(v) + '"></label>'; });
    h += '<label>BNPL支払方法<select data-k="bnplMethod"><option value="konbini"' + (state.bnplMethod !== 'bank' ? ' selected' : '') + '>コンビニ/ATM払い</option><option value="bank"' + (state.bnplMethod === 'bank' ? ' selected' : '') + '>口座振替・残高払い</option></select></label>';
    h += '<label class="chk"><input type="checkbox" data-k="afterKara"' + (state.afterKara ? ' checked' : '') + '> 楽天「あとから分割」に変更した想定</label>';
    f.innerHTML = h;
    f.addEventListener('input', function (e) { var k = e.target.getAttribute('data-k'); if (!k) return;
      state[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; save(state); render(); });
  }
  function render() {
    var out = document.getElementById('result'); if (!out) return;
    var r = compute(state);
    var h = '<h2>4ルート比較</h2><div class="cards">';
    ['A', 'B', 'C', 'D'].forEach(function (k) { var x = r.routes[k];
      h += '<div class="card"><b>' + esc(x.name) + '</b>' + (x.impossible ? '<p class="bad">完済不可（支払額が初月利息以下）</p>' :
        '<p>支払総額 ' + yen(x.total) + '<br>手数料・利息 ' + yen(x.fee) + '<br>完済 ' + x.months + 'ヶ月' + (x.aprEquiv ? '<br>年率換算 約' + pct(x.aprEquiv) : '') + '</p>') + '<small>' + esc(x.note) + '</small></div>'; });
    h += '</div><h2>アラート</h2>';
    r.alerts.forEach(function (a) { h += '<div class="alert ' + a.level + '"><b>' + esc(a.title) + '</b><p>' + esc(a.text) + '</p></div>'; });
    out.innerHTML = h;
    var cl = document.getElementById('checklist'); if (cl) cl.textContent = checklist(r);
  }
  document.addEventListener('DOMContentLoaded', function () {
    build(); render();
    var c = document.getElementById('copy');
    if (c) c.addEventListener('click', function () { var t = document.getElementById('checklist').textContent;
      if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { c.textContent = 'コピーしました'; });
      else { var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); c.textContent = 'コピーしました'; } });
    var rs = document.getElementById('reset'); if (rs) rs.addEventListener('click', function () { state = {}; save(state); build(); render(); });
  });
})(typeof window !== 'undefined' ? window : globalThis);
