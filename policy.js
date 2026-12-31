/* Leave and holiday policy from 1 January 2027 (policy document of 28 December 2026), for the HR admin and staff pages.
 * Loaded after the page's own script. Dates before 2027 keep the old rules.
 * <script src="policy.js" data-server="1"> = the server checks and deducts leave itself (new portal); without it this
 * file does both (original HRMS). */
(function () {
  var SERVER = document.currentScript && document.currentScript.dataset.server === '1';
  var FIRST = 2027, CASUAL = 'Casual Leave', SICK = 'Sick Leave', ANNUAL = 'Annual Leave', COMP = 'Comp Off';
  var PLANNED = [CASUAL, ANNUAL, COMP], NO_BALANCE = ['LOP', 'Unpaid Leave', 'Maternity Leave', 'Paternity Leave'];
  var TYPES = [CASUAL, SICK, ANNUAL, COMP, 'Work From Home', 'Maternity Leave', 'Paternity Leave', 'LOP (Loss of Pay)', 'Unpaid Leave'];
  var choices = [], openLeaves = [], batches = [], offs = [], holYear = new Date().getFullYear();

  // ── small helpers ──
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function iso(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function day(s) { return new Date(String(s).slice(0, 10) + 'T00:00:00'); }
  function add(s, n) { var d = day(s); d.setDate(d.getDate() + n); return iso(d); }
  function gap(a, b) { return Math.round((day(b) - day(a)) / 86400000); }
  function nice(s) { return day(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function yr(s) { return parseInt(String(s).slice(0, 4), 10); }
  function num(n) { return Number(n) || 0; }
  function today() { return iso(new Date()); }
  function people() { try { if (Array.isArray(employees)) return employees; } catch (e) { /* staff page */ } try { return allEmployees || []; } catch (e) { return []; } }
  function person(id) {
    try { if (me && me.id === id) return me; } catch (e) { /* not signed in yet */ }
    return people().find(function (p) { return p.id === id; }) || {};
  }
  function sum(o, keep) { return Object.keys(o).reduce(function (t, d) { return t + (!keep || keep(d) ? o[d] : 0); }, 0); }

  // ── what is credited so far: casual leave comes 1 per month, annual leave opens after 12 months of service ──
  function annualFrom(emp) {
    if (!emp.date_of_joining) return null;
    var d = day(emp.date_of_joining); d.setFullYear(d.getFullYear() + 1);
    return iso(d);
  }
  function credited(b, on, emp) {
    var total = num(b.total_days), y = num(b.year);
    if (y < FIRST) return total;
    emp = emp || person(b.employee_id);
    if (b.leave_type === CASUAL) {
      if (yr(on) > y) return total;
      var month = yr(on) === y ? day(on).getMonth() + 1 : 1, j = emp.date_of_joining;
      var first = j && yr(j) === y ? day(j).getMonth() + 1 : 1;
      return Math.min(total, Math.max(0, month - first + 1) + Math.max(0, total - (13 - first)));
    }
    if (b.leave_type === ANNUAL) { var f = annualFrom(emp); return f && f <= on ? total : 0; }
    return total;
  }
  // days already approved for a later month count as given, so what is left never shows below zero
  window.polTotal = function (b) {
    var given = b.credited_days != null ? num(b.credited_days) : credited(b, today());
    return Math.min(num(b.total_days), Math.max(given, num(b.used_days)));
  };
  window.polHint = function (b) {
    if (!b || num(b.year) < FIRST) return '';
    var t = '';
    if (b.leave_type === CASUAL) t = '1 day is credited each month, ' + num(b.total_days) + ' in the year';
    if (b.leave_type === ANNUAL) {
      var f = b.available_from || annualFrom(person(b.employee_id));
      t = !f ? 'Needs your joining date: ask HR' : f > today() ? 'Opens on ' + nice(f) + ', after 12 months of service' : '';
    }
    return t ? '<div style="font-size:11px;color:var(--tm);margin-top:3px">' + esc(t) + '</div>' : '';
  };

  // ── days off ──
  window.polDayOff = function (h, empId) {          // is this holiday a day off for the person?
    if (h.type !== 'Optional' || yr(h.date) < FIRST) return true;
    var id = empId || (function () { try { return me.id; } catch (e) { return null; } })();
    return choices.some(function (c) { return c.employee_id === id && c.holiday_id === h.id; });
  };
  function allOffs() { try { return companyOffs && companyOffs.length ? companyOffs : offs; } catch (e) { return offs; } }
  function leaveDays(emp, from, to, half) {
    var out = {};
    for (var d = from; d <= to; d = add(d, 1)) {
      var off = day(d).getDay() === (emp.weekly_off_day == null ? 0 : emp.weekly_off_day) ||
        holidays.some(function (h) { return h.date === d && window.polDayOff(h, emp.id); }) ||
        allOffs().some(function (c) { return c.date === d; });
      if (!off) out[d] = half ? 0.5 : 1;
    }
    return out;
  }

  // ── rules (original HRMS only: in the new portal the server checks them) ──
  function taken(emp, leaves, type, y, bal) {
    var out = {}, approved = 0;
    leaves.forEach(function (l) {
      if (l.leave_type !== type || ['pending', 'approved'].indexOf(l.status) < 0 || l.approved_as_paid) return;
      var ds = leaveDays(emp, l.from_date, l.to_date, num(l.days) === 0.5);
      Object.keys(ds).forEach(function (d) { if (yr(d) === y) { out[d] = (out[d] || 0) + ds[d]; if (l.status === 'approved') approved += ds[d]; } });
    });
    return { days: out, extra: Math.max(0, num(bal && bal.used_days) - approved) };
  }
  function checkRules(emp, leaves, work, balances, type, from, to, half) {
    if (to < from) return 'To date must be on or after from date';
    var mine = leaves.filter(function (l) { return ['pending', 'approved'].indexOf(l.status) >= 0 && l.from_date <= to && l.to_date >= from; });
    if (mine.length) return 'You already have leave applied for some of these dates.';
    var fresh = leaveDays(emp, from, to, half), dates = Object.keys(fresh).sort();
    if (!dates.length) return 'All of these dates are days off, so there is nothing to apply for.';
    if (NO_BALANCE.indexOf(type) >= 0) return '';
    if (type === ANNUAL) {
      if (yr(from) < FIRST) return 'Annual leave starts from 1 January 2027.';
      var f = annualFrom(emp);
      if (!f) return 'Annual leave needs your joining date in the HRMS. Ask HR to add it.';
      if (from < f) return 'Annual leave opens after 12 months of service, on ' + nice(f) + '.';
      if (gap(today(), from) < 14) return "Annual leave needs at least 2 weeks' notice (from " + nice(add(today(), 14)) + ').';
    }
    var years = dates.map(yr).filter(function (y, i, a) { return a.indexOf(y) === i; });
    for (var i = 0; i < years.length; i++) {
      var y = years[i], inYear = function (d) { return yr(d) === y; }, need = sum(fresh, inYear);
      if (type === SICK && y < FIRST) continue;
      var bal = balances.find(function (b) { return b.leave_type === type && num(b.year) === y; });
      if (!bal) return 'Your ' + y + ' ' + type + ' balance is not set up yet. Ask HR.';
      var t = taken(emp, leaves, type, y, bal), left = num(bal.total_days) - t.extra - sum(t.days);
      if (left < need) return 'Not enough ' + type + ' for ' + y + ': ' + Math.max(0, left) + ' days left. You can apply for LOP instead.';
      if (type === CASUAL && y >= FIRST) {
        for (var m = day(dates.filter(inYear)[0]).getMonth(); m < 12; m++) {
          var upTo = function (d) { return yr(d) === y && day(d).getMonth() <= m; };
          var have = credited(bal, y + '-' + String(m + 1).padStart(2, '0') + '-01', emp) - t.extra - sum(t.days, upTo);
          if (sum(fresh, upTo) > have) return 'Casual leave is credited 1 day per month. By ' + new Date(y, m, 1).toLocaleString('en-IN', { month: 'long' }) + ' ' + y + ', ' +
            Math.max(0, have) + ' of your days are free and this needs ' + sum(fresh, upTo) + '. Choose fewer or later days, or apply for LOP.';
        }
      }
      if (type === COMP && y >= FIRST) { var e = checkComp(emp, leaves, work, bal, fresh, y); if (e) return e; }
    }
    return '';
  }
  function checkComp(emp, leaves, work, bal, fresh, y) {      // a comp off is used within 30 days of the holiday worked
    var grants = work.filter(function (w) { return w.status === 'approved_comp' && yr(w.holiday_date) >= FIRST; });
    var lots = grants.map(function (w) { return { from: w.holiday_date, to: add(w.holiday_date, 30), left: 1 }; });
    var t = taken(emp, leaves, COMP, y, bal), want = {};
    Object.keys(t.days).forEach(function (d) { want[d] = t.days[d]; });
    Object.keys(fresh).forEach(function (d) { if (yr(d) === y) want[d] = (want[d] || 0) + fresh[d]; });
    // days earned before 2027 (carried on the balance) have no end date
    var old = y === FIRST ? num(bal.total_days) - grants.filter(function (w) { return yr(w.holiday_date) === y; }).length - t.extra : 0;
    if (old > 0) lots.push({ from: '0000-00-00', to: '9999-99-99', left: old });
    var days = Object.keys(want).sort();
    for (var i = 0; i < days.length; i++) {
      var need = want[days[i]];
      lots.filter(function (x) { return x.from < days[i] && days[i] <= x.to && x.left > 0; })
        .sort(function (a, b) { return a.to < b.to ? -1 : 1; })
        .forEach(function (x) { var u = Math.min(need, x.left); x.left -= u; need -= u; });
      if (need > 0) return 'No comp off can be used on ' + nice(days[i]) + ': a comp off is taken within 30 days of the day worked.';
    }
    return '';
  }
  window.polTest = { credited: credited, check: checkRules, days: leaveDays, setChoices: function (c) { choices = c; } };

  // ── notes for the approver ──
  window.polNote = function (l) {
    var t = l.policy_note != null ? l.policy_note : localNote(l);
    return t ? '<div style="font-size:11px;color:#92400E;background:var(--wal);border-radius:6px;padding:4px 8px;margin-top:4px"><i class="fas fa-circle-info"></i> ' + esc(t) + '</div>' : '';
  };
  function localNote(l) {
    if (l.status !== 'pending' || yr(l.to_date) < FIRST) return '';
    var out = [], emp = person(l.employee_id);
    if (l.leave_type === SICK && gap(l.from_date, l.to_date) + 1 > 2) out.push('Medical certificate needed (more than 2 days in a row)');
    if (l.leave_type === CASUAL && gap(iso(new Date(l.created_at)), l.from_date) < 1) out.push("Less than 1 day's notice: emergencies only");
    if (PLANNED.indexOf(l.leave_type) >= 0) {
      var mine = Object.keys(leaveDays(emp, l.from_date, l.to_date));
      var clash = mine.filter(function (d) { return openLeaves.some(function (o) {
        return o.employee_id !== l.employee_id && o.from_date <= d && o.to_date >= d && leaveDays(person(o.employee_id), d, d)[d]; }); });
      if (clash.length) out.push('Someone else has planned leave on ' + clash.slice(0, 3).map(nice).join(', '));
      var launch = batches.filter(function (b) { return mine.indexOf(b) >= 0 || mine.indexOf(add(b, -1)) >= 0; });
      if (launch.length) out.push('New batch starts on ' + launch.slice(0, 3).map(nice).join(', '));
    }
    return out.join(' · ');
  }
  async function loadChoices() {
    var r = await sb.from('optional_holiday_choices').select('*');
    choices = r.data || [];
  }
  async function prepare() {
    await loadChoices();
    if (SERVER) return;
    var r = await Promise.all([
      sb.from('leave_requests').select('employee_id,leave_type,from_date,to_date,status').in('leave_type', PLANNED).in('status', ['pending', 'approved']).gte('to_date', today()),
      sb.from('activity_events').select('start_date').eq('event_type', 'batch').gte('start_date', today()),
      sb.from('company_offs').select('date')]);
    openLeaves = r[0].data || []; batches = (r[1].data || []).map(function (b) { return b.start_date; }); offs = r[2].data || [];
  }
  function before(name, fn) {
    var orig = window[name];
    if (typeof orig === 'function') window[name] = async function () { await fn(); return orig.apply(this, arguments); };
  }
  before('loadMyData', loadChoices);
  before('renderMyTeam', prepare);
  before('renderLeaves', prepare);

  // ── staff page: apply for leave ──
  var HINT = {};
  HINT[CASUAL] = 'Apply at least 1 day ahead, except in an emergency. 1 day is credited each month.';
  HINT[SICK] = 'Tell your manager as early as you can. A medical certificate is needed for more than 2 days in a row.';
  HINT[ANNUAL] = "Opens after 12 months of service. Apply at least 2 weeks ahead.";
  HINT[COMP] = 'Take a comp off within 30 days of the holiday or weekly off you worked.';
  if (typeof window.openLeaveModal === 'function') {
    window.openLeaveModal = function (type) {
      type = type || CASUAL;
      document.getElementById('md').innerHTML =
        '<div class="mh"><span class="mt">Apply for Leave / WFH</span><button class="xb" onclick="closeMo()"><i class="fas fa-times"></i></button></div>' +
        '<div class="mb2"><div class="fr f1"><div><label class="lbl" for="lt">Leave Type</label><select class="i" id="lt" onchange="polForm()">' +
        TYPES.map(function (t) { return '<option' + (t === type || t.indexOf(type) === 0 ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('') + '</select></div></div>' +
        '<label style="display:flex;gap:8px;align-items:center;font-size:13px;margin-bottom:12px"><input type="checkbox" id="lhalf" onchange="polForm()"> Half day</label>' +
        '<div class="fr"><div><label class="lbl" for="lf">From Date</label><input class="i" type="date" id="lf"></div><div id="lt2-box"><label class="lbl" for="lt2">To Date</label><input class="i" type="date" id="lt2"></div></div>' +
        '<div class="fr f1"><div><label class="lbl" for="lr">Reason</label><textarea class="i" id="lr" placeholder="Brief reason for leave…"></textarea></div></div>' +
        '<div style="background:var(--bg);border-radius:7px;padding:10px;font-size:12px;color:var(--tm)"><i class="fas fa-info-circle"></i> <span id="l-hint"></span> Weekly offs and holidays inside the dates are not counted. Your manager approves the request.</div></div>' +
        '<div class="mf"><button class="btn bo" onclick="closeMo()">Cancel</button><button class="btn bp" id="submit-leave-btn" onclick="submitLeave()"><i class="fas fa-paper-plane"></i> Submit Request</button></div>';
      document.getElementById('mo').classList.add('op');
      window.polForm();
    };
    window.polForm = function () {
      var half = document.getElementById('lhalf').checked, t = v('lt');
      document.getElementById('lt2-box').style.display = half ? 'none' : '';
      document.getElementById('l-hint').textContent = HINT[t] || (t.indexOf('LOP') === 0 || t === 'Unpaid Leave' ? 'These days are deducted from your salary.' : '');
    };
    window.submitLeave = async function () {
      var half = document.getElementById('lhalf').checked, from = v('lf'), to = half ? from : v('lt2'), reason = v('lr');
      var type = v('lt') === 'LOP (Loss of Pay)' ? 'LOP' : v('lt');
      if (!from || !to) { toast(half ? 'Choose the date' : 'Please select from and to dates', 'wa'); return; }
      if (to < from) { toast('To date must be on or after from date', 'wa'); return; }
      setBtnLoad('submit-leave-btn', true, 'Submitting…');
      var stop = function (m) { toast(m, 'wa'); setBtnLoad('submit-leave-btn', false, 'Submit Request'); };
      var days = half ? 0.5 : gap(from, to) + 1;
      if (!SERVER) {
        var b = await sb.from('leave_balances').select('*').eq('employee_id', me.id).in('year', [yr(from), yr(to)]);
        var bad = b.error ? b.error.message : checkRules(me, myLeaves, myHolidayWork, b.data || [], type, from, to, half);
        if (bad) return stop(bad);
        days = sum(leaveDays(me, from, to, half));
      }
      var r = await sb.from('leave_requests').insert({ employee_id: me.id, leave_type: type, from_date: from, to_date: to, days: days, reason: reason, status: 'pending' });
      if (r.error) return stop(r.error.message);
      closeMo(); toast('Leave request submitted!', 'ok');
      await loadMyData(); nav('leaves');
    };
  }

  // ── approving in the original HRMS: decided once; the database takes the days off the balance ──
  async function decide(id, status, paid) {
    var r = await sb.from('leave_requests').update({ status: status, approved_as_paid: !!paid, approved_by: me.id, approved_at: new Date().toISOString() }).eq('id', id).eq('status', 'pending').select();
    if (r.error) return r.error.message;
    return (r.data || [])[0] ? '' : 'This request has already been decided.';
  }
  if (!SERVER && typeof window.actLeave === 'function') {
    window.actLeave = async function (id, status, empId, leaveType, days, isPaid) {
      var bad = await decide(id, status, isPaid);
      if (bad) { toast(bad, 'er'); return; }
      var badge = document.getElementById('ls-' + id), actions = document.getElementById('la-' + id);
      if (badge) { badge.className = 'bx ' + (status === 'approved' ? 'ok' : 'er'); badge.textContent = isPaid ? 'approved (paid)' : status; }
      if (actions) actions.innerHTML = '-';
      toast(isPaid ? 'Leave approved as Paid — no deduction.' : 'Leave ' + status + '!', status === 'approved' ? 'ok' : '');
      await updateBadge();
    };
  }
  if (!SERVER && typeof window.mgrActLeave === 'function') {
    window.mgrActLeave = async function (id, status, empId, leaveType, days, isPaid) {
      var bad = await decide(id, status, isPaid);
      if (bad) { toast(bad, 'er'); return; }
      toast(isPaid ? 'Approved as paid leave — no salary deduction.' : 'Leave ' + status + '!', 'ok');
      renderMyTeam();
    };
  }
  if (!SERVER && typeof window.approveHolidayWork === 'function') {
    window.approveHolidayWork = async function (id, empId, benefit) {       // the database adds the comp off and checks double pay
      var comp = benefit === 'comp_off';
      var r = await sb.from('holiday_work_requests').update({ status: comp ? 'approved_comp' : 'approved_pay', benefit_type: benefit, approved_by: me.id, approved_at: new Date().toISOString() }).eq('id', id).eq('status', 'pending').select();
      if (r.error) { toast(r.error.message, 'er'); return; }
      if (!(r.data || []).length) toast('This request has already been decided.', 'wa');
      else toast(comp ? 'Comp off granted. The balance is updated.' : 'Double pay approved. Payroll adds it for that month.', 'ok');
      renderDashboard();
    };
  }

  // ── payroll (original HRMS): only this month's loss of pay and double pay ──
  function monthEnds(y, m) { return [y + '-' + String(m).padStart(2, '0') + '-01', iso(new Date(y, m, 0))]; }
  async function dayData() {
    await loadChoices();
    var r = await sb.from('company_offs').select('date'); offs = r.data || [];
  }
  window.polLop = async function (y, m, empId) {
    y = num(y); m = num(m);
    var e = monthEnds(y, m), out = {};
    await dayData();
    var q = sb.from('leave_requests').select('*').eq('status', 'approved').in('leave_type', ['LOP', 'Unpaid Leave']).lte('from_date', e[1]).gte('to_date', e[0]);
    if (empId) q = q.eq('employee_id', empId);
    var r = await q;
    if (r.error) { toast(r.error.message, 'er'); throw new Error(r.error.message); }
    (r.data || []).forEach(function (l) {
      if (l.approved_as_paid) return;
      var ds = leaveDays(person(l.employee_id), l.from_date, l.to_date, num(l.days) === 0.5);
      out[l.employee_id] = (out[l.employee_id] || 0) + sum(ds, function (d) { return d >= e[0] && d <= e[1]; });
    });
    return { data: Object.keys(out).map(function (k) { return { employee_id: k, used_days: out[k] }; }) };
  };
  window.polLopOne = async function (y, m, empId) { var r = await window.polLop(y, m, empId); return r.data[0] ? r.data[0].used_days : 0; };
  window.polDouble = async function (y, m) {      // approved double pay: one more day's pay for each fixed holiday worked
    var e = monthEnds(num(y), num(m)), map = {};
    var r = await sb.from('holiday_work_requests').select('*').eq('status', 'approved_pay').gte('holiday_date', e[0]).lte('holiday_date', e[1]);
    if (r.error) { toast(r.error.message, 'er'); throw new Error(r.error.message); }
    (r.data || []).forEach(function (w) { map[w.employee_id] = (map[w.employee_id] || 0) + (num(w.hours_worked) >= 8 ? 1 : 0.5); });
    return map;
  };
  if (!SERVER && typeof window.renderPayroll === 'function') {
    var payroll = window.renderPayroll;
    window.renderPayroll = async function () {
      await payroll();
      var box = document.createElement('div'); box.id = 'pol-absent';
      document.getElementById('ct').appendChild(box);
      ['pr-month', 'pr-year'].forEach(function (id) { var el = document.getElementById(id); if (el) el.addEventListener('change', window.polAbsent); });
      await window.polAbsent();
    };
    window.polAbsent = async function () {        // days with no clock-in and no leave: HR confirms before any pay is cut
      var y = num(v('pr-year')), m = num(v('pr-month')), e = monthEnds(y, m), last = e[1] < today() ? e[1] : add(today(), -1), box = document.getElementById('pol-absent');
      if (!box) return;
      box.innerHTML = '';
      if (y < FIRST || last < e[0]) return;
      await dayData();
      var r = await Promise.all([sb.from('attendance').select('employee_id,date,check_in,status').gte('date', e[0]).lte('date', last),
        sb.from('leave_requests').select('*').in('status', ['pending', 'approved']).lte('from_date', last).gte('to_date', e[0]),
        window.polDouble(y, m)]);
      if (r[0].error || r[1].error) { toast((r[0].error || r[1].error).message, 'er'); return; }
      var rows = [];
      employees.filter(function (p) { return p.role !== 'admin' && ['active', 'probation'].indexOf(p.status) >= 0; }).forEach(function (p) {
        var from = p.date_of_joining && p.date_of_joining > e[0] ? p.date_of_joining : e[0];
        var miss = Object.keys(leaveDays(p, from, last)).filter(function (d) {
          return !r[0].data.some(function (a) { return a.employee_id === p.id && a.date === d && a.check_in && a.status !== 'absent'; }) &&
            !r[1].data.some(function (l) { return l.employee_id === p.id && l.from_date <= d && l.to_date >= d; });
        });
        if (miss.length) rows.push('<tr><td style="font-weight:600">' + esc(p.first_name) + ' ' + esc(p.last_name) + '</td><td>' + miss.map(function (d) {
          return '<button class="btn bo bsm" style="margin:2px" onclick="polApplyLop(\'' + esc(p.id) + '\',\'' + d + '\',this)">' + esc(nice(d)) + ': apply LOP</button>'; }).join('') + '</td></tr>');
      });
      var dbl = Object.keys(r[2]).map(function (id) { var p = person(id); return esc(p.first_name) + ' ' + esc(p.last_name) + ': ' + r[2][id] + ' day'; });
      box.innerHTML = '<div class="card"><div class="ch"><span class="ctitle">Absent without leave</span></div><div class="ct2"><div style="font-size:12px;color:var(--tm);margin-bottom:8px">Days with no clock-in and no leave. Nothing is deducted until you apply it. If the person was working, ask them to send a regularisation. Run payroll after this.</div></div>' +
        (rows.length ? '<div class="tw"><table><thead><tr><th>Employee</th><th>Days</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>' : '<div class="ct2" style="font-size:13px">None for this month so far.</div>') + '</div>' +
        (dbl.length ? '<div class="card"><div class="ct2" style="font-size:13px"><strong>Double pay added when you run payroll:</strong> ' + dbl.join(', ') + '</div></div>' : '');
    };
    window.polApplyLop = async function (empId, d, btn) {
      btn.disabled = true;
      var r = await sb.from('leave_requests').insert({ employee_id: empId, leave_type: 'LOP', from_date: d, to_date: d, days: 1, reason: 'Absent without leave, confirmed by HR', status: 'approved', approved_by: me.id, approved_at: new Date().toISOString() });
      if (r.error) { toast(r.error.message, 'er'); btn.disabled = false; return; }
      toast('Loss of pay applied for ' + nice(d) + '.', 'ok'); renderPayroll();
    };
  }

  // ── staff dashboard: a day without a clock-out ──
  if (!SERVER && typeof window.openLeaveModal === 'function' && typeof window.renderDashboard === 'function') {
    var dash = window.renderDashboard;
    window.renderDashboard = async function () {
      await dash.apply(this, arguments);
      var open = myAttendance.filter(function (a) { return a.date < today() && yr(a.date) >= FIRST && a.check_in && !a.check_out && !myRegularisations.some(function (g) { return g.date === a.date && g.status !== 'rejected'; }); });
      if (!open.length) return;
      var el = document.createElement('div');
      el.style.cssText = 'background:var(--wal);color:#92400E;border-radius:8px;padding:11px;font-size:13px;margin-bottom:14px';
      el.innerHTML = 'You did not clock out on ' + esc(open.map(function (a) { return nice(a.date); }).join(', ')) + '. <button class="btn bo bsm" onclick="openRegularisationModal()">Send a correction</button>';
      var ct = document.getElementById('ct'); ct.insertBefore(el, ct.firstChild);
    };
  }

  // ── documents are private: open them with a short-lived link ──
  if (!SERVER) document.addEventListener('click', async function (ev) {
    var a = ev.target.closest && ev.target.closest('a[href*="/object/public/documents/"]');
    if (!a) return;
    ev.preventDefault();
    var w = window.open('', '_blank'), path = decodeURIComponent(a.href.split('/object/public/documents/')[1].split('?')[0]);
    var r = await sb.storage.from('documents').createSignedUrl(path, 60, a.hasAttribute('download') ? { download: true } : undefined);
    if (r.error) { if (w) w.close(); toast('This file could not be opened: ' + r.error.message, 'er'); return; }
    if (w) w.location = r.data.signedUrl; else location.href = r.data.signedUrl;
  });

  // ── staff page: holiday worked, or a holiday that fell on the weekly off ──
  if (typeof window.openHolidayWorkModal === 'function') {
    window.openHolidayWorkModal = function () {
      var past = holidays.filter(function (h) { return h.date <= today() && window.polDayOff(h) && (yr(today()) < FIRST || yr(h.date) >= FIRST); }).reverse();
      // weekly offs worked this month (clocked in, or corrected) that have no request yet
      var worked = myAttendance.filter(function (a) { return a.check_in && day(a.date).getDay() === (me.weekly_off_day == null ? 0 : me.weekly_off_day) && !myHolidayWork.some(function (w) { return w.holiday_date === a.date; }); });
      if (!past.length && !worked.length) { toast('No holidays or weekly offs found to report work on.', 'wa'); return; }
      document.getElementById('md').innerHTML =
        '<div class="mh"><span class="mt">Report Holiday Work</span><button class="xb" onclick="closeMo()"><i class="fas fa-times"></i></button></div><div class="mb2">' +
        '<div style="background:var(--wal);color:#92400E;border-radius:8px;padding:11px;font-size:12px;margin-bottom:16px"><i class="fas fa-info-circle"></i> Your manager must ask or approve before you work on a holiday. You get a <strong>comp off</strong>, taken within 30 days, or <strong>double pay</strong> (fixed holidays only). Work on your weekly off earns a comp off. If a fixed holiday fell on your weekly off, ask for another day off here.</div>' +
        '<div class="fr f1"><div><label class="lbl" for="hw-hol">Day</label><select class="i" id="hw-hol" onchange="polHw()"><option value="">Select the day…</option>' + worked.map(function (a) {
          return '<option value="off:' + esc(a.date) + '">Weekly off (' + esc(nice(a.date)) + ')</option>'; }).join('') + past.map(function (h) {
          return '<option value="' + esc(h.id) + '">' + esc(h.name) + ' (' + esc(nice(h.date)) + ')</option>'; }).join('') + '</select></div></div>' +
        '<div class="fr f1"><div><label class="lbl" for="hw-hrs">What happened</label><select class="i" id="hw-hrs" onchange="polHw()"><option value="8">I worked a full day (8 hours)</option><option value="4">I worked a half day (4 hours)</option><option value="0">It fell on my weekly off</option></select></div></div>' +
        '<div class="fr f1" id="hw-pref-box"><div><label class="lbl" for="hw-pref">Preferred Benefit</label><select class="i" id="hw-pref"><option value="comp_off">Comp off</option><option value="double_pay">Double pay (2x)</option></select></div></div>' +
        '<div class="fr f1"><div><label class="lbl" for="hw-reason">Details</label><textarea class="i" id="hw-reason" placeholder="Work done, or anything HR should know…"></textarea></div></div></div>' +
        '<div class="mf"><button class="btn bo" onclick="closeMo()">Cancel</button><button class="btn bp" id="submit-hw-btn" onclick="submitHolidayWork()"><i class="fas fa-paper-plane"></i> Submit Request</button></div>';
      document.getElementById('mo').classList.add('op');
    };
    window.polHw = function () { document.getElementById('hw-pref-box').style.display = v('hw-hrs') === '0' || v('hw-hol').indexOf('off:') === 0 ? 'none' : ''; };
    window.submitHolidayWork = async function () {
      var pick = v('hw-hol'), off = pick.indexOf('off:') === 0 ? pick.slice(4) : '';
      var h = off ? { id: null, date: off, name: 'your weekly off day' } : holidays.find(function (x) { return x.id === pick; });
      var hours = num(v('hw-hrs')), pref = hours && !off ? v('hw-pref') : 'comp_off';
      if (!h) { toast('Select the day', 'wa'); return; }
      if (off && !hours) { toast('Choose how long you worked', 'wa'); return; }
      if (myHolidayWork.some(function (w) { return (h.id && w.holiday_id === h.id) || w.holiday_date === h.date; })) { toast('You have already sent a request for this holiday', 'wa'); return; }
      if (!hours && day(h.date).getDay() !== (me.weekly_off_day == null ? 0 : me.weekly_off_day)) { toast('This holiday was not on your weekly off', 'wa'); return; }
      if (pref === 'double_pay' && h.type === 'Optional' && yr(h.date) >= FIRST) { toast('Double pay is only for fixed holidays', 'wa'); return; }
      setBtnLoad('submit-hw-btn', true, 'Submitting…');
      var r = await sb.from('holiday_work_requests').insert({ employee_id: me.id, holiday_id: h.id, holiday_date: h.date, holiday_name: h.name, hours_worked: hours,
        reason: (hours ? '' : 'Holiday fell on weekly off. ') + v('hw-reason'), benefit_type: pref, status: 'pending' });
      if (r.error) { toast('Error: ' + r.error.message, 'er'); setBtnLoad('submit-hw-btn', false, 'Submit Request'); return; }
      closeMo(); toast('Request sent.', 'ok'); await loadMyData(); nav('leaves');
    };
  }

  // ── holiday calendar ──
  window.polYear = function (list) { return list.filter(function (h) { return yr(h.date) === holYear; }); };
  window.polPick = function () { return holYear >= FIRST ? 'each person chooses 1' : 'any 4 of 5'; };
  window.polSetYear = function (y) { holYear = parseInt(y, 10); window.renderHolidays(); };
  function yearSelect() {
    var ys = holidays.map(function (h) { return yr(h.date); }).concat([new Date().getFullYear()]).filter(function (y, i, a) { return a.indexOf(y) === i; }).sort();
    return '<select class="i" style="width:100px" aria-label="Year" onchange="polSetYear(this.value)">' + ys.map(function (y) { return '<option' + (y === holYear ? ' selected' : '') + '>' + y + '</option>'; }).join('') + '</select>';
  }
  async function saveChoice(empId, holidayId) {
    var old = choices.find(function (c) { var h = holidays.find(function (x) { return x.id === c.holiday_id; }); return c.employee_id === empId && h && yr(h.date) === holYear; });
    var r = !holidayId ? (old ? await sb.from('optional_holiday_choices').delete().eq('id', old.id) : {}) :
      old ? await sb.from('optional_holiday_choices').update({ holiday_id: holidayId }).eq('id', old.id) :
        await sb.from('optional_holiday_choices').insert({ employee_id: empId, holiday_id: holidayId });
    if (r.error) toast(r.error.message, 'er'); else toast('Optional holiday saved.', 'ok');
    await loadChoices(); window.renderHolidays();
  }
  window.polChoose = function (holidayId) { saveChoice(me.id, holidayId); };
  window.polChooseFor = function (empId, holidayId) { saveChoice(empId, holidayId); };

  var staffPage = typeof window.openLeaveModal === 'function';
  if (staffPage && typeof window.renderHolidays === 'function') {
    window.renderHolidays = function () {
      var list = window.polYear(holidays), fixed = list.filter(function (h) { return h.type !== 'Optional'; }), opt = list.filter(function (h) { return h.type === 'Optional'; });
      var picks = holYear >= FIRST, now = today(), mine = picks ? opt.find(function (h) { return window.polDayOff(h); }) : null;
      var canChange = !mine || gap(now, mine.date) >= 14;
      var row = function (h, right) {
        var d = day(h.date), o = h.type === 'Optional';
        return '<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--bd);' + (h.date < now ? 'opacity:.5' : '') + '"><div style="text-align:center;min-width:40px;background:var(--' + (o ? 'wal' : 'pl') + ');border-radius:7px;padding:4px"><div style="font-size:14px;font-weight:700;color:' + (o ? '#92400E' : 'var(--p)') + '">' + d.getDate() + '</div><div style="font-size:9px;color:' + (o ? '#92400E' : 'var(--p)') + ';text-transform:uppercase">' + d.toLocaleString('en-IN', { month: 'short' }) + '</div></div>' +
          '<div style="flex:1"><div style="font-size:13px;font-weight:600">' + esc(h.name) + '</div><span style="font-size:11px;color:var(--tm)">' + d.toLocaleString('en-IN', { weekday: 'long' }) + '</span></div>' + right + '</div>';
      };
      var pickBtn = function (h) {
        if (!picks) return '';
        if (mine && mine.id === h.id) return '<span class="bx ok">Your choice</span>';
        return canChange && gap(now, h.date) >= 14 ? '<button class="btn bo bsm" onclick="polChoose(\'' + esc(h.id) + '\')">' + (mine ? 'Change to this' : 'Choose') + '</button>' : '';
      };
      document.getElementById('ct').innerHTML = '<div class="ph"><div><h2>Holiday Calendar</h2><p>' + fixed.length + ' fixed holidays' +
        (opt.length ? (picks ? ' + 1 optional holiday of your choice' : ' + choose any 4 from ' + opt.length + ' optional holidays') : '') + '</p></div>' + yearSelect() + '</div>' +
        '<div class="g2"><div class="card"><div class="ch"><span class="ctitle">Fixed holidays</span></div><div class="ct2">' + (fixed.map(function (h) { return row(h, ''); }).join('') || '<div class="empty">No holidays added for this year yet.</div>') + '</div></div>' +
        '<div class="card"><div class="ch"><span class="ctitle">Optional holidays</span></div><div class="ct2">' + (picks ? '<div style="font-size:12px;color:var(--tm);margin-bottom:8px">Choose 1, at least 2 weeks ahead. Only your choice is a day off for you.</div>' : '') +
        (opt.map(function (h) { return row(h, pickBtn(h)); }).join('') || '<div class="empty">None this year.</div>') + '</div></div></div>' +
        '<div class="card"><div class="ch"><span class="ctitle">' + esc(new Date().toLocaleString('en-IN', { month: 'long', year: 'numeric' })) + '</span></div><div class="ct2">' + buildCal() + '</div></div>';
    };
  } else if (typeof window.renderHolidays === 'function') {
    var adminHolidays = window.renderHolidays;
    window.renderHolidays = async function () {
      await loadChoices();
      await adminHolidays();
      var head = document.querySelector('#ct .ph'), ct = document.getElementById('ct');
      if (head) { var box = document.createElement('div'); box.innerHTML = yearSelect(); head.insertBefore(box, head.lastElementChild); }
      if (holYear < FIRST) return;
      var opt = window.polYear(holidays).filter(function (h) { return h.type === 'Optional'; });
      var card = document.createElement('div');
      card.className = 'card'; card.style.marginTop = '16px';
      card.innerHTML = '<div class="ch"><span class="ctitle">Optional holiday choices ' + holYear + '</span></div><div class="tw"><table><thead><tr><th>Employee</th><th>Optional holiday</th></tr></thead><tbody>' +
        employees.filter(function (e) { return ['active', 'probation', 'on-leave'].indexOf(e.status || 'active') >= 0; }).map(function (e) {
          return '<tr><td>' + esc(e.first_name) + ' ' + esc(e.last_name) + '</td><td><select class="i" style="max-width:260px" aria-label="Optional holiday" onchange="polChooseFor(\'' + esc(e.id) + '\',this.value)"><option value="">Not chosen</option>' +
            opt.map(function (h) { return '<option value="' + esc(h.id) + '"' + (window.polDayOff(h, e.id) ? ' selected' : '') + '>' + esc(h.name) + ' (' + esc(nice(h.date)) + ')</option>'; }).join('') + '</select></td></tr>';
        }).join('') + '</tbody></table></div>';
      ct.appendChild(card);
    };
  }
})();
