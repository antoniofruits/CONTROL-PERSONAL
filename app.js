/* CONFIGURACIÓ SUPABASE: posa la URL i la clau pública del teu projecte. */
const SUPABASE_URL = "https://gwruerdncotpqjgubzsm.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_T1QAY5lLN_eXs4snF4vQoA_WkcOYV0i";

const isConfigured = SUPABASE_URL.startsWith("https://") && !SUPABASE_URL.includes("POSA_AQUI") && !SUPABASE_ANON_KEY.includes("POSA_AQUI") && !SUPABASE_ANON_KEY.startsWith("sb_secret_");
const db = isConfigured ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const ids = ["companySelect","adminCompanyBadge","workerPortalCompany","employeeCode","toggleCodeBtn","entryBtn","exitBtn","resultCard","resultIcon","resultTitle","resultText","connectionDot","connectionText","currentDate","currentTime","adminEmail","adminPassword","adminLoginBtn","adminLogin","adminPanel","adminUser","recordsBody","employeesBody","refreshBtn","exportBtn","exportSummaryBtn","logoutBtn","employeeSearch","employeeFilter","monthFilter","dayFilter","typeFilter","clearFiltersBtn","recordCount","employeeForm","editingEmployeeId","employeeName","employeeAdminCode","employeeActive","saveEmployeeBtn","cancelEditEmployeeBtn","employeeListSearch","employeeSort","employeeCount","employeeMonthSummary","summaryPlaceholder","summaryContent","summaryEmployeeName","summaryMonthLabel","summaryTotalHours","summaryWorkedDays","workCalendar","dailySummaryBody","bulkProgress","bulkProgressTitle","bulkProgressText","cancelBulkBtn","punchEditorCategory","punchEditorForm","editPunchEmployee","editPunchDate","editPunchEntry1","editPunchExit1","editPunchEntry2","editPunchExit2","editPunchHours","editPunchReason","loadPunchDayBtn","savePunchDayBtn","clearPunchDayBtn","batchStartDate","batchEndDate","batchEntry1","batchExit1","batchEntry2","batchExit2","batchReason","createBatchDaysBtn","weekdayPicker","employeeDocument","workerPortalDetails","workerPortalLogin","workerPortalCode","workerPortalMonth","workerPortalBtn","workerPortalPanel","workerPortalName","workerPortalMonthLabel","workerPortalHours","workerPortalDays","workerPortalCalendar","workerPortalRecords","workerPortalCloseBtn","batchAllActive","autoPunchStatus","autoPunchEnabled","autoPunchMode","autoPunchEntry1","autoPunchExit1","autoPunchEntry2","autoPunchExit2","saveAutoPunchBtn","notificationBtn","editCalendarMonth","editPunchCalendar","editSelectedDate","editFullDayBtn","editHalfDayBtn","editPunchExit1Label","editPunchEntry2Label","editPunchExit2Label"];
const els = Object.fromEntries(ids.map(id => [id, document.getElementById(id)]));

let currentRecords = [];
let filteredRecords = [];
let employees = [];
let employeeStatus = "all";
let currentAdminEmail = "";
let currentAdminCompanySlug = "";
let currentAdminCompanyName = "";
let cancelBulkRequested = false;
let activeBulkJobId = localStorage.getItem("agrocheck_active_bulk_job") || "";
let bulkPollTimer = null;
const PRIMARY_ADMIN_EMAILS = [
  "admin@antoniofruits.com",
  "admin@jordifruits.com"
];

function updateClock() {
  const now = new Date();
  els.currentTime.textContent = now.toLocaleTimeString("ca-ES", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  els.currentDate.textContent = now.toLocaleDateString("ca-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
function setConnection(ok, text) { els.connectionDot.classList.toggle("online", ok); els.connectionDot.classList.toggle("offline", !ok); els.connectionText.textContent = text; }
function showResult(ok, title, text) { els.resultCard.classList.add("hidden"); void els.resultCard.offsetWidth; els.resultCard.classList.remove("hidden"); els.resultCard.classList.toggle("error", !ok); els.resultIcon.textContent = ok ? "✓" : "!"; els.resultTitle.textContent = title; els.resultText.textContent = text; clearTimeout(showResult.timer); showResult.timer = setTimeout(() => els.resultCard.classList.add("hidden"), 7000); }
function setBusy(busy) { els.entryBtn.disabled = busy; els.exitBtn.disabled = busy; }

async function loadCompanies() {
  if (!db) return;
  const { data, error } = await db.from("empreses").select("slug,nom").eq("actiu", true).order("nom");
  if (!error && data && data.length) {
    const opts = data.map(c => `<option value="${escapeHtml(c.slug)}">${escapeHtml(c.nom)}</option>`).join("");
    if (els.companySelect) els.companySelect.innerHTML = opts;
    if (els.workerPortalCompany) els.workerPortalCompany.innerHTML = opts;
  }
}

async function verifyConnection() {
  if (!db) return setConnection(false, "Falta configurar Supabase a app.js");
  const { error } = await db.from("empreses").select("id").limit(1);
  if (!error) await loadCompanies();
  setConnection(!error, error ? `Error de connexió: ${error.message}` : "Connectat a Supabase");
}

function parseCodeRange(value) {
  const clean = value.trim();
  const match = clean.match(/^(\d+)\s*-\s*(\d+)$/);
  if (!match) return null;
  const first = Number(match[1]);
  const last = Number(match[2]);
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || last - first > 199) return [];
  return { first, last, total: last - first + 1 };
}
async function registerSinglePunch(code, type) {
  const companySlug = els.companySelect?.value || "antoniofruits";
  const { data, error } = await db.rpc("registrar_fitxatge_empresa", { p_codi: code, p_tipus: type, p_empresa_slug: companySlug });
  if (error) throw error;
  return Array.isArray(data) ? data[0] : data;
}
async function startServerBulkPunch(range, type) {
  const companySlug = els.companySelect?.value || "antoniofruits";
  const { data, error } = await db.rpc("iniciar_fitxatge_grup_servidor_empresa", {
    p_empresa_slug: companySlug,
    p_codi_inici: range.first,
    p_codi_fi: range.last,
    p_tipus: type
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  activeBulkJobId = row.job_id;
  localStorage.setItem("agrocheck_active_bulk_job", activeBulkJobId);
  els.bulkProgress.classList.add("server-job");
  els.bulkProgress.classList.remove("hidden");
  els.bulkProgressTitle.textContent = `${type === "entrada" ? "Entrades" : "Sortides"} en grup al servidor`;
  els.bulkProgressText.textContent = `${row.total_actius ?? 0} actius en cua · ${row.omitits ?? 0} inactius o inexistents omesos. Pots tancar l’aplicació.`;
  monitorBulkJob(activeBulkJobId, true);
  return row;
}
async function monitorBulkJob(jobId, immediate = false) {
  clearTimeout(bulkPollTimer);
  if (!jobId || !db) return;
  const run = async () => {
    const { data, error } = await db.rpc("estat_fitxatge_grup_servidor", { p_job_id: jobId });
    if (error) {
      els.bulkProgressText.textContent = `No s'ha pogut consultar el procés: ${error.message}`;
      bulkPollTimer = setTimeout(run, 10000);
      return;
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      localStorage.removeItem("agrocheck_active_bulk_job");
      activeBulkJobId = "";
      els.bulkProgress.classList.add("hidden");
      return;
    }
    els.bulkProgress.classList.remove("hidden");
    els.bulkProgress.classList.add("server-job");
    els.bulkProgressTitle.textContent = `Fitxatge en grup · ${row.estat}`;
    els.bulkProgressText.textContent = `${row.processats}/${row.total} processats · ${row.correctes} correctes · ${row.errors} errors · ${row.omesos} omesos`;
    if (["completat","cancel_lada","error"].includes(row.estat)) {
      localStorage.removeItem("agrocheck_active_bulk_job");
      activeBulkJobId = "";
      const ok = row.estat === "completat" && Number(row.errors) === 0;
      showResult(ok, "Fitxatge en grup finalitzat", `${row.correctes} correctes · ${row.errors} errors · ${row.omesos} omesos.`);
      notifyUser("AgroCheck · Fitxatge en grup", `${row.correctes} correctes, ${row.errors} errors i ${row.omesos} omesos.`);
      setTimeout(() => els.bulkProgress.classList.add("hidden"), 8000);
      return;
    }
    bulkPollTimer = setTimeout(run, 5000);
  };
  if (immediate) await run(); else bulkPollTimer = setTimeout(run, 1500);
}
async function registerPunch(type) {
  const raw = els.employeeCode.value.trim();
  if (!raw) return showResult(false, "Falta el codi", "Introdueix el codi de treballador abans de fitxar.");
  if (!db) return showResult(false, "Supabase no configurat", "Obre app.js i posa la URL i la clau pública del projecte.");
  const range = parseCodeRange(raw);
  if (range && range.total === 0) return showResult(false, "Rang incorrecte", "Escriu un rang vàlid, per exemple 1-35. El màxim és de 200 codis.");
  if (!range) {
    setBusy(true);
    try {
      const record = await registerSinglePunch(raw, type);
      const stamp = new Date(record.data_hora).toLocaleString("ca-ES", { timeZone: "Europe/Madrid", dateStyle: "short", timeStyle: "medium" });
      showResult(true, type === "entrada" ? "Entrada registrada" : "Sortida registrada", `${record.nom} · ${stamp}`);
      els.employeeCode.value = ""; els.employeeCode.focus();
    } catch (error) { showResult(false, "No s'ha pogut registrar", humanizeError(error.message)); }
    finally { setBusy(false); }
    return;
  }
  if (!window.confirm(`Es crearà una cua al servidor per als codis ${range.first}-${range.last}. Continuarà encara que tanquis l'aplicació. Vols continuar?`)) return;
  setBusy(true);
  try {
    const row = await startServerBulkPunch(range, type);
    showResult(true, "Fitxatge en grup iniciat", `${row.total_actius ?? 0} empleats actius en cua. Pots tancar l'aplicació.`);
    els.employeeCode.value = "";
  } catch (error) {
    showResult(false, "No s'ha pogut iniciar", humanizeError(error.message));
  } finally { setBusy(false); }
}
function humanizeError(message = "") { if (message.includes("CODI_INCORRECTE")) return "El codi no correspon a cap treballador actiu."; if (message.includes("FITXATGE_DUPLICAT")) return "Aquest treballador ja ha registrat aquest mateix tipus consecutivament."; return message || "S'ha produït un error inesperat."; }

async function resolveAdminCompany(userId, email) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const { data: adminRow, error: adminErr } = await db
    .from("administradors_empresa")
    .select("empresa_id, es_admin_principal, email")
    .eq("user_id", userId)
    .maybeSingle();

  if (adminErr || !adminRow || !adminRow.empresa_id) return null;

  const { data: companyRow, error: companyErr } = await db
    .from("empreses")
    .select("id, slug, nom, actiu")
    .eq("id", adminRow.empresa_id)
    .maybeSingle();

  if (companyErr || !companyRow || !companyRow.slug) return null;

  return {
    slug: String(companyRow.slug).toLowerCase(),
    name: companyRow.nom || companyRow.slug,
    isPrimary: Boolean(adminRow.es_admin_principal) || PRIMARY_ADMIN_EMAILS.includes(cleanEmail)
  };
}

async function adminLogin() {
  if (!db) return showResult(false, "Supabase no configurat", "Configura el projecte abans d'entrar.");
  const email = els.adminEmail.value.trim(), password = els.adminPassword.value;
  if (!email || !password) return showResult(false, "Dades incompletes", "Escriu el correu i la contrasenya.");
  els.adminLoginBtn.disabled = true;
  const { data, error } = await db.auth.signInWithPassword({ email, password });
  els.adminLoginBtn.disabled = false;
  if (error) return showResult(false, "Accés denegat", error.message);
  await openAdmin(data.user.email, data.user.id);
  await loadAdminData();
}

async function openAdmin(email, userId = null) {
  currentAdminEmail = String(email || "").trim().toLowerCase();
  els.adminUser.textContent = email;
  els.adminLogin.classList.add("hidden");
  els.adminPanel.classList.remove("hidden");

  let uid = userId;
  if (!uid && db) {
    const { data } = await db.auth.getUser();
    uid = data?.user?.id || null;
  }

  const info = uid ? await resolveAdminCompany(uid, currentAdminEmail) : null;
  currentAdminCompanySlug = info?.slug || "";
  currentAdminCompanyName = info?.name || "";

  if (els.adminCompanyBadge) els.adminCompanyBadge.textContent = currentAdminCompanyName || "";
  if (currentAdminCompanySlug && els.companySelect) {
    const hasOption = [...els.companySelect.options].some(o => o.value === currentAdminCompanySlug);
    if (hasOption) els.companySelect.value = currentAdminCompanySlug;
  }

  const canEditPunch = Boolean(currentAdminCompanySlug) && (info?.isPrimary || PRIMARY_ADMIN_EMAILS.includes(currentAdminEmail));
  els.punchEditorCategory.classList.toggle("hidden", !canEditPunch);
}

async function loadAdminData() {
  await Promise.all([loadEmployees(), loadRecords()]);
  if (currentAdminCompanySlug) await loadAutoPunchConfig();
  await loadSuperAdminData();
}
async function loadEmployees() {
  els.employeesBody.innerHTML = '<tr><td colspan="6" class="empty-row">Carregant...</td></tr>';
  const { data, error } = await db.from("empleats").select("id,nom,codi,dni_nie,actiu,created_at").order("nom");
  if (error) { els.employeesBody.innerHTML = `<tr><td colspan="4" class="empty-row">${escapeHtml(error.message)}</td></tr>`; return; }
  employees = data || [];
  els.employeeFilter.innerHTML = '<option value="">Tots els empleats</option>' + employees.map(e => `<option value="${e.id}">${escapeHtml(e.nom)} (${escapeHtml(e.codi)})</option>`).join("");
  els.editPunchEmployee.innerHTML = '<option value="">Selecciona un empleat</option>' + employees.map(e => `<option value="${e.id}">${escapeHtml(e.nom)} (${escapeHtml(e.codi)})</option>`).join("");
  renderEmployees();
  applyFilters();
  renderEditPunchCalendar();
}
function renderEmployees() {
  const search = els.employeeListSearch.value.trim().toLowerCase();
  const list = employees.filter(e => {
    const statusOk = employeeStatus === "all" || (employeeStatus === "active" ? e.actiu : !e.actiu);
    const searchOk = !search || e.nom.toLowerCase().includes(search) || String(e.codi).toLowerCase().includes(search);
    return statusOk && searchOk;
  });

  const sortMode = els.employeeSort.value;
  list.sort((a, b) => {
    if (sortMode === "id-desc") return Number(b.id) - Number(a.id);
    if (sortMode === "name-asc") return a.nom.localeCompare(b.nom, "ca", { sensitivity: "base" });
    if (sortMode === "name-desc") return b.nom.localeCompare(a.nom, "ca", { sensitivity: "base" });
    return Number(a.id) - Number(b.id);
  });
  const totalEmployees = employees.length;
  const activeEmployees = employees.filter(e => e.actiu).length;
  const inactiveEmployees = totalEmployees - activeEmployees;
  const allCountEl = document.getElementById("employeeStatusAllCount");
  const activeCountEl = document.getElementById("employeeStatusActiveCount");
  const inactiveCountEl = document.getElementById("employeeStatusInactiveCount");
  if (allCountEl) allCountEl.textContent = totalEmployees;
  if (activeCountEl) activeCountEl.textContent = activeEmployees;
  if (inactiveCountEl) inactiveCountEl.textContent = inactiveEmployees;

  els.employeeCount.textContent = `${list.length} ${list.length === 1 ? "empleat" : "empleats"}`;
  els.employeesBody.innerHTML = list.length ? list.map(e => `<tr>
    <td>${escapeHtml(e.nom)}</td>
    <td>${escapeHtml(e.codi)}</td>
    <td>${escapeHtml(e.dni_nie || "—")}</td>
    <td><span class="badge ${e.actiu ? "active-status" : "inactive-status"}">${e.actiu ? "Actiu" : "Inactiu"}</span></td>
    <td>${new Date(e.created_at).toLocaleDateString("ca-ES", { timeZone: "Europe/Madrid" })}</td>
    <td><div class="row-actions">
      <button type="button" class="mini-btn" data-edit-employee="${e.id}">Editar</button>
      <button type="button" class="mini-btn ${e.actiu ? "danger-text" : "success-text"}" data-toggle-employee="${e.id}">${e.actiu ? "Desactivar" : "Activar"}</button>
    </div></td>
  </tr>`).join("") : '<tr><td colspan="6" class="empty-row">No hi ha empleats amb aquests filtres.</td></tr>';
}

function resetEmployeeForm() {
  els.employeeForm.reset();
  els.editingEmployeeId.value = "";
  els.employeeActive.value = "true";
  els.saveEmployeeBtn.textContent = "Crear empleat";
  els.cancelEditEmployeeBtn.classList.add("hidden");
}

function editEmployee(id) {
  const employee = employees.find(e => String(e.id) === String(id));
  if (!employee) return;
  els.editingEmployeeId.value = employee.id;
  els.employeeName.value = employee.nom;
  els.employeeAdminCode.value = employee.codi;
  els.employeeActive.value = String(employee.actiu);
  els.employeeDocument.value = employee.dni_nie || "";
  els.saveEmployeeBtn.textContent = "Guardar canvis";
  els.cancelEditEmployeeBtn.classList.remove("hidden");
  els.employeeName.focus();
  els.employeeForm.scrollIntoView({ behavior: "smooth", block: "center" });
}

async function saveEmployee(event) {
  event.preventDefault();
  const id = els.editingEmployeeId.value;
  const nom = els.employeeName.value.trim();
  const codi = els.employeeAdminCode.value.trim();
  const actiu = els.employeeActive.value === "true";
  const dni_nie = els.employeeDocument.value.trim().toUpperCase() || null;
  if (!nom || !codi) return showResult(false, "Dades incompletes", "Escriu el nom i el codi del treballador.");
  els.saveEmployeeBtn.disabled = true;
  try {
    const { data, error } = await db.rpc("admin_guardar_empleat", {
      p_id: id ? Number(id) : null,
      p_nom: nom,
      p_codi: codi,
      p_dni_nie: dni_nie,
      p_actiu: actiu
    });
    if (error) throw error;
    const savedEmployee = Array.isArray(data) ? data[0] : data;
    if (!savedEmployee?.id) throw new Error("No s'ha pogut confirmar l'actualització de l'empleat.");
    showResult(true, id ? "Empleat actualitzat" : "Empleat creat", `${nom} · codi ${codi}`);
    resetEmployeeForm();
    await loadEmployees();
    applyFilters();
  } catch (error) {
    const duplicate = error.message?.includes("duplicate key") || error.code === "23505";
    showResult(false, "No s'ha pogut guardar", duplicate ? "Aquest codi o DNI/NIE ja està assignat a un altre empleat." : error.message);
  } finally {
    els.saveEmployeeBtn.disabled = false;
  }
}

async function toggleEmployee(id) {
  const employee = employees.find(e => String(e.id) === String(id));
  if (!employee) return;
  const action = employee.actiu ? "desactivar" : "activar";
  if (!window.confirm(`Vols ${action} ${employee.nom}?`)) return;
  const { error } = await db.rpc("admin_canviar_estat_empleat", { p_empleat_id: Number(employee.id), p_actiu: !employee.actiu });
  if (error) return showResult(false, "No s'ha pogut actualitzar", humanizeError(error.message));
  showResult(true, employee.actiu ? "Empleat desactivat" : "Empleat activat", employee.nom);
  await loadEmployees();
  applyFilters();
}

async function loadRecords() {
  els.recordsBody.innerHTML = '<tr><td colspan="5" class="empty-row">Carregant...</td></tr>';
  const { data, error } = await db.from("vista_fitxatges").select("id,data_hora,tipus,nom,codi").order("data_hora", { ascending: false }).limit(10000);
  if (error) { els.recordsBody.innerHTML = `<tr><td colspan="5" class="empty-row">${escapeHtml(error.message)}</td></tr>`; return; }
  currentRecords = data || []; applyFilters(); renderEditPunchCalendar();
}
function localParts(iso) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  return Object.fromEntries(parts.map(p => [p.type, p.value]));
}
function applyFilters() {
  const search = els.employeeSearch.value.trim().toLowerCase();
  const employeeId = els.employeeFilter.value;
  const selectedEmployee = employees.find(e => String(e.id) === employeeId);
  const month = els.monthFilter.value, day = els.dayFilter.value, type = els.typeFilter.value;
  filteredRecords = currentRecords.filter(r => {
    const p = localParts(r.data_hora); const recordMonth = `${p.year}-${p.month}`;
    return (!search || r.nom.toLowerCase().includes(search) || String(r.codi).toLowerCase().includes(search)) && (!selectedEmployee || String(r.codi) === String(selectedEmployee.codi)) && (!month || recordMonth === month) && (!day || Number(p.day) === Number(day)) && (!type || r.tipus === type);
  });
  renderRecords();
  renderEmployeeMonthSummary();
}

function getSummaryEmployee() {
  const selectedId = els.employeeFilter.value;
  if (selectedId) return employees.find(e => String(e.id) === String(selectedId)) || null;

  const query = els.employeeSearch.value.trim().toLowerCase();
  if (!query) return null;
  const exact = employees.filter(e => e.nom.toLowerCase() === query || String(e.codi).toLowerCase() === query);
  if (exact.length === 1) return exact[0];
  const matches = employees.filter(e => e.nom.toLowerCase().includes(query) || String(e.codi).toLowerCase().includes(query));
  return matches.length === 1 ? matches[0] : null;
}

function monthInfo() {
  const value = els.monthFilter.value;
  if (value && /^\d{4}-\d{2}$/.test(value)) {
    const [year, month] = value.split("-").map(Number);
    return { year, month };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

function calculateDailyWork(records) {
  const sorted = records.slice().sort((a, b) => new Date(a.data_hora) - new Date(b.data_hora));
  const groups = new Map();
  sorted.forEach(record => {
    const p = localParts(record.data_hora);
    const key = `${p.year}-${p.month}-${p.day}`;
    if (!groups.has(key)) groups.set(key, { key, day: Number(p.day), records: [], totalMs: 0, firstEntry: null, lastExit: null });
    groups.get(key).records.push(record);
  });

  for (const group of groups.values()) {
    let openEntry = null;
    for (const record of group.records) {
      const date = new Date(record.data_hora);
      if (record.tipus === "entrada") {
        if (!group.firstEntry) group.firstEntry = date;
        openEntry = date;
      } else if (record.tipus === "sortida") {
        group.lastExit = date;
        if (openEntry && date >= openEntry) {
          group.totalMs += date - openEntry;
          openEntry = null;
        }
      }
    }
  }
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key));
}

function renderEmployeeMonthSummary() {
  const employee = getSummaryEmployee();
  if (!employee) {
    els.summaryPlaceholder.classList.remove("hidden");
    els.summaryContent.classList.add("hidden");
    return;
  }

  const { year, month } = monthInfo();
  const monthString = `${year}-${String(month).padStart(2, "0")}`;
  const employeeRecords = currentRecords.filter(record => {
    const p = localParts(record.data_hora);
    return String(record.codi) === String(employee.codi) && `${p.year}-${p.month}` === monthString;
  });
  const daily = calculateDailyWork(employeeRecords);
  const totalMs = daily.reduce((sum, day) => sum + day.totalMs, 0);

  els.summaryPlaceholder.classList.add("hidden");
  els.summaryContent.classList.remove("hidden");
  els.summaryEmployeeName.textContent = `${employee.nom} · ${employee.codi}`;
  els.summaryMonthLabel.textContent = new Intl.DateTimeFormat("ca-ES", { month: "long", year: "numeric" }).format(new Date(year, month - 1, 1));
  els.summaryTotalHours.textContent = formatDurationWords(totalMs);
  els.summaryWorkedDays.textContent = `${daily.length} ${daily.length === 1 ? "dia treballat" : "dies treballats"}`;

  renderWorkCalendar(year, month, daily);
  renderDailySummary(daily);
}

function renderWorkCalendar(year, month, daily) {
  const workedByDay = new Map(daily.map(item => [item.day, item]));
  const daysInMonth = new Date(year, month, 0).getDate();
  const mondayIndex = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const cells = [];
  for (let i = 0; i < mondayIndex; i++) cells.push('<span class="calendar-day empty" aria-hidden="true"></span>');
  for (let day = 1; day <= daysInMonth; day++) {
    const work = workedByDay.get(day);
    const classes = work ? "calendar-day worked" : "calendar-day";
    const title = work ? `${formatDurationWords(work.totalMs)} · ${work.records.length} fitxatges` : "Sense fitxatges";
    cells.push(`<span class="${classes}" title="${escapeHtml(title)}"><b>${day}</b>${work ? `<small>${formatDurationCompact(work.totalMs)}</small>` : ""}</span>`);
  }
  els.workCalendar.innerHTML = cells.join("");
}

function renderDailySummary(daily) {
  if (!daily.length) {
    els.dailySummaryBody.innerHTML = '<tr><td colspan="5" class="empty-row">Aquest treballador no té fitxatges durant el mes seleccionat.</td></tr>';
    return;
  }
  els.dailySummaryBody.innerHTML = daily.map(item => `<tr>
    <td>${item.key.split("-").reverse().join("/")}</td>
    <td>${item.firstEntry ? formatTime(item.firstEntry) : "—"}</td>
    <td>${item.lastExit ? formatTime(item.lastExit) : "—"}</td>
    <td><strong>${formatDurationWords(item.totalMs)}</strong></td>
    <td>${item.records.length}</td>
  </tr>`).join("");
}

function formatDurationWords(ms) {
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${String(minutes % 60).padStart(2, "0")} min`;
}

function formatDurationCompact(ms) {
  const minutes = Math.floor(ms / 60000);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

function renderRecords() {
  els.recordCount.textContent = `${filteredRecords.length} ${filteredRecords.length === 1 ? "registre" : "registres"}`;
  if (!filteredRecords.length) { els.recordsBody.innerHTML = '<tr><td colspan="5" class="empty-row">No hi ha fitxatges amb aquests filtres.</td></tr>'; return; }
  els.recordsBody.innerHTML = filteredRecords.map(r => { const p = localParts(r.data_hora); const date = `${p.day}/${p.month}/${p.year}`; const time = `${p.hour}:${p.minute}:${p.second}`; return `<tr><td>${date}</td><td>${time}</td><td>${escapeHtml(r.nom)}</td><td>${escapeHtml(r.codi)}</td><td><span class="badge ${r.tipus === "entrada" ? "entry" : "exit"}">${escapeHtml(r.tipus)}</span></td></tr>`; }).join("");
}

function downloadCsv(rows, filename) {
  const csv = "\uFEFF" + rows.map(row => row.map(csvCell).join(";")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportCsv() {
  if (!filteredRecords.length) return showResult(false, "Sense dades", "No hi ha fitxatges per exportar.");
  const rows = [["Data", "Hora", "Treballador", "Codi", "Tipus"]];
  filteredRecords.slice().reverse().forEach(r => { const p = localParts(r.data_hora); rows.push([`${p.day}/${p.month}/${p.year}`, `${p.hour}:${p.minute}:${p.second}`, r.nom, r.codi, r.tipus]); });
  const employee = els.employeeFilter.options[els.employeeFilter.selectedIndex]?.text || "tots";
  downloadCsv(rows, `fitxatges-${safeFilename(employee)}-${els.monthFilter.value || "totes-dates"}${els.dayFilter.value ? `-dia-${els.dayFilter.value}` : ""}.csv`);
}
function exportDailySummary() {
  const source = filteredRecords.slice().sort((a,b) => new Date(a.data_hora) - new Date(b.data_hora));
  if (!source.length) return showResult(false, "Sense dades", "No hi ha fitxatges per resumir.");
  const groups = new Map();
  source.forEach(r => { const p = localParts(r.data_hora); const date = `${p.year}-${p.month}-${p.day}`; const key = `${r.codi}|${date}`; if (!groups.has(key)) groups.set(key, { nom:r.nom,codi:r.codi,date,records:[] }); groups.get(key).records.push(r); });
  const rows = [["Data", "Treballador", "Codi", "Primera entrada", "Última sortida", "Hores totals", "Núm. fitxatges"]];
  [...groups.values()].sort((a,b) => a.date.localeCompare(b.date) || a.nom.localeCompare(b.nom)).forEach(g => {
    let open = null, totalMs = 0; const entries = [], exits = [];
    g.records.forEach(r => { const d = new Date(r.data_hora); if (r.tipus === "entrada") { entries.push(d); open = d; } else { exits.push(d); if (open) { totalMs += d - open; open = null; } } });
    rows.push([g.date.split("-").reverse().join("/"), g.nom, g.codi, entries.length ? formatTime(entries[0]) : "", exits.length ? formatTime(exits[exits.length-1]) : "", formatDuration(totalMs), g.records.length]);
  });
  downloadCsv(rows, `resum-diari-${els.monthFilter.value || "totes-dates"}.csv`);
}
function formatTime(date) { return date.toLocaleTimeString("ca-ES", { timeZone:"Europe/Madrid", hour:"2-digit", minute:"2-digit", second:"2-digit" }); }
function formatDuration(ms) { const mins = Math.floor(ms / 60000); return `${Math.floor(mins/60)}:${String(mins%60).padStart(2,"0")}`; }
function safeFilename(v) { return String(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-|-$/g, "").toLowerCase(); }
function csvCell(value) { return `"${String(value ?? "").replaceAll('"', '""')}"`; }
function escapeHtml(value) { return String(value ?? "").replaceAll("&", "&").replaceAll("<", "<").replaceAll(">", ">").replaceAll('"', """).replaceAll("'", "'"); }

function clearFilters() { els.employeeSearch.value = ""; els.employeeFilter.value = ""; els.dayFilter.value = ""; els.typeFilter.value = ""; setCurrentMonth(); applyFilters(); }
function setCurrentMonth() { const now = new Date(); els.monthFilter.value = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`; }
async function logout() { await db.auth.signOut(); currentAdminEmail = ""; currentAdminCompanySlug = ""; currentAdminCompanyName = ""; if (els.adminCompanyBadge) els.adminCompanyBadge.textContent = ""; els.adminPanel.classList.add("hidden"); els.adminLogin.classList.remove("hidden"); els.adminPassword.value = ""; els.punchEditorCategory.classList.add("hidden"); }
async function restoreSession() { if (!db) return; const { data } = await db.auth.getSession(); if (data.session?.user) { await openAdmin(data.session.user.email, data.session.user.id); await loadAdminData(); } }

function assertPrimaryAdmin() {
  if (!currentAdminCompanySlug) {
    showResult(false, "Accés restringit", "No s'ha pogut verificar la teva empresa a administradors_empresa.");
    return false;
  }
  return true;
}
function todayLocalIso() {
  const p = localParts(new Date().toISOString());
  return `${p.year}-${p.month}-${p.day}`;
}
function minutesFromTime(value) {
  if (!/^\d{2}:\d{2}$/.test(value || "")) return null;
  const [h,m] = value.split(":").map(Number);
  return h * 60 + m;
}
function timeFromMinutes(total) {
  total = ((Math.round(total) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2,"0")}:${String(total % 60).padStart(2,"0")}`;
}
let editPunchMode = "full";
function setPunchEditorMode(mode) {
  editPunchMode = mode === "half" ? "half" : "full";
  const full = editPunchMode === "full";
  els.editFullDayBtn.classList.toggle("active", full);
  els.editHalfDayBtn.classList.toggle("active", !full);
  els.editPunchEntry2Label.classList.toggle("hidden", !full);
  els.editPunchExit2Label.classList.toggle("hidden", !full);
  els.editPunchExit1.required = true;
  els.editPunchEntry2.required = full;
  els.editPunchExit2.required = full;
  if (!full) {
    els.editPunchEntry2.value = "";
    els.editPunchExit2.value = "";
  }
  calculateSplitHours();
}
function calculateSplitHours() {
  const e1 = minutesFromTime(els.editPunchEntry1.value);
  const s1 = minutesFromTime(els.editPunchExit1.value);
  if (editPunchMode === "half") {
    if (e1 === null || s1 === null) { els.editPunchHours.value = ""; return; }
    if (!(e1 < s1)) { els.editPunchHours.value = "Horari no vàlid"; return; }
    const total = s1 - e1;
    els.editPunchHours.value = `${Math.floor(total/60)} h ${String(total%60).padStart(2,"0")} min`;
    return;
  }
  const e2 = minutesFromTime(els.editPunchEntry2.value);
  const s2 = minutesFromTime(els.editPunchExit2.value);
  if ([e1,s1,e2,s2].some(v => v === null)) { els.editPunchHours.value = ""; return; }
  if (!(e1 < s1 && s1 <= e2 && e2 < s2)) { els.editPunchHours.value = "Horari no vàlid"; return; }
  const total = (s1 - e1) + (s2 - e2);
  els.editPunchHours.value = `${Math.floor(total/60)} h ${String(total%60).padStart(2,"0")} min`;
}
async function loadPunchDay() {
  if (!assertPrimaryAdmin()) return;
  const employeeId = els.editPunchEmployee.value, date = els.editPunchDate.value;
  if (!employeeId || !date) return showResult(false, "Dades incompletes", "Selecciona treballador i data.");
  const { data, error } = await db.rpc("admin_obtenir_jornada_doble", { p_empleat_id: Number(employeeId), p_data: date });
  if (error) return showResult(false, "No s'ha pogut carregar", humanizeError(error.message));
  const row = Array.isArray(data) ? data[0] : data;
  const hasFirstShift = Boolean(row?.entrada_1 && row?.sortida_1);
  const hasSecondShift = Boolean(row?.entrada_2 && row?.sortida_2);
  setPunchEditorMode(hasSecondShift ? "full" : hasFirstShift ? "half" : editPunchMode);
  els.editPunchEntry1.value = row?.entrada_1 ? String(row.entrada_1).slice(0,5) : "";
  els.editPunchExit1.value = row?.sortida_1 ? String(row.sortida_1).slice(0,5) : "";
  els.editPunchEntry2.value = row?.entrada_2 ? String(row.entrada_2).slice(0,5) : "";
  els.editPunchExit2.value = row?.sortida_2 ? String(row.sortida_2).slice(0,5) : "";
  calculateSplitHours();
  showResult(true, "Jornada carregada", hasSecondShift ? "S'ha detectat una jornada completa amb pausa intermèdia." : row?.entrada_1 ? "S'ha detectat una mitja jornada (1 entrada i 1 sortida)." : "Aquest dia encara no té fitxatges.");
}
