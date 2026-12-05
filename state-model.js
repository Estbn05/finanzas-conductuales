import { FREE_CATEGORY_ID, JOB_CADENCES } from "./finance-core.js?v=1.1.141";

// Huella de la plantilla "estudiante" que versiones viejas metian en el plan de todo
// usuario nuevo. Ya no se crea nunca: esto sobrevive SOLO como patron de deteccion
// para limpiarla de instalaciones antiguas que todavia la arrastren (ver migrateState
// y clearTemplateBudget). No usar ninguno de estos valores como default de nada.
export const LEGACY_TEMPLATE_BUDGET_JOBS = [
  { id: "gas", name: "Gasolina moto", amount: 30_000, cadence: "weekly" },
  { id: "dates", name: "Salidas con novia", amount: 45_000, cadence: "monthly" },
  { id: "gifts", name: "Regalos para novia", amount: 20_000, cadence: "monthly" },
  { id: "university", name: "Universidad y comida", amount: 25_000, cadence: "monthly" },
  { id: "flex", name: "Imprevistos", amount: 9_000, cadence: "monthly" }
];

export const JOB_CADENCE_VALUES = Object.keys(JOB_CADENCES);

// Name stored when an expense is registered without a merchant (the field is optional so
// a coffee takes one field, not two). "Compra" was the default in older versions.
export const DEFAULT_MERCHANT = "Gasto";
const PLACEHOLDER_MERCHANT_KEYS = new Set(["gasto", "compra"]);

// A placeholder name says nothing about where the money went, so it must never teach a
// merchant rule: otherwise classifying one unnamed expense would make the app suggest
// that category for every future unnamed expense.
export function isPlaceholderMerchant(name) {
  return PLACEHOLDER_MERCHANT_KEYS.has(merchantKey(name));
}

export const DEFAULT_REMINDER_TIME = "20:00";

export const DIAGNOSIS_SECTIONS = {
  plan: {
    icon: "plan",
    title: "Plan básico",
    subtitle: "Ingreso y frecuencia del periodo",
    fields: ["name", "incomeCadence", "incomeType", "incomeAmount", "periodStart", "volatility", "committedExpenses", "payday"]
  },
  balances: {
    icon: "wallet",
    title: "Saldos",
    subtitle: "Dinero disponible hoy",
    fields: ["account", "cash", "credit", "emergencySavings"]
  }
};

export function cleanText(value, fallback) {
  const text = String(value || "").trim().replace(/\s+/g, " ");
  return text || fallback;
}

export function cleanDate(value, fallback) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : fallback;
}

function parseNumberText(value) {
  const text = String(value ?? "").trim();
  if (!text) {
    return Number.NaN;
  }
  const clean = text.replace(/\s/g, "").replace(/[^\d,.-]/g, "");
  if (!clean || clean === "-" || clean === "." || clean === ",") {
    return Number.NaN;
  }
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(clean)) {
    return Number(clean.replace(/\./g, "").replace(",", "."));
  }
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(clean)) {
    return Number(clean.replace(/,/g, ""));
  }
  return Number(clean.replace(",", "."));
}

export function numberFrom(value) {
  const number = parseNumberText(value);
  return Math.max(0, Number.isFinite(number) ? number : 0);
}

export function numberValue(value) {
  const text = String(value ?? "").trim();
  if (!text) {
    return null;
  }
  const number = parseNumberText(text);
  return Number.isFinite(number) ? number : null;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}

// IDs pick the transaction/extra an edit or delete acts on, so a collision would edit
// or delete the wrong one. 7 base-36 chars of Math.random made that rare but possible
// on long histories; a UUID makes it a non-issue. Fallback only for old WebViews.
export function uid(prefix) {
  const random = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`;
  return `${prefix}-${random}`;
}

export function merchantKey(value) {
  return cleanText(value, "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

// Whether a typed merchant (already normalized with merchantKey) should reuse a saved
// rule. Beyond an exact match, one side must appear in the other as WHOLE words: the
// old check compared raw substrings both ways, so a rule for "pan" (panaderia)
// suggested its category for "pantalones", "compania" and "japan sushi", and that
// wrong category then silently skewed spend-by-category and every number built on it.
export function merchantRuleMatches(key, ruleKey) {
  if (!key || !ruleKey) {
    return false;
  }
  if (key === ruleKey) {
    return true;
  }
  if (key.length < 3 || ruleKey.length < 3) {
    return false;
  }
  const typed = ` ${key} `;
  const rule = ` ${ruleKey} `;
  return typed.includes(rule) || rule.includes(typed);
}

// Expenses the user keeps repeating — same place, same category, same way of paying —
// offered as one-tap chips on "Registrar gasto". Typing the same Terpel tanqueo from
// scratch every time was the main friction of recording by hand, and the reason people
// stop recording at all. Only named merchants seen at least twice in the lookback count
// (one-off purchases would just add noise); one chip per merchant, the habit it shows
// most often, prefilled with the latest amount since prices drift.
export function frequentExpenses(transactions, { today, validCategoryIds, limit = 4, lookbackDays = 90 } = {}) {
  const todayKey = String(today || "").slice(0, 10);
  const cutoff = todayKey ? shiftDateKey(todayKey, -lookbackDays) : "";
  const validIds = validCategoryIds instanceof Set ? validCategoryIds : new Set(validCategoryIds || []);
  const groups = new Map();

  for (const transaction of transactions || []) {
    const key = merchantKey(transaction?.merchant);
    const date = String(transaction?.date || "").slice(0, 10);
    const amount = Number(transaction?.amount || 0);
    if (key.length < 3 || isPlaceholderMerchant(key) || !(amount > 0) || (cutoff && date < cutoff)) {
      continue;
    }
    const category = validIds.has(transaction.category) ? transaction.category : FREE_CATEGORY_ID;
    const source = normalizeLocation(transaction.source);
    const groupKey = `${key}|${category}|${source}`;
    const group = groups.get(groupKey) || { key, category, source, count: 0, lastDate: "", lastStamp: "", merchant: "", amount: 0 };
    group.count += 1;
    const stamp = `${date}|${transaction.updated_at || ""}`;
    if (stamp >= group.lastStamp) {
      group.lastStamp = stamp;
      group.lastDate = date;
      group.merchant = cleanText(transaction.merchant, "");
      group.amount = Math.round(amount);
    }
    groups.set(groupKey, group);
  }

  const byMostUsed = (a, b) => b.count - a.count || b.lastStamp.localeCompare(a.lastStamp);
  const perMerchant = new Map();
  for (const group of [...groups.values()].sort(byMostUsed)) {
    if (group.count >= 2 && !perMerchant.has(group.key)) {
      perMerchant.set(group.key, group);
    }
  }
  return [...perMerchant.values()]
    .slice(0, limit)
    .map(({ merchant, category, source, amount, count, lastDate }) => ({ merchant, category, source, amount, count, lastDate }));
}

// How the last expense was paid, so "Pagado con" starts there instead of always on
// Cuenta: someone who pays almost everything in cash had to switch it on every single
// expense.
export function lastExpenseSource(transactions) {
  let latest = null;
  let latestStamp = "";
  for (const transaction of transactions || []) {
    const stamp = `${String(transaction?.date || "").slice(0, 10)}|${transaction?.updated_at || ""}`;
    if (!latest || stamp >= latestStamp) {
      latest = transaction;
      latestStamp = stamp;
    }
  }
  return latest ? normalizeLocation(latest.source) : "account";
}

function shiftDateKey(dateKey, days) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

// One CSV cell. Text the user typed (merchant, note, category) that starts with
// = + - @ or a tab/CR is treated as a formula by Excel/Sheets when the export is opened
// (CSV injection: "=HYPERLINK(...)" as a merchant name runs on the reader's machine),
// so it gets a leading apostrophe. Numbers pass through untouched: expense amounts are
// exported as negative numbers and must stay numeric for the spreadsheet to add them.
export function csvField(value) {
  let text = String(value ?? "");
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// Where an expense can come from. "credit" is not money you have but money you now owe:
// paying by card raises what you owe instead of lowering the account.
export function normalizeLocation(value) {
  if (value === "cash") {
    return "cash";
  }
  return value === "credit" ? "credit" : "account";
}

// Money coming IN (pay, extra income) can only land in the account or in cash: nobody
// deposits income onto a credit card. Keeps a stray "credit" from turning income into
// something owed.
export function normalizeIncomeLocation(value) {
  return value === "cash" ? "cash" : "account";
}

export function normalizeEventCategory(value) {
  const category = String(value || "");
  return category || FREE_CATEGORY_ID;
}

export function normalizeReminderTime(value) {
  const text = String(value || "").trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : DEFAULT_REMINDER_TIME;
}

// The daily reminder is scheduled as one notification per day for the coming days rather
// than one that repeats forever: a day the user already recorded an expense is skipped
// (being asked "¿registrar tus gastos de hoy?" after doing it teaches people to turn the
// reminder off), and someone who stops opening the app stops being nagged after two
// weeks. Each app launch or save schedules the next window again.
export const REMINDER_DAYS_AHEAD = 14;

export function upcomingReminderDates(timeValue, { now = new Date(), skipToday = false, days = REMINDER_DAYS_AHEAD } = {}) {
  const [hours, minutes] = normalizeReminderTime(timeValue).split(":").map(Number);
  const first = new Date(now);
  first.setHours(hours, minutes, 0, 0);
  if (skipToday || first.getTime() <= now.getTime()) {
    first.setDate(first.getDate() + 1);
  }
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(first);
    date.setDate(first.getDate() + index);
    return date;
  });
}

export function normalizePayday(value) {
  const day = Number(value);
  if (!Number.isFinite(day) || day <= 0) {
    return 0;
  }
  return clamp(day, 1, 28);
}

export function normalizePredictionStatus(status) {
  return ["empty", "learning", "healthy", "tight", "risk", "over_reserved"].includes(status) ? status : "healthy";
}

// Antes esta funcion tenia un mapa de montos por defecto indexado por los ids de la
// plantilla "estudiante" (gas, dates, gifts, university, flex). Corria sobre TODAS las
// categorias en cada migracion, y como uniqueCategoryId() convierte el nombre en slug,
// una categoria que el usuario llamara "Gas" recibia el id `gas` y podia heredar
// $30.000 semanales que nunca escribio.
export function normalizeBudgetJobs(jobs) {
  return jobs.map((job) => ({
    ...job,
    amount: Number(job.amount ?? job.budget ?? 0),
    cadence: JOB_CADENCE_VALUES.includes(job.cadence) ? job.cadence : "monthly",
    topUps: Array.isArray(job.topUps)
      ? job.topUps.filter((topUp) => topUp && typeof topUp.windowStart === "string" && Number(topUp.amount) > 0)
      : [],
    // Money taken back out of the category's fund with "Liberar" (see jobFund).
    released: Array.isArray(job.released)
      ? job.released.filter((release) => release && typeof release.windowStart === "string" && Number(release.amount) > 0)
      : [],
    updated_at: job.updated_at || ""
  }));
}

export function normalizeTransactions(transactions, today) {
  return transactions.map((transaction) => ({
    ...transaction,
    id: transaction.id || uid("tx"),
    date: cleanDate(transaction.date, today),
    merchant: cleanText(transaction.merchant, DEFAULT_MERCHANT),
    description: cleanText(transaction.description, ""),
    amount: Number(transaction.amount || 0),
    category: transaction.category || "",
    // Loading used to re-mark every "Libre" movement as classified, undoing addTransaction.
    labeled: Boolean(transaction.category) && transaction.category !== FREE_CATEGORY_ID,
    budgeted: Boolean(transaction.budgeted),
    oneOff: Boolean(transaction.oneOff || transaction.excludeFromPrediction),
    source: normalizeLocation(transaction.source),
    calendarEventId: transaction.calendarEventId || "",
    updated_at: transaction.updated_at || transaction.createdAt || transaction.date || ""
  }));
}

// The main save on the phone drops, from each expense, the fields that hold their default
// value; normalizeTransactions puts them back on load. ~44% smaller, which matters because
// localStorage holds ~5 MB for everything and years of expenses add up. Only for the local
// save: the cloud document and the merge base keep full records.
export function compactForStorage(state) {
  if (!Array.isArray(state?.transactions)) return state;
  return {
    ...state,
    transactions: state.transactions.map(stripDefaults)
  };
}

function stripDefaults(transaction) {
  const compact = { ...transaction };
  delete compact.labeled;
  if (compact.description === "") delete compact.description;
  if (!compact.oneOff) delete compact.oneOff;
  if (!compact.budgeted) delete compact.budgeted;
  if (compact.source === "account") delete compact.source;
  if (!compact.calendarEventId) delete compact.calendarEventId;
  if (compact.createdAt && compact.createdAt === compact.updated_at) delete compact.createdAt;
  return compact;
}

export function normalizePeriodClosures(closures) {
  return closures
    .map((closure) => ({
      id: closure.id || `${closure.windowStart || closure.start}:${closure.windowEnd || closure.end}`,
      windowStart: cleanDate(closure.windowStart || closure.start, ""),
      windowEnd: cleanDate(closure.windowEnd || closure.end, ""),
      closedAt: closure.closedAt || closure.updated_at || "",
      income: Number(closure.income || 0),
      reserved: Number(closure.reserved || 0),
      spent: Number(closure.spent || 0),
      freeRemaining: Number(closure.freeFinal ?? closure.freeRemaining ?? 0),
      freeFinal: Number(closure.freeFinal ?? closure.freeRemaining ?? 0),
      projectedEndFree: Number(closure.projectedEndFree || 0),
      dailyRate: Number(closure.dailyRate || 0),
      confidence: ["empty", "learning", "normal"].includes(closure.confidence) ? closure.confidence : "normal",
      categoryOverspent: Number(closure.categoryOverspent || 0),
      exceededCategories: Array.isArray(closure.exceededCategories)
        ? closure.exceededCategories
            .map((category) => ({
              id: category.id || "",
              name: cleanText(category.name, "Categoría"),
              budget: Number(category.budget || 0),
              spent: Number(category.spent || 0),
              over: Number(category.over || 0)
            }))
            .filter((category) => category.name && category.over > 0)
        : [],
      idealPeriodSavings: Number(closure.idealPeriodSavings || 0),
      possiblePeriodSavings: Number(closure.possiblePeriodSavings || 0),
      suggestedPeriodSavings: Number(closure.suggestedPeriodSavings || 0),
      savingsCapacityGap: Number(closure.savingsCapacityGap || 0),
      adjustments: Array.isArray(closure.adjustments)
        ? closure.adjustments.map((item) => cleanText(item, "")).filter(Boolean).slice(0, 5)
        : [],
      transactionCount: Number(closure.transactionCount || 0),
      incomeCount: Number(closure.incomeCount || 0),
      status: normalizePredictionStatus(closure.status)
    }))
    .filter((closure) => closure.windowStart && closure.windowEnd)
    .slice(0, 12);
}

export function buildMerchantRulesFromTransactions(transactions = []) {
  const rules = new Map();
  transactions.forEach((transaction) => {
    const key = merchantKey(transaction.merchant);
    const category = transaction.category || "";
    if (key.length < 3 || !category || category === FREE_CATEGORY_ID) {
      return;
    }
    const existing = rules.get(key);
    const updatedAt = transaction.updated_at || transaction.createdAt || transaction.date || "";
    if (!existing) {
      rules.set(key, {
        id: uid("rule"),
        merchant: cleanText(transaction.merchant, "Comercio"),
        key,
        category,
        source: normalizeLocation(transaction.source),
        count: 1,
        lastUsedAt: updatedAt,
        updated_at: updatedAt
      });
      return;
    }
    existing.count += 1;
    if (String(updatedAt).localeCompare(String(existing.lastUsedAt || "")) >= 0) {
      existing.category = category;
      existing.source = normalizeLocation(transaction.source);
      existing.lastUsedAt = updatedAt;
      existing.updated_at = updatedAt;
    }
  });
  return [...rules.values()];
}

export function normalizeMerchantRules(rules, transactions = []) {
  const normalized = rules
    .map((rule) => {
      const merchant = cleanText(rule.merchant || rule.name, "");
      const key = merchantKey(rule.key || merchant);
      return {
        id: rule.id || uid("rule"),
        merchant,
        key,
        category: rule.category || "",
        source: normalizeLocation(rule.source),
        count: Number(rule.count || 1),
        lastUsedAt: rule.lastUsedAt || rule.updated_at || "",
        updated_at: rule.updated_at || rule.lastUsedAt || ""
      };
    })
    .filter((rule) => rule.key.length >= 3 && rule.category);

  const byKey = new Map(normalized.map((rule) => [rule.key, rule]));
  buildMerchantRulesFromTransactions(transactions).forEach((rule) => {
    if (!byKey.has(rule.key)) {
      byKey.set(rule.key, rule);
    }
  });

  return [...byKey.values()]
    .sort((a, b) => String(b.lastUsedAt || b.updated_at || "").localeCompare(String(a.lastUsedAt || a.updated_at || "")) || Number(b.count || 0) - Number(a.count || 0))
    .slice(0, 30);
}

export function filterMerchantRulesForJobs(rules, jobs) {
  const validCategories = new Set((jobs || []).map((job) => job.id));
  return (rules || []).filter((rule) => validCategories.has(rule.category));
}

export function normalizeBankChecks(checks) {
  const result = {};
  if (!checks || typeof checks !== "object") {
    return result;
  }
  Object.entries(checks).forEach(([key, check]) => {
    const amount = Number(check?.amount);
    if (key && Number.isFinite(amount) && amount >= 0) {
      result[key] = { amount: Math.round(amount), at: cleanText(check.at, "") };
    }
  });
  return result;
}

// Lists of date keys (or "date:days" keys), unique, newest kept, so they never grow
// without limit.
export function normalizeHabits(habits) {
  const list = (value, pattern, limit) =>
    [...new Set((Array.isArray(value) ? value : []).map((item) => String(item)).filter((item) => pattern.test(item)))].sort().slice(-limit);
  return {
    quietDays: list(habits?.quietDays, /^\d{4}-\d{2}-\d{2}$/, 120),
    celebrated: list(habits?.celebrated, /^\d{4}-\d{2}-\d{2}:\d+$/, 60),
    reconciledWeeks: list(habits?.reconciledWeeks, /^\d{4}-\d{2}-\d{2}$/, 60)
  };
}

export const CREDIT_PAYMENTS_LIMIT = 60;

export function normalizeCreditPayments(payments, today) {
  return (Array.isArray(payments) ? payments : [])
    .filter((payment) => Number(payment?.amount) > 0)
    .map((payment) => ({
      id: payment.id || uid("credit-payment"),
      date: cleanDate(payment.date, today),
      amount: Math.round(Number(payment.amount)),
      source: payment.source === "cash" ? "cash" : "account",
      updated_at: payment.updated_at || ""
    }))
    .slice(-CREDIT_PAYMENTS_LIMIT);
}

export function normalizeCalendarEvents(events, today) {
  return events.map((event) => ({
    id: event.id || uid("event"),
    title: cleanText(event.title || event.name, "Plan especial"),
    date: cleanDate(event.date, today),
    amount: Number(event.amount || event.estimatedAmount || 0),
    category: normalizeEventCategory(event.category),
    notes: cleanText(event.notes || event.description, ""),
    spent: Boolean(event.spent),
    skipped: Boolean(event.skipped),
    transactionId: event.transactionId || "",
    // Repeating plans (planned.js): "weekly" | "monthly" | "" (once), the day of the month
    // a monthly one keeps, and the recent register/skip steps that can be undone.
    repeat: ["weekly", "monthly"].includes(event.repeat) ? event.repeat : "",
    anchorDay: Number(event.anchorDay) || Number(String(cleanDate(event.date, today)).slice(8, 10)),
    history: (Array.isArray(event.history) ? event.history : [])
      .filter((entry) => entry && /^\d{4}-\d{2}-\d{2}$/.test(String(entry.date || "")))
      .map((entry) => ({ date: entry.date, transactionId: entry.transactionId || "", skipped: Boolean(entry.skipped) }))
      .slice(-12),
    updated_at: event.updated_at || event.date || ""
  }));
}

export function normalizeDailyReminder(reminder = {}) {
  return {
    enabled: Boolean(reminder.enabled),
    time: normalizeReminderTime(reminder.time),
    lastShownDate: cleanDate(reminder.lastShownDate, ""),
    updated_at: reminder.updated_at || ""
  };
}

export function isTemplateBudgetJobs(jobs) {
  return Boolean(jobs?.length) && jobs.every((job) => {
    const template = LEGACY_TEMPLATE_BUDGET_JOBS.find((item) => item.id === job.id);
    if (!template) {
      return false;
    }
    const amount = Number(job.amount ?? job.budget ?? 0);
    const cadence = job.cadence || template.cadence;
    return cleanText(job.name, "") === template.name && amount === template.amount && cadence === template.cadence;
  });
}

// `target` is required (not defaulted to a module-level state) so this stays a pure
// mutator: callers decide what it mutates, whether that's a state object mid-migration
// or the live app state.
export function clearTemplateBudget(target) {
  const templateIds = new Set(LEGACY_TEMPLATE_BUDGET_JOBS.map((job) => job.id));
  target.budgetJobs = [];
  target.cooldowns = (target.cooldowns || []).filter((cooldown) => !templateIds.has(cooldown.category));
  target.merchantRules = (target.merchantRules || []).filter((rule) => !templateIds.has(rule.category));
  (target.transactions || []).forEach((transaction) => {
    if (templateIds.has(transaction.category)) {
      transaction.category = "";
      transaction.labeled = false;
    }
  });
  target.meta = { ...(target.meta || {}), budgetPreset: "" };
}

export function normalizeBudgetExtras(extras, today) {
  return extras.map((extra) => ({
    id: extra.id || uid("extra"),
    source: cleanText(extra.source || extra.name, "Dinero extra"),
    amount: Number(extra.amount || 0),
    date: cleanDate(extra.date, today),
    location: normalizeIncomeLocation(extra.location),
    allocation: extra.allocation || null,
    updated_at: extra.updated_at || extra.date || ""
  }));
}

// Fields this version doesn't know are kept, not dropped: they may come from a newer
// version of the app on another device (synced through the cloud), and dropping them here
// would delete them for everyone on the next upload. Older versions dropped `credit` this
// way before the card existed. Only keys deliberately retired from older versions are
// left behind.
const RETIRED_STATE_KEYS = new Set(["debts", "liquidityPeriodAnchor"]);

function unknownFields(saved, known, retired = new Set()) {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) {
    return {};
  }
  return Object.fromEntries(Object.entries(saved).filter(([key]) => !(key in known) && !retired.has(key)));
}

export function normalizeLiquidity(liquidity) {
  const known = { account: 0, cash: 0, credit: 0, initialized: 0, updated_at: 0 };
  return {
    ...unknownFields(liquidity, known),
    // numberValue, not numberFrom: an overdraft is a real balance the app must keep, not
    // something to round up to zero on the next load.
    account: numberValue(liquidity?.account) ?? 0,
    cash: numberValue(liquidity?.cash) ?? 0,
    // What is owed on the card: never below zero, paying more than owed leaves it at 0.
    credit: Math.max(0, numberValue(liquidity?.credit) ?? 0),
    initialized: Boolean(liquidity?.initialized),
    updated_at: liquidity?.updated_at || ""
  };
}

export function createDefaultState(today, defaultView) {
  const now = new Date().toISOString();
  const monthStart = `${String(today).slice(0, 7)}-01`;

  return {
    activeView: defaultView,
    showDiagnosis: false,
    diagnosisSection: "plan",
    lastAlert: "Registra cada gasto en menos de un minuto. Usa Editar mi plan para ajustar tus números reales.",
    updated_at: now,
    meta: {
      updatedAt: now,
      updated_at: now,
      cloudUpdatedAt: "",
      cloudUserEmail: "",
      budgetPreset: ""
    },
    profile: {
      completed: false,
      name: "Tu plan",
      currency: "COP",
      // Un perfil nuevo no sabe nada del usuario todavia. Cadencia y tipo de ingreso
      // van vacios a proposito: el onboarding no debe preseleccionar una respuesta por
      // el, y su validacion exige elegir. Antes este bloque describia a una persona
      // concreta (un estudiante con ingreso semestral de $1.750.000) y esos numeros
      // aparecian ya escritos en el formulario del primer usuario que abriera la app.
      incomeAmount: 0,
      monthlyIncome: 0,
      semesterIncome: 0,
      periodStart: monthStart,
      semesterStart: monthStart,
      incomeCadence: "",
      incomeType: "",
      volatility: "medium",
      committedExpenses: 0,
      emergencySavings: 0,
      payday: 0,
      updated_at: now
    },
    settings: {
      monthlyRaisePct: 8,
      escalationPct: 50,
      // Empty means "follow the system". Forcing "light" here made the app fight the
      // prefers-color-scheme rules on a phone set to dark mode.
      theme: "",
      // The guided tour of Inicio was seen (finished or skipped): do not show it again.
      tourDone: false,
      // A short vibration when an expense is recorded or undone (Datos > Ajustes).
      haptics: true,
      updated_at: now
    },
    budgetExtras: [],
    calendarEvents: [],
    dailyReminder: {
      enabled: false,
      time: DEFAULT_REMINDER_TIME,
      lastShownDate: "",
      updated_at: now
    },
    liquidity: {
      account: 0,
      cash: 0,
      initialized: false,
      updated_at: now
    },
    periodIncomeStatus: null,
    periodIncomeApplied: [],
    budgetJobs: [],
    transactions: [],
    // Payments of the credit card statement: they move money, they are not expenses (see
    // handleCreditPaymentSubmit), so they are kept apart for the period's card summary.
    creditPayments: [],
    // "Cuadrar con tu banco": the last balance typed for each pocket, by row key
    // (reconcile.js), with the day it was checked.
    bankChecks: {},
    // Rewards for the habit (app.js renderHabitCard): days marked "hoy no gasté nada",
    // streak milestones already celebrated ("start:days"), and weeks whose pockets all
    // added up in Cuadrar con tu banco (each week's Monday).
    habits: { quietDays: [], celebrated: [], reconciledWeeks: [] },
    cooldowns: [],
    periodClosures: [],
    merchantRules: [],
    // Names of one-off categories that expired, by id, so old movements keep their label.
    retiredCategoryNames: {},
    checkins: [],
    wins: []
  };
}

export function migrateState(savedState, today, defaultView) {
  const defaults = createDefaultState(today, defaultView);
  const migrated = {
    ...unknownFields(savedState, { ...defaults, updated_at: 0 }, RETIRED_STATE_KEYS),
    ...defaults,
    activeView: savedState.activeView || defaults.activeView,
    showDiagnosis: Boolean(savedState.showDiagnosis),
    diagnosisSection: DIAGNOSIS_SECTIONS[savedState.diagnosisSection] ? savedState.diagnosisSection : defaults.diagnosisSection,
    lastAlert: savedState.lastAlert || defaults.lastAlert,
    updated_at: savedState.updated_at || defaults.updated_at,
    meta: { ...defaults.meta, ...(savedState.meta || {}) },
    profile: { ...defaults.profile, ...(savedState.profile || {}) },
    settings: {
      monthlyRaisePct: Number(savedState.settings?.monthlyRaisePct ?? defaults.settings.monthlyRaisePct),
      escalationPct: Number(savedState.settings?.escalationPct ?? defaults.settings.escalationPct),
      theme:
        savedState.settings?.theme === "dark" || savedState.settings?.theme === "light"
          ? savedState.settings.theme
          : defaults.settings.theme,
      tourDone: Boolean(savedState.settings?.tourDone),
      haptics: savedState.settings?.haptics !== false,
      mascot: savedState.settings?.mascot !== false,
      weeklySummary: savedState.settings?.weeklySummary !== false,
      updated_at: savedState.settings?.updated_at || defaults.settings.updated_at
    },
    transactions: normalizeTransactions(savedState.transactions || defaults.transactions, today),
    budgetExtras: normalizeBudgetExtras(savedState.budgetExtras || defaults.budgetExtras, today),
    creditPayments: normalizeCreditPayments(savedState.creditPayments, today),
    bankChecks: normalizeBankChecks(savedState.bankChecks),
    habits: normalizeHabits(savedState.habits),
    calendarEvents: normalizeCalendarEvents(savedState.calendarEvents || defaults.calendarEvents, today),
    dailyReminder: normalizeDailyReminder(savedState.dailyReminder || defaults.dailyReminder),
    liquidity: normalizeLiquidity(savedState.liquidity || defaults.liquidity),
    periodIncomeStatus: savedState.periodIncomeStatus || null,
    periodIncomeApplied: Array.isArray(savedState.periodIncomeApplied) ? savedState.periodIncomeApplied : [],
    cooldowns: savedState.cooldowns || defaults.cooldowns,
    periodClosures: normalizePeriodClosures(savedState.periodClosures || defaults.periodClosures),
    merchantRules: normalizeMerchantRules(savedState.merchantRules || defaults.merchantRules, savedState.transactions || defaults.transactions),
    retiredCategoryNames:
      savedState.retiredCategoryNames && typeof savedState.retiredCategoryNames === "object"
        ? { ...savedState.retiredCategoryNames }
        : {},
    checkins: savedState.checkins || defaults.checkins,
    wins: savedState.wins || defaults.wins
  };
  migrated.profile.incomeAmount = migrated.profile.incomeAmount ?? migrated.profile.semesterIncome ?? migrated.profile.monthlyIncome ?? defaults.profile.incomeAmount;
  migrated.profile.periodStart = migrated.profile.periodStart || migrated.profile.semesterStart || defaults.profile.periodStart;
  migrated.profile.semesterStart = migrated.profile.semesterStart || migrated.profile.periodStart;
  migrated.profile.payday = normalizePayday(migrated.profile.payday ?? defaults.profile.payday);
  migrated.budgetJobs = normalizeBudgetJobs(savedState.budgetJobs || defaults.budgetJobs);
  migrated.merchantRules = filterMerchantRulesForJobs(migrated.merchantRules, migrated.budgetJobs);
  if (migrated.profile.completed && migrated.meta.budgetPreset !== "student" && isTemplateBudgetJobs(migrated.budgetJobs)) {
    clearTemplateBudget(migrated);
    migrated.lastAlert = "Quité las categorías de ejemplo que traía una versión vieja. Crea solo las que de verdad usas.";
  }
  return migrated;
}

// ------------------------------------------------------------------ cloud merge
// The whole state is stored in the cloud as one document. When another device saved
// since this one last synced, the two versions are combined instead of one replacing
// the other: a three-way merge against `base`, the version both devices last agreed on
// (the last one this device synced). Without a base (first sync after installing, or
// signing in with data already on the phone) it degrades to a two-way union.

// Lists of records merged by id: a record added on either side survives, one deleted
// on one side (and untouched on the other) is deleted, and when both sides changed the
// same record the more recently saved state wins.
const MERGE_COLLECTIONS = {
  transactions: "id",
  budgetJobs: "id",
  budgetExtras: "id",
  creditPayments: "id",
  calendarEvents: "id",
  cooldowns: "id",
  merchantRules: "id",
  periodClosures: "id",
  wins: "id",
  checkins: "id",
  periodIncomeApplied: "windowStart"
};
// Merged field by field.
const MERGE_FIELDS = ["profile", "settings", "dailyReminder", "retiredCategoryNames", "bankChecks", "habits"];
// Balances: each side's change since the base is added, so two expenses on two phones
// both come out of the account.
const MERGE_BALANCES = ["account", "cash", "credit"];
// This device's own screen state; the other device's has no business here.
const DEVICE_ONLY = new Set(["activeView", "showDiagnosis", "diagnosisSection", "lastAlert", "meta"]);

// Compares by content: key order and default-valued fields (dropped by the compact local
// save, restored in another order on load) are not changes.
function canonicalJson(value) {
  const sortKeys = (v) => {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
    }
    return v;
  };
  return JSON.stringify(sortKeys(value));
}

function comparableRecord(record) {
  return record && typeof record === "object" && !Array.isArray(record) ? canonicalJson(stripDefaults(record)) : canonicalJson(record);
}

const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const sameRecord = (a, b) => comparableRecord(a) === comparableRecord(b);

// FNV-1a over the record's JSON: enough to tell "unchanged since the base" apart from
// "changed", which is all the merge needs from the base for record lists.
function recordHash(record) {
  const text = comparableRecord(record);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${text.length.toString(36)}.${hash.toString(36)}`;
}

// The merge base as stored on the device: record lists become { id: hash } maps instead
// of full copies (~20 bytes per expense instead of ~250), the rest stays as is. Keeping a
// second full copy of every expense would eat the phone's ~5 MB of local storage.
export function compactMergeBase(state) {
  const compact = { ...state };
  for (const [key, idKey] of Object.entries(MERGE_COLLECTIONS)) {
    if (!Array.isArray(state?.[key])) continue;
    compact[key] = {
      hashes: Object.fromEntries(state[key].filter((item) => item && item[idKey] != null).map((item) => [item[idKey], recordHash(item)]))
    };
  }
  return compact;
}

function pickChanged(baseValue, localValue, remoteValue, localWins) {
  if (same(localValue, remoteValue)) return localValue;
  if (same(localValue, baseValue)) return remoteValue;
  if (same(remoteValue, baseValue)) return localValue;
  return localWins ? localValue : remoteValue;
}

function mergeCollection(baseList, localList, remoteList, key, localWins) {
  const index = (list) => new Map((Array.isArray(list) ? list : []).filter((item) => item && item[key] != null).map((item) => [item[key], item]));
  // The base is either a full list or a compact { hashes } map (compactMergeBase).
  const baseHashes = baseList && !Array.isArray(baseList) && baseList.hashes ? new Map(Object.entries(baseList.hashes)) : null;
  const fullBase = baseHashes ? new Map() : index(baseList);
  const base = {
    has: (id) => (baseHashes ? baseHashes.has(String(id)) : fullBase.has(id)),
    get: (id) => (baseHashes ? { __hash: baseHashes.get(String(id)) } : fullBase.get(id))
  };
  const same = (record, baseRecord) =>
    baseRecord && baseRecord.__hash !== undefined ? recordHash(record) === baseRecord.__hash : sameRecord(record, baseRecord);
  const pick = (baseRecord, l, r) => {
    if (sameRecord(l, r)) return l;
    if (same(l, baseRecord)) return r;
    if (same(r, baseRecord)) return l;
    return localWins ? l : r;
  };
  const local = index(localList);
  const remote = index(remoteList);
  const ids = [...local.keys(), ...[...remote.keys()].filter((id) => !local.has(id))];
  const merged = [];
  for (const id of ids) {
    const inBase = base.has(id);
    const l = local.get(id);
    const r = remote.get(id);
    if (l && r) {
      merged.push(pick(inBase ? base.get(id) : undefined, l, r));
    } else if (l) {
      // Missing remotely: deleted there, unless it is new here or changed here since.
      if (!inBase || !same(l, base.get(id))) merged.push(l);
    } else if (r) {
      if (!inBase || !same(r, base.get(id))) merged.push(r);
    }
  }
  return merged;
}

function mergeFields(baseObject, localObject, remoteObject, localWins) {
  const b = baseObject && typeof baseObject === "object" ? baseObject : {};
  const l = localObject && typeof localObject === "object" ? localObject : {};
  const r = remoteObject && typeof remoteObject === "object" ? remoteObject : {};
  const merged = {};
  for (const field of new Set([...Object.keys(l), ...Object.keys(r)])) {
    const value = pickChanged(b[field], l[field], r[field], localWins);
    if (value !== undefined) merged[field] = value;
  }
  return merged;
}

export function mergeStates(base, local, remote) {
  const hasBase = Boolean(base && typeof base === "object");
  const b = hasBase ? base : {};
  const localWins = timestampValue(local?.updated_at) >= timestampValue(remote?.updated_at);
  const merged = {};

  for (const key of new Set([...Object.keys(local || {}), ...Object.keys(remote || {})])) {
    if (DEVICE_ONLY.has(key)) {
      merged[key] = local?.[key];
    } else if (key in MERGE_COLLECTIONS) {
      merged[key] = mergeCollection(b[key], local?.[key], remote?.[key], MERGE_COLLECTIONS[key], localWins);
    } else if (MERGE_FIELDS.includes(key)) {
      merged[key] = mergeFields(b[key], local?.[key], remote?.[key], localWins);
    } else if (key === "liquidity") {
      merged[key] = mergeLiquidity(hasBase ? b.liquidity : null, local?.liquidity, remote?.liquidity, localWins);
    } else if (key === "updated_at") {
      merged[key] = localWins ? local?.updated_at : remote?.updated_at;
    } else {
      merged[key] = pickChanged(b[key], local?.[key], remote?.[key], localWins);
    }
  }

  // Both phones deposited the same period's pay on their own (each saw payday arrive):
  // the two deposits were added as two changes, but the money came in once.
  if (hasBase && merged.liquidity) {
    const baseLedger = b.periodIncomeApplied;
    const baseDeposits = new Set(
      Array.isArray(baseLedger) ? baseLedger.map((entry) => entry.windowStart) : Object.keys(baseLedger?.hashes || {})
    );
    const remoteDeposits = new Map((remote?.periodIncomeApplied || []).map((entry) => [entry.windowStart, entry]));
    for (const entry of local?.periodIncomeApplied || []) {
      const twin = remoteDeposits.get(entry.windowStart);
      if (!baseDeposits.has(entry.windowStart) && twin && entry.status === "applied" && twin.status === "applied") {
        merged.liquidity.account -= Math.min(Number(entry.amount || 0), Number(twin.amount || 0));
      }
    }
  }
  return merged;
}

function mergeLiquidity(base, local, remote, localWins) {
  if (!local || !remote) return local || remote;
  if (!base || !base.initialized) {
    // No common point to measure changes from: keep the most recently saved balances.
    return localWins ? { ...local } : { ...remote };
  }
  const merged = { ...(localWins ? remote : local), ...(localWins ? local : remote) };
  for (const field of MERGE_BALANCES) {
    const b = Number(base[field] || 0);
    merged[field] = b + (Number(local[field] || 0) - b) + (Number(remote[field] || 0) - b);
  }
  merged.credit = Math.max(0, merged.credit || 0);
  merged.initialized = Boolean(local.initialized || remote.initialized);
  return merged;
}

// True when a state payload holds anything the user would lose if it were overwritten.
export function hasMeaningfulLocalData(payload) {
  return Boolean(
    payload?.profile?.completed ||
      payload?.liquidity?.initialized ||
      payload?.transactions?.length ||
      payload?.budgetExtras?.length ||
      payload?.calendarEvents?.length ||
      payload?.dailyReminder?.enabled ||
      payload?.budgetJobs?.length ||
      payload?.wins?.length
  );
}

function timestampValue(value) {
  const time = Date.parse(value || "");
  return Number.isFinite(time) ? time : 0;
}

// ¿El registro remoto cambió en el SERVIDOR desde la última vez que sincronizamos?
// Compara la marca `updated_at` del servidor contra la última marca del servidor que
// guardamos (localState.meta.cloudUpdatedAt). Ambas vienen del reloj del servidor, así
// que no las afecta el desfase con el reloj del teléfono. Antes se comparaba la marca
// del dispositivo contra la del servidor, y como el servidor suele ir unos segundos
// adelante, un cambio local recién hecho parecía "más viejo" y un pull lo borraba.
export function remoteChangedSinceLastSync(localState, remote) {
  return timestampValue(remote?.updated_at) > timestampValue(localState?.meta?.cloudUpdatedAt);
}

// True when this device was edited after its last successful sync. If the cloud version
// is downloaded now, those edits are replaced (they survive only in a local backup), so
// the user has to be told.
export function hasUnsyncedLocalEdits(localState) {
  return timestampValue(localState?.updated_at) > timestampValue(localState?.meta?.cloudUpdatedAt);
}

// What to do right after sign-in / app start, given the local state and the cloud row
// (`remote` is null when this account has no row yet). Returns one of:
//   "first-upload"        no cloud row: create it from local
//   "upload-remote-empty" cloud row has nothing worth keeping: local wins
//   "download"            cloud changed since our last sync, or we have nothing local
//   "upload"              cloud unchanged since our last sync: local edits win
//   "in-sync"             neither side has meaningful data
// Local data is only ever overwritten on "download".
export function decideLoginSync(localState, remote) {
  if (!remote?.app_state) {
    return "first-upload";
  }
  const localHasData = hasMeaningfulLocalData(localState);
  const remoteHasData = hasMeaningfulLocalData(remote.app_state);
  if (localHasData && !remoteHasData) {
    return "upload-remote-empty";
  }
  if (remoteHasData && (remoteChangedSinceLastSync(localState, remote) || !localHasData)) {
    return "download";
  }
  return localHasData ? "upload" : "in-sync";
}

// What to do when pushing a local edit. Only yields to the cloud if it really changed on
// the server since our last sync (another device); otherwise the local edit wins.
export function decidePushSync(localState, remote) {
  return remote?.app_state &&
    hasMeaningfulLocalData(remote.app_state) &&
    remoteChangedSinceLastSync(localState, remote)
    ? "download"
    : "upload";
}

// "hace un momento" / "hace 5 min" / "hace 3 h" / "hace 2 días", or "" when there is no
// usable timestamp (never synced, or a server clock ahead of the phone's).
export function relativeTimeEs(isoValue, now = Date.now()) {
  const time = Date.parse(isoValue || "");
  if (!Number.isFinite(time)) {
    return "";
  }
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) {
    return "hace un momento";
  }
  if (minutes < 60) {
    return `hace ${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `hace ${hours} h`;
  }
  const days = Math.floor(hours / 24);
  return days === 1 ? "hace 1 día" : `hace ${days} días`;
}

// What the user should be told about cloud backup, in plain words. Returns null when
// there is nothing to say (no cloud configured, or not signed in). `tone`:
//   "ok"      saved; shown quietly in the menu only
//   "pending" an upload is in flight
//   "offline" no network; the separate offline banner already covers the main screen
//   "problem" the last save failed; the only tone that earns a banner on the main screen
// Sync failures used to be completely invisible once inside the app, so a user could go
// days believing they had a cloud backup they didn't.
export function describeSyncStatus({ configured, signedIn, status, online }, lastSyncedAt, now = Date.now()) {
  if (!configured || !signedIn) {
    return null;
  }
  if (!online) {
    return {
      tone: "offline",
      label: "Sin conexión",
      detail: "Tus cambios quedan en este teléfono y se suben cuando vuelva la conexión."
    };
  }
  if (status === "error") {
    return {
      tone: "problem",
      label: "No se pudo guardar en la nube",
      detail: "Tus datos siguen seguros en este teléfono."
    };
  }
  if (status === "pending" || status === "syncing" || status === "checking") {
    return { tone: "pending", label: "Guardando en la nube…", detail: "" };
  }
  return { tone: "ok", label: "Guardado en la nube", detail: relativeTimeEs(lastSyncedAt, now) };
}
