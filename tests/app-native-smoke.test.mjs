// The Android-only paths (hardware back, home screen widget, fingerprint, sharing a
// file) run through Capacitor plugins that app.js looks up on window.Capacitor.Plugins
// at call time. These tests boot the real app with fake plugins standing in for them,
// replacing tests that only checked the plugin names appeared in app.js.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import { budgetWindow } from "../finance-core.js";
import { bootApp, returningUserState, settle, todayKey } from "./helpers/boot-app.mjs";

// What the native side would receive, recorded instead of acted on.
function fakeCapacitor({ launchUrl = "", biometricResult = "success", bank = { enabled: false, permission: false, pending: [] }, screens = [], voice = [] } = {}) {
  const calls = { exited: 0, widget: [], files: [], shares: [], biometricPrompts: 0, bankSettingsOpened: 0, bankBackgroundOpened: 0, bankDismissed: [], bankEnabled: [], bankNotify: [] };
  const listeners = {};
  const plugins = {
    App: {
      addListener(event, callback) {
        (listeners[event] ||= []).push(callback);
        return Promise.resolve({ remove() {} });
      },
      exitApp() {
        calls.exited += 1;
      },
      getLaunchUrl: () => Promise.resolve(launchUrl ? { url: launchUrl } : undefined)
    },
    WidgetBridge: {
      update(payload) {
        calls.widget.push(payload);
        return Promise.resolve();
      }
    },
    BiometricAuth: {
      isAvailable: () => Promise.resolve({ available: true }),
      authenticate() {
        calls.biometricPrompts += 1;
        return biometricResult === "success" ? Promise.resolve() : Promise.reject(new Error("cancelled"));
      }
    },
    // Stands in for BankNotificationsPlugin.java (the Android listener's store).
    BankNotifications: {
      status: () => Promise.resolve({ enabled: bank.enabled, permission: bank.permission, connected: bank.connected !== false, notify: bank.notify !== false, batteryFree: bank.batteryFree !== false }),
      setNotify({ notify }) {
        bank.notify = notify;
        calls.bankNotify.push(notify);
        return Promise.resolve();
      },
      openBackgroundSettings() {
        calls.bankBackgroundOpened += 1;
        return Promise.resolve();
      },
      openBatterySettings() {
        calls.bankBatteryOpened = (calls.bankBatteryOpened || 0) + 1;
        return Promise.resolve();
      },
      setEnabled({ enabled }) {
        bank.enabled = enabled;
        calls.bankEnabled.push(enabled);
        return Promise.resolve();
      },
      openSettings() {
        calls.bankSettingsOpened += 1;
        return Promise.resolve();
      },
      getPending: () => Promise.resolve({ notifications: bank.pending }),
      dismiss({ ids }) {
        calls.bankDismissed.push(...ids);
        bank.pending = bank.pending.filter((item) => !ids.includes(item.id));
        return Promise.resolve();
      }
    },
    // Stands in for VoiceInputPlugin.java: what the phone's speech dialog understood.
    VoiceInput: {
      listen() {
        calls.voiceListens = (calls.voiceListens || 0) + 1;
        return Promise.resolve({ texts: voice });
      }
    },
    ScreenText: {
      pickAndRead() {
        calls.screensRead = (calls.screensRead || 0) + 1;
        return Promise.resolve({ images: screens });
      }
    },
    Filesystem: {
      writeFile(file) {
        calls.files.push(file);
        return Promise.resolve({ uri: `file:///cache/${file.path}` });
      }
    },
    Share: {
      share(options) {
        calls.shares.push(options);
        return Promise.resolve();
      }
    }
  };
  return {
    calls,
    install: (window) => {
      window.Capacitor = { Plugins: plugins };
    },
    fire: async (event, payload, window) => {
      (listeners[event] || []).forEach((callback) => callback(payload));
      await settle(window);
    }
  };
}

// The first app booted in a process stays on the loading screen a little longer.
async function waitFor(ui, selector) {
  for (let i = 0; i < 40 && !ui.$(selector); i += 1) {
    await settle(ui.window);
  }
  assert.ok(ui.$(selector), `${selector} never appeared`);
}

async function sha256Hex(text) {
  const digest = await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function lockConfigFor(pin, extra = {}) {
  const salt = "native-salt";
  return { enabled: true, hash: await sha256Hex(`${salt}:${pin}`), salt, biometric: false, failedAttempts: 0, lockUntil: 0, ...extra };
}

test("the Android back button closes the open form first, and only leaves the app from a plain screen", async () => {
  const native = fakeCapacitor();
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="open-expense"]');
    await ui.click('[data-action="open-expense"]');
    assert.ok(ui.$("#transaction-form"), "the expense form opened");

    await native.fire("backButton", undefined, ui.window);
    assert.equal(ui.$("#transaction-form"), null, "back closed the form");
    assert.equal(native.calls.exited, 0, "and did not leave the app");

    await native.fire("backButton", undefined, ui.window);
    assert.equal(native.calls.exited, 1, "with nothing open, back leaves the app");
  } finally {
    ui.close();
  }
});

test("the home screen widget gets the same free money as Inicio, and hides it while the PIN lock is on", async () => {
  const native = fakeCapacitor();
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await ui.click('[data-action="open-expense"]');
    const form = ui.$("#transaction-form");
    await ui.type(form.elements.namedItem("amount"), "100000");
    form.requestSubmit();
    await settle(ui.window);
    const last = native.calls.widget.at(-1);
    assert.ok(last, "saving updated the widget");
    assert.match(last.freeMoney.replace(/\s/g, ""), /\$1\.900\.000/);
    assert.ok(last.periodLabel);
    assert.ok(["tranquila", "contenta", "pensativa"].includes(last.mascot), "the widget gets the squirrel's face");
  } finally {
    ui.close();
  }

  const lockedNative = fakeCapacitor();
  const locked = await bootApp({
    savedState: returningUserState(),
    lockConfig: await lockConfigFor("1234"),
    beforeBoot: lockedNative.install
  });
  try {
    // Unlocking and saving something still sends "Bloqueado": widgets render outside the
    // lock screen, so the amount would be readable on the home screen of a locked phone.
    for (const digit of "1234") {
      await locked.click(`[data-lock-digit="${digit}"]`);
    }
    await locked.click('[data-action="open-expense"]');
    const form = locked.$("#transaction-form");
    await locked.type(form.elements.namedItem("amount"), "5000");
    form.requestSubmit();
    await settle(locked.window);
    assert.ok(lockedNative.calls.widget.length > 0);
    for (const payload of lockedNative.calls.widget) {
      assert.equal(payload.freeMoney, "Bloqueado");
      assert.equal(payload.mascot, "tranquila", "a locked phone's widget does not tell how the period goes");
    }
  } finally {
    locked.close();
  }
});

test("the widget's + button opens the app straight into Registrar gasto", async () => {
  const native = fakeCapacitor({ launchUrl: "finanzasconductuales://registrar-gasto" });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    for (let i = 0; i < 20 && !ui.$("#transaction-form"); i += 1) {
      await settle(ui.window);
    }
    assert.ok(ui.$("#transaction-form"), "a cold start from the widget lands on the expense form");
  } finally {
    ui.close();
  }
});

test("with the fingerprint on, the lock screen asks for it first and a match opens the app", async () => {
  const native = fakeCapacitor();
  const ui = await bootApp({
    savedState: returningUserState(),
    lockConfig: await lockConfigFor("1234", { biometric: true }),
    beforeBoot: native.install
  });
  try {
    await settle(ui.window);
    assert.equal(native.calls.biometricPrompts, 1);
    assert.match(ui.text(), /Tu dinero libre/);
  } finally {
    ui.close();
  }
});

test("a cancelled fingerprint leaves the PIN keypad as the way in", async () => {
  const native = fakeCapacitor({ biometricResult: "cancel" });
  const ui = await bootApp({
    savedState: returningUserState(),
    lockConfig: await lockConfigFor("1234", { biometric: true }),
    beforeBoot: native.install
  });
  try {
    await settle(ui.window);
    assert.match(ui.text(), /Ingresa tu PIN/);
    assert.ok(ui.$("[data-lock-biometric]"), "and 'Usar huella' stays there to try again");
  } finally {
    ui.close();
  }
});

test("five wrong PINs in a row pause the keypad", async () => {
  const ui = await bootApp({ savedState: returningUserState(), lockConfig: await lockConfigFor("1234") });
  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      for (const digit of "9999") {
        await ui.click(`[data-lock-digit="${digit}"]`);
      }
    }
    assert.match(ui.text(), /Demasiados intentos/);
    assert.equal(ui.$('[data-lock-digit="1"]').disabled, true, "the right PIN cannot be tried during the pause");
  } finally {
    ui.close();
  }
});

test("a resumed app locks again when the PIN lock is on", async () => {
  const native = fakeCapacitor();
  const ui = await bootApp({ savedState: returningUserState(), lockConfig: await lockConfigFor("1234"), beforeBoot: native.install });
  try {
    for (const digit of "1234") {
      await ui.click(`[data-lock-digit="${digit}"]`);
    }
    assert.match(ui.text(), /Tu dinero libre/);
    await native.fire("appStateChange", { isActive: false }, ui.window);
    await native.fire("appStateChange", { isActive: true }, ui.window);
    assert.match(ui.text(), /Ingresa tu PIN/);
  } finally {
    ui.close();
  }
});

test("Exportar CSV hands the file to Android's share sheet", async () => {
  const native = fakeCapacitor();
  const savedState = returningUserState({
    transactions: [{ id: "t1", date: todayKey(), amount: 25_000, merchant: "Terpel", category: "", labeled: false, source: "cash" }]
  });
  const ui = await bootApp({ savedState, beforeBoot: native.install });
  try {
    await ui.click('[data-view="movements"]');
    await ui.click('[data-action="export-movements-csv"]');
    await settle(ui.window);
    const [file] = native.calls.files;
    assert.equal(file.path, `movimientos-${todayKey()}.csv`);
    assert.match(file.data, /Terpel/);
    assert.match(file.data, /-25000/);
    assert.equal(native.calls.shares[0].url, `file:///cache/${file.path}`);
  } finally {
    ui.close();
  }
});

function nuNotification(text, daysAgo = 0) {
  const postedAt = Date.now() - daysAgo * 86_400_000;
  return { id: `com.nu.production:${postedAt}:a`, packageName: "com.nu.production", title: "Compra aprobada", text, postedAt };
}

function dateDaysAgo(days) {
  const date = new Date(Date.now() - days * 86_400_000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

test("Gastos desde Nu: Datos explains what is read before Android's permission screen", async () => {
  const native = fakeCapacitor();
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-view="profile"]');
    await ui.click('[data-view="profile"]');
    await ui.click('[data-action="open-bank-disclosure"]');
    assert.equal(native.calls.bankSettingsOpened, 0, "nothing is asked of Android before the explanation");
    assert.match(ui.text(), /Leemos solo las notificaciones de la app de Nu/);
    assert.match(ui.text(), /no se sube a la nube/);

    await ui.click('[data-action="enable-bank-notifications"]');
    assert.deepEqual(native.calls.bankEnabled, [true]);
    assert.equal(native.calls.bankSettingsOpened, 1, "then Android's notification-access screen opens");
    assert.match(ui.text(), /Falta un paso/);

    await ui.click('[data-action="disable-bank-notifications"]');
    assert.deepEqual(native.calls.bankEnabled, [true, false]);
    assert.ok(ui.$('[data-action="open-bank-disclosure"]'));
  } finally {
    ui.close();
  }
});

test("a Nu purchase shows on Inicio and one confirmation records it with the bank's date and card", async () => {
  const purchase = nuNotification("Compraste $450.000 con tu tarjeta de crédito en TERPEL CALLE 80.", 1);
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [purchase] } });
  const savedState = returningUserState({
    budgetJobs: [{ id: "transporte", name: "Transporte", amount: 900_000, cadence: "monthly" }],
    // Earlier Terpel purchases were paid in cash: that habit fills the category, but the
    // bank says this one went on the card, so the card wins.
    transactions: [
      { id: "t1", date: dateDaysAgo(5), amount: 40_000, merchant: "Terpel Calle 80", category: "transporte", labeled: true, source: "cash" },
      { id: "t2", date: dateDaysAgo(3), amount: 40_000, merchant: "Terpel Calle 80", category: "transporte", labeled: true, source: "cash" }
    ],
    liquidity: { account: 1_500_000, cash: 200_000, initialized: true }
  });
  const ui = await bootApp({ savedState, beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="register-bank-suggestion"]');
    assert.match(ui.text(), /¿Registrar este gasto\?/);
    assert.match(ui.text(), /Terpel Calle 80/);
    assert.match(ui.text(), /ayer/);

    await ui.click('[data-action="register-bank-suggestion"]');
    const form = ui.$("#transaction-form");
    assert.equal(form.elements.namedItem("amount").value.replace(/\D/g, ""), "450000");
    assert.equal(form.elements.namedItem("merchant").value, "Terpel Calle 80");
    assert.equal(form.elements.namedItem("source").value, "credit");
    assert.equal(form.elements.namedItem("category").value, "transporte");
    form.requestSubmit();
    await settle(ui.window);

    const recorded = ui.saved().transactions.find((item) => item.amount === 450_000);
    assert.ok(recorded, "a large purchase the bank reported is recorded, not paused for 24 hours");
    assert.equal(recorded.date, dateDaysAgo(1));
    assert.equal(recorded.source, "credit");
    assert.equal(ui.saved().cooldowns?.length ?? 0, 0);
    assert.deepEqual(native.calls.bankDismissed, [purchase.id]);
    assert.equal(ui.$('[data-action="register-bank-suggestion"]'), null);
  } finally {
    ui.close();
  }
});

test("'No es un gasto' drops the suggestion without recording anything", async () => {
  const purchase = nuNotification("Compraste $12.000 en Rappi");
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [purchase] } });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="dismiss-bank-suggestion"]');
    await ui.click('[data-action="dismiss-bank-suggestion"]');
    assert.equal(ui.$('[data-action="dismiss-bank-suggestion"]'), null);
    assert.deepEqual(native.calls.bankDismissed, [purchase.id]);
    assert.equal(ui.saved()?.transactions?.length ?? 0, 0);
  } finally {
    ui.close();
  }
});

test("nothing from the bank shows while the feature is off, even with notifications kept", async () => {
  const native = fakeCapacitor({ bank: { enabled: false, permission: true, pending: [nuNotification("Compraste $12.000 en Rappi")] } });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-view="profile"]');
    await settle(ui.window);
    assert.equal(ui.$('[data-action="register-bank-suggestion"]'), null);
  } finally {
    ui.close();
  }
});

// Xiaomi phones keep notification access granted but refuse to start the listener while
// the app's "Inicio automático" is off: nothing arrives, and nothing said why.
test("when the phone blocks the listener, Datos says so and opens the setting that fixes it", async () => {
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, connected: false, pending: [] } });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-view="profile"]');
    await ui.click('[data-view="profile"]');
    assert.match(ui.text(), /Inicio automático/);
    await ui.click('[data-action="open-bank-background-settings"]');
    assert.equal(native.calls.bankBackgroundOpened, 1);
  } finally {
    ui.close();
  }
});

// Real Nu text. For the app the account is only Nu, so money moved in from Nequi is new
// money in it: unrecorded, the balance and the free money would both come out short.
test("money that arrives at Nu is offered as income and lands in the account with Dinero extra", async () => {
  const arrived = {
    id: "com.nu.production:1:income",
    packageName: "com.nu.production",
    title: "Recibiste 20.000,00 en tu cuenta",
    text: "Te llegó dinero de YEFRY ESTEBAN AVILA ZULUAGA con tu llave.",
    postedAt: Date.now()
  };
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [arrived] } });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="register-bank-income"]');
    assert.match(ui.text(), /¿Registrar este ingreso\?/);
    assert.match(ui.text(), /Yefry Esteban Avila Zuluaga/);
    assert.equal(ui.$('[data-action="register-bank-suggestion"]'), null, "it is not offered as an expense");

    await ui.click('[data-action="register-bank-income"]');
    const form = ui.$("#extra-budget-form");
    assert.ok(form, "the Dinero extra sheet opened");
    assert.equal(form.elements.namedItem("source").value, "Yefry Esteban Avila Zuluaga");
    assert.equal(form.elements.namedItem("amount").value.replace(/\D/g, ""), "20000");
    assert.equal(form.elements.namedItem("location").value, "account");
    form.requestSubmit(form.querySelector('[value="all-free"]'));
    await settle(ui.window);

    const saved = ui.saved();
    assert.equal(saved.budgetExtras.length, 1);
    assert.equal(saved.budgetExtras[0].amount, 20_000);
    assert.equal(saved.liquidity.account, 1_520_000, "the account balance matches the bank again");
    assert.deepEqual(native.calls.bankDismissed, [arrived.id]);
    assert.equal(ui.$('[data-action="register-bank-income"]'), null);
  } finally {
    ui.close();
  }
});

test("'No es un ingreso' drops money that was already counted", async () => {
  const arrived = { id: "nu:2", packageName: "com.nu.production", title: "Recibiste 50.000,00 en tu cuenta", text: "Te llegó dinero de Ana con tu llave.", postedAt: Date.now() };
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [arrived] } });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="dismiss-bank-suggestion"]');
    assert.match(ui.$('[data-action="dismiss-bank-suggestion"]').textContent, /No es un ingreso/);
    await ui.click('[data-action="dismiss-bank-suggestion"]');
    assert.deepEqual(native.calls.bankDismissed, ["nu:2"]);
    assert.equal(ui.saved()?.budgetExtras?.length ?? 0, 0);
  } finally {
    ui.close();
  }
});

test("Datos lists the Nu notifications the app could not read, and old ones are cleaned up", async () => {
  const day = 86_400_000;
  const promo = { id: "nu:promo", packageName: "com.nu.production", title: "Oferta", text: "Paga $0 de cuota este mes", postedAt: Date.now() - day };
  const purchase = { id: "nu:buy", packageName: "com.nu.production", title: "Compra aprobada por $9.000,00", text: "Compra en CAFE con tu tarjeta débito.", postedAt: Date.now() };
  const old = { id: "nu:old", packageName: "com.nu.production", title: "Compra aprobada por $5.000,00", text: "Compra en BUS con tu tarjeta débito.", postedAt: Date.now() - 45 * day };
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [promo, purchase, old] } });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="register-bank-suggestion"]');
    assert.equal(ui.window.document.querySelectorAll('[data-action="register-bank-suggestion"]').length, 1, "the 45-day-old purchase is not offered");
    assert.ok(native.calls.bankDismissed.includes("nu:old"), "and it is forgotten on the phone");

    await ui.click('[data-view="profile"]');
    assert.match(ui.text(), /1 aviso de Nu que no entendí/);
    await ui.click('[data-action="open-bank-unreadable"]');
    assert.match(ui.$(".bank-unreadable-list").textContent, /Paga \$0 de cuota/);
    await ui.click('[data-action="forget-bank-unreadable"]');
    assert.ok(native.calls.bankDismissed.includes("nu:promo"));
    assert.doesNotMatch(ui.text(), /que no entendí/);
  } finally {
    ui.close();
  }
});

// Daily reminder (plugin @capacitor/local-notifications, faked here).
function fakeNotifications(window) {
  const log = { scheduled: [], cancelled: [], listeners: {} };
  window.Capacitor = window.Capacitor || { Plugins: {} };
  window.Capacitor.Plugins.LocalNotifications = {
    checkPermissions: () => Promise.resolve({ display: "granted" }),
    requestPermissions: () => Promise.resolve({ display: "granted" }),
    addListener(event, callback) {
      (log.listeners[event] ||= []).push(callback);
      return Promise.resolve({ remove() {} });
    },
    cancel({ notifications }) {
      log.cancelled.push(notifications.map((item) => item.id));
      return Promise.resolve();
    },
    schedule({ notifications }) {
      // The weekly summary (id 7400) is planned on its own; the daily reminder batches stay apart.
      if (notifications[0]?.id === 7400) {
        (log.weekly ||= []).push(notifications);
        return Promise.resolve({ notifications });
      }
      log.scheduled.push(notifications);
      return Promise.resolve({ notifications });
    }
  };
  return log;
}

test("the daily reminder is planned 14 days ahead, never as an exact alarm, and skips a day already recorded", async () => {
  let log;
  const ui = await bootApp({
    savedState: returningUserState({ dailyReminder: { enabled: true, time: "23:59" } }),
    beforeBoot: (window) => {
      log = fakeNotifications(window);
    }
  });
  try {
    await waitFor(ui, '[data-action="open-expense"]');
    const first = log.scheduled.at(-1);
    assert.equal(first.length, 14);
    assert.ok(first.every((item) => item.isExactNotification === false), "an exact alarm makes Android open its alarms settings screen");
    assert.equal(new Date(first[0].schedule.at).getDate(), new Date().getDate(), "nothing recorded yet: today's reminder stays");

    const plans = log.scheduled.length;
    await ui.click('[data-view="budget"]');
    assert.equal(log.scheduled.length, plans, "saving without a relevant change does not reschedule");

    await ui.click('[data-action="open-expense"]');
    const form = ui.$("#transaction-form");
    await ui.type(form.elements.namedItem("amount"), "5000");
    form.requestSubmit();
    await settle(ui.window);
    const after = log.scheduled.at(-1);
    assert.notEqual(new Date(after[0].schedule.at).getDate(), new Date().getDate(), "recorded today: today's reminder is dropped");
    assert.ok(log.cancelled.at(-1).includes(7301), "the old repeating reminder is cancelled too");
  } finally {
    ui.close();
  }
});

// The pay arriving at Nu. Real amounts from October 2026: usual pay $1.500.000, came
// $2.068.000. Recognizing it is what stops the pay from going in as Dinero extra while the
// app still waits for it, or from being counted on top of the app's own payday deposit.
// The period starts today unless told otherwise, so a pay notified "now" is never in the
// period's last days (that is the early-pay case, tested on its own).
function fixedPayState({ status, liquidity = { account: 300_000, cash: 0, initialized: true }, start = todayKey() }) {
  const profile = { ...returningUserState().profile, incomeType: "fixed", incomeAmount: 1_500_000, periodStart: start };
  const window = budgetWindow(profile, todayKey());
  return returningUserState({
    profile,
    liquidity,
    periodIncomeStatus: { windowStart: window.start, bannerDismissed: true, location: "account", ...status },
    periodIncomeApplied: [
      { windowStart: window.start, windowEnd: window.end, status: status.applied ? "applied" : "rejected", amount: status.amount }
    ]
  });
}

// A monthly period start that makes today 1 to 3 days before the period ends.
function startEndingSoon() {
  for (let back = 25; back <= 35; back += 1) {
    const date = new Date(`${todayKey()}T12:00:00`);
    date.setDate(date.getDate() - back);
    const start = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const { end } = budgetWindow({ incomeCadence: "monthly", periodStart: start }, todayKey());
    const left = Math.round((Date.parse(`${end}T12:00:00`) - Date.parse(`${todayKey()}T12:00:00`)) / 86_400_000);
    if (left >= 1 && left <= 3) return start;
  }
  throw new Error("no period start found");
}

function nuPay(amount = "2.068.000,00") {
  return { id: "nu:pay", packageName: "com.nu.production", title: `Recibiste ${amount} en tu cuenta`, text: "Te llegó dinero de EMPRESA SAS con tu llave.", postedAt: Date.now() };
}

test("pending pay: '¿Es tu sueldo?' adds what really came and can make it the usual pay", async () => {
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [nuPay()] } });
  const ui = await bootApp({ savedState: fixedPayState({ status: { applied: false, rejected: true, amount: 1_500_000 } }), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="confirm-bank-pay"]');
    assert.match(ui.text(), /¿Es tu sueldo\?/);
    assert.equal(ui.$('[data-action="register-bank-income"]').textContent.trim(), "No, es otra cosa");

    await ui.click('[data-action="confirm-bank-pay"]');
    const form = ui.$("#pay-received-form");
    assert.equal(form.elements.namedItem("amount").value.replace(/\D/g, ""), "2068000");
    form.elements.namedItem("makeUsual").checked = true;
    form.requestSubmit();
    await settle(ui.window);

    const saved = ui.saved();
    assert.equal(saved.liquidity.account, 300_000 + 2_068_000);
    assert.equal(saved.periodIncomeStatus.applied, true);
    assert.equal(saved.periodIncomeStatus.amount, 2_068_000);
    assert.equal(saved.profile.incomeAmount, 2_068_000, "next period deposits the new pay");
    assert.equal(saved.budgetExtras?.length ?? 0, 0, "the pay is not Dinero extra");
    assert.deepEqual(native.calls.bankDismissed, ["nu:pay"]);
    assert.doesNotMatch(ui.text(), /Por recibir/);
  } finally {
    ui.close();
  }
});

test("pay the app already added on payday: confirming it only corrects the difference", async () => {
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [nuPay()] } });
  const ui = await bootApp({
    savedState: fixedPayState({ status: { applied: true, amount: 1_500_000 }, liquidity: { account: 1_800_000, cash: 0, initialized: true } }),
    beforeBoot: native.install
  });
  try {
    await waitFor(ui, '[data-action="confirm-bank-pay"]');
    await ui.click('[data-action="confirm-bank-pay"]');
    assert.match(ui.text(), /sumé \$\s?1\.500\.000 por tu sueldo/);
    ui.$("#pay-received-form").requestSubmit();
    await settle(ui.window);

    const saved = ui.saved();
    assert.equal(saved.liquidity.account, 1_800_000 + 568_000, "only the $568.000 the app had not added");
    assert.equal(saved.periodIncomeStatus.amount, 2_068_000);
    assert.equal(saved.profile.incomeAmount, 1_500_000, "the usual pay changes only when asked");
  } finally {
    ui.close();
  }
});

test("'No, es otra cosa' records it as Dinero extra instead", async () => {
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [nuPay()] } });
  const ui = await bootApp({ savedState: fixedPayState({ status: { applied: false, rejected: true, amount: 1_500_000 } }), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="confirm-bank-pay"]');
    await ui.click('[data-action="register-bank-income"]');
    assert.ok(ui.$("#extra-budget-form"));
    assert.equal(ui.$("#extra-budget-form").elements.namedItem("amount").value.replace(/\D/g, ""), "2068000");
  } finally {
    ui.close();
  }
});

test("a small transfer, or a pay already entered another way, is plain income, not '¿Es tu sueldo?'", async () => {
  const small = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [nuPay("60.000,00")] } });
  const pending = await bootApp({ savedState: fixedPayState({ status: { applied: false, rejected: true, amount: 1_500_000 } }), beforeBoot: small.install });
  try {
    await waitFor(pending, '[data-action="register-bank-income"]');
    assert.equal(pending.$('[data-action="confirm-bank-pay"]'), null);
  } finally {
    pending.close();
  }

  // Marked received with nothing added (typed into the balance, or entered as Dinero
  // extra): this notification may be that same money, so it is not taken as the pay.
  const big = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [nuPay()] } });
  const settled = await bootApp({ savedState: fixedPayState({ status: { applied: true, amount: 0 } }), beforeBoot: big.install });
  try {
    await waitFor(settled, '[data-action="register-bank-income"]');
    assert.equal(settled.$('[data-action="confirm-bank-pay"]'), null);
    assert.match(settled.text(), /¿Registrar este ingreso\?/);
  } finally {
    settled.close();
  }
});

// Real case, October 2026: October's pay already settled, November's arrived on the 29th.
test("a pay in the period's last days is offered as the next pay, paid early, and payday does not add it again", async () => {
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [nuPay("2.059.928,00")] } });
  const ui = await bootApp({
    savedState: fixedPayState({ status: { applied: true, amount: 0 }, start: startEndingSoon() }),
    beforeBoot: native.install
  });
  try {
    await waitFor(ui, '[data-action="confirm-bank-pay"]');
    assert.match(ui.text(), /¿Es tu próximo sueldo, adelantado\?/);
    await ui.click('[data-action="confirm-bank-pay"]');
    assert.match(ui.text(), /ese día no lo vuelvo a sumar/);
    const form = ui.$("#pay-received-form");
    form.elements.namedItem("makeUsual").checked = true;
    form.requestSubmit();
    await settle(ui.window);

    const saved = ui.saved();
    assert.equal(saved.liquidity.account, 300_000 + 2_059_928);
    assert.equal(saved.profile.incomeAmount, 2_059_928);
    assert.equal(saved.budgetExtras?.length ?? 0, 0, "the pay is not Dinero extra");
    assert.deepEqual(native.calls.bankDismissed, ["nu:pay"]);
    const next = budgetWindow(saved.profile, saved.periodIncomeStatus.windowStart);
    const nextStart = budgetWindow(saved.profile, next.end).start;
    const logged = saved.periodIncomeApplied.find((entry) => entry.windowStart === nextStart);
    assert.equal(logged?.amount, 2_059_928, "the next period is logged as paid");
    assert.equal(saved.periodIncomeStatus.amount, 0, "this period's pay status is left alone");
  } finally {
    ui.close();
  }
});

// Real Nu wording (Oct 31 2026): the refund does not name the store.
function nuRefund(amount, minutesAgo = 0) {
  const postedAt = Date.now() - minutesAgo * 60_000;
  return { id: `com.nu.production:${postedAt}:r`, packageName: "com.nu.production", title: `Te hicimos una devolución por $${amount},00`, text: "Reversamos esta compra y tu dinero está nuevamente en tu cuenta.", postedAt };
}

test("a refund of a recorded purchase offers to remove it, and the money goes back to the account", async () => {
  const refund = nuRefund("71.900");
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [refund] } });
  const savedState = returningUserState({
    transactions: [{ id: "rappi", date: todayKey(), amount: 71_900, merchant: "Rappi", category: "free", labeled: true, source: "account" }],
    liquidity: { account: 1_000_000, cash: 0, initialized: true }
  });
  const ui = await bootApp({ savedState, beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="remove-refunded-expense"]');
    assert.match(ui.text(), /¿Quitar el gasto de Rappi\?/);
    await ui.click('[data-action="remove-refunded-expense"]');
    const saved = ui.saved();
    assert.equal(saved.transactions.length, 0);
    assert.equal(saved.liquidity.account, 1_071_900);
    assert.deepEqual(native.calls.bankDismissed, [refund.id]);
    assert.equal(ui.$('[data-action="remove-refunded-expense"]'), null);
  } finally {
    ui.close();
  }
});

test("a purchase refunded before it was confirmed is not offered at all", async () => {
  const purchase = nuNotification("Compra en Rappi con tu tarjeta débito terminada en 3965.");
  purchase.postedAt -= 60_000;
  purchase.title = "Compra aprobada por $71.900,00";
  const refund = nuRefund("71.900");
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [purchase, refund] } });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-view="profile"]');
    await settle(ui.window);
    assert.equal(ui.$(".bank-suggestions"), null);
    assert.deepEqual(native.calls.bankDismissed.sort(), [purchase.id, refund.id].sort());
  } finally {
    ui.close();
  }
});

test("a card payment from Nu lowers what is owed instead of becoming an expense", async () => {
  const postedAt = Date.now();
  const paid = { id: `com.nu.production:${postedAt}:p`, packageName: "com.nu.production", title: "¡Bravo! Pagaste tu tarjeta de crédito Nu", text: "Recibimos tu pago por $50.900,00. En un rato podrás verlo en tu app.", postedAt };
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [paid] } });
  const savedState = returningUserState({ liquidity: { account: 1_000_000, cash: 0, credit: 50_900, initialized: true } });
  const ui = await bootApp({ savedState, beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="register-bank-card-payment"]');
    assert.equal(ui.$('[data-action="register-bank-suggestion"]'), null, "not offered as an expense");
    await ui.click('[data-action="register-bank-card-payment"]');
    const form = ui.$("#credit-payment-form");
    assert.equal(form.elements.namedItem("amount").value.replace(/\D/g, ""), "50900");
    form.requestSubmit();
    await settle(ui.window);
    const saved = ui.saved();
    assert.equal(saved.transactions?.length ?? 0, 0);
    assert.equal(saved.liquidity.credit, 0);
    assert.equal(saved.liquidity.account, 949_100);
    assert.equal(saved.creditPayments.length, 1);
    assert.deepEqual(native.calls.bankDismissed, [paid.id]);
  } finally {
    ui.close();
  }
});

// "¿Lo registras?": the app's notification for a Nu movement opens straight into the form
// filled in from it, and Datos turns those notifications off.
test("tapping '¿Lo registras?' opens the prefilled form for that movement", async () => {
  const purchase = nuNotification("Compra en Rappi con tu tarjeta débito terminada en 3965.");
  purchase.title = "Compra aprobada por $71.900,00";
  const native = fakeCapacitor({
    launchUrl: `finanzasconductuales://sugerencia?id=${encodeURIComponent(purchase.id)}`,
    bank: { enabled: true, permission: true, pending: [purchase] }
  });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, "#transaction-form");
    const form = ui.$("#transaction-form");
    assert.equal(form.elements.namedItem("amount").value.replace(/\D/g, ""), "71900");
    assert.equal(form.elements.namedItem("merchant").value, "Rappi");
    assert.equal(form.elements.namedItem("bankNotificationId").value, purchase.id);
  } finally {
    ui.close();
  }
});

test("Datos turns the '¿Lo registras?' notifications off and on", async () => {
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [] } });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-view="profile"]');
    await ui.click('[data-view="profile"]');
    await waitFor(ui, '[data-action="set-bank-notify"][data-notify-choice="off"]');
    assert.match(ui.text(), /te llega “¿Lo registras\?”/);
    await ui.click('[data-action="set-bank-notify"][data-notify-choice="off"]');
    assert.deepEqual(native.calls.bankNotify, [false]);
    assert.doesNotMatch(ui.text(), /te llega “¿Lo registras\?”/);
    assert.equal(ui.$('[data-action="set-bank-notify"][data-notify-choice="off"]').getAttribute("aria-pressed"), "true");
  } finally {
    ui.close();
  }
});

// Real case (Xiaomi, November 2026): the phone closed the app to save battery, the
// listener went with it, and a Nu transfer swiped away before the app came back was lost.
test("when battery saving can close the app, Datos says avisos get lost and opens the setting", async () => {
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, batteryFree: false, pending: [] } });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-view="profile"]');
    await ui.click('[data-view="profile"]');
    await waitFor(ui, '[data-action="open-bank-battery-settings"]');
    assert.match(ui.text(), /Sin restricciones/);
    await ui.click('[data-action="open-bank-battery-settings"]');
    assert.equal(native.calls.bankBatteryOpened, 1);
  } finally {
    ui.close();
  }
});

test("with battery unrestricted, Datos does not ask for it", async () => {
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [] } });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-view="profile"]');
    await ui.click('[data-view="profile"]');
    await waitFor(ui, '[data-action="set-bank-notify"]');
    assert.equal(ui.$('[data-action="open-bank-battery-settings"]'), null);
    assert.doesNotMatch(ui.text(), /Sin restricciones/);
  } finally {
    ui.close();
  }
});

// "Registrar" on a "¿Lo registras?" notification (BankSuggestionActionReceiver) marks the
// notice quick; the app records it when it next reads its notices, with no form to fill.
test("an expense confirmed from the notification is recorded on opening, with the merchant's usual category", async () => {
  const purchase = { ...nuNotification("Compraste $32.000 con tu tarjeta débito en TERPEL CALLE 80.", 1), quick: true };
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [purchase] } });
  const savedState = returningUserState({
    budgetJobs: [{ id: "transporte", name: "Transporte", amount: 900_000, cadence: "monthly" }],
    transactions: [{ id: "t1", date: dateDaysAgo(5), amount: 40_000, merchant: "Terpel Calle 80", category: "transporte", labeled: true, source: "account" }],
    liquidity: { account: 1_500_000, cash: 0, initialized: true }
  });
  const ui = await bootApp({ savedState, beforeBoot: native.install });
  try {
    await waitFor(ui, ".snackbar");
    const recorded = ui.saved().transactions.find((item) => item.amount === 32_000);
    assert.ok(recorded, "recorded without opening the form");
    assert.equal(recorded.category, "transporte");
    assert.equal(recorded.date, dateDaysAgo(1));
    assert.equal(ui.saved().liquidity.account, 1_468_000);
    assert.deepEqual(native.calls.bankDismissed, [purchase.id]);
    assert.equal(ui.$('[data-action="register-bank-suggestion"]'), null);
    assert.match(ui.text(), /desde la notificación de Nu/);
  } finally {
    ui.close();
  }
});

test("money in confirmed from the shade still waits on Inicio, and an unknown merchant goes to Libre", async () => {
  const incoming = { ...nuNotification("Te llegó dinero de ANA PEREZ con tu llave.", 0), id: "nu:in", title: "Recibiste 20.000,00 en tu cuenta", quick: true };
  const purchase = { ...nuNotification("Compraste $9.000 en TIENDA RARA XYZ."), id: "nu:out", quick: true };
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [incoming, purchase] } });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="register-bank-income"]');
    const recorded = ui.saved().transactions.find((item) => item.amount === 9_000);
    assert.equal(recorded.category, "free");
    assert.equal(ui.saved().transactions.length, 1);
    assert.deepEqual(native.calls.bankDismissed, ["nu:out"]);
    assert.match(ui.text(), /Elige su categoría/);
  } finally {
    ui.close();
  }
});

// "Leer capturas de tus cajitas": screenshots of Nu's Cajitas (ScreenTextPlugin reads
// their text) fill "Cuadrar con tu banco" as if each balance had been typed.
test("screenshots of Nu's cajitas fill Cuadrar con tu banco and name the ones without a category", async () => {
  const screens = [
    {
      width: 900,
      lines: [
        { text: "Cajitas", left: 383, top: 140 },
        { text: "familia", left: 327, top: 1340 },
        { text: "$ 100.318,86", left: 327, top: 1410 },
        { text: "↑ $ 318,86", left: 335, top: 1477 },
        { text: "imprevistos", left: 327, top: 1650 },
        { text: "$ 0,00", left: 327, top: 1720 }
      ]
    }
  ];
  const native = fakeCapacitor({ screens });
  const savedState = returningUserState({ budgetJobs: [{ id: "fam", name: "Familia", amount: 100_000, cadence: "monthly" }] });
  const ui = await bootApp({ savedState, beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-view="budget"]');
    await ui.click('[data-view="budget"]');
    await waitFor(ui, '[data-view="reconcile"]');
    await ui.click('[data-view="reconcile"]');
    await waitFor(ui, '[data-action="read-bank-screens"]');
    await ui.click('[data-action="read-bank-screens"]');
    await settle(ui.window);
    assert.equal(native.calls.screensRead, 1);
    assert.equal(ui.saved().bankChecks["box:familia"].amount, 100_319);
    assert.equal(ui.$('[data-reconcile-key="box:familia"]').value.replace(/\D/g, ""), "100319");
    assert.match(ui.text(), /Leí 2 cajitas y llené 1/);
    assert.match(ui.text(), /imprevistos/);
  } finally {
    ui.close();
  }
});

test("without the native reader (web), Cuadrar con tu banco has no screenshot button", async () => {
  const ui = await bootApp({ savedState: returningUserState() });
  try {
    await waitFor(ui, '[data-view="budget"]');
    await ui.click('[data-view="budget"]');
    await waitFor(ui, '[data-view="reconcile"]');
    await ui.click('[data-view="reconcile"]');
    await waitFor(ui, ".reconcile-list");
    assert.equal(ui.$('[data-action="read-bank-screens"]'), null);
  } finally {
    ui.close();
  }
});

// "Probablemente te falta esto": in Cuadrar con tu banco, a Nu expense never recorded is
// offered when the bank holds less than the app expects, and one tap opens its form.
test("Cuadrar con tu banco offers the unrecorded Nu expense that explains a shortfall", async () => {
  const purchase = nuNotification("Compraste $45.000 con tu tarjeta débito en TIENDA D1.", 1);
  const native = fakeCapacitor({ bank: { enabled: true, permission: true, pending: [purchase] } });
  const savedState = returningUserState({ bankChecks: { free: { amount: 1_455_000, at: dateDaysAgo(0) } } });
  const ui = await bootApp({ savedState, beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-view="budget"]');
    await ui.click('[data-view="budget"]');
    await waitFor(ui, '[data-view="reconcile"]');
    await ui.click('[data-view="reconcile"]');
    await waitFor(ui, ".reconcile-missing");
    assert.match(ui.text(), /Probablemente te falta esto/);
    assert.match(ui.text(), /Tienda D1/i);
    await ui.click('.reconcile-missing [data-action="register-bank-suggestion"]');
    assert.equal(ui.$("#transaction-form").elements.namedItem("amount").value.replace(/\D/g, ""), "45000");
  } finally {
    ui.close();
  }
});


// "Tu semana": planned for the coming Sunday at 7 p.m., and its notification opens the sheet.
test("the weekly summary is planned for Sunday evening and its notification opens Tu semana", async () => {
  let log;
  const ui = await bootApp({
    savedState: returningUserState({ transactions: [{ id: "a", date: todayKey(), amount: 12_000, merchant: "Tienda", category: "free" }] }),
    beforeBoot: (window) => {
      log = fakeNotifications(window);
    }
  });
  try {
    await waitFor(ui, '[data-action="open-expense"]');
    for (let i = 0; i < 20 && !log.weekly; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const [weekly] = log.weekly.at(-1);
    const at = new Date(weekly.schedule.at);
    assert.equal(at.getDay(), 0, "a Sunday");
    assert.equal(at.getHours(), 19);
    assert.equal(weekly.extra.route, "resumen-semana");
    for (const callback of log.listeners.localNotificationActionPerformed || []) {
      callback({ notification: { extra: { route: "resumen-semana" } } });
    }
    await settle(ui.window);
    assert.ok(ui.$(".weekly-sheet"), "the notification opens Tu semana");
    assert.match(ui.text(), /Tu semana/);
    assert.match(ui.text(), /12.000 en 1 movimiento/);
    assert.match(ui.text(), /1 de 7/);
    await ui.click('[data-action="weekly-to-reconcile"]');
    assert.ok(ui.$(".reconcile-view"), "Cuadrar mis cajitas goes to Cuadrar con tu banco");
  } finally {
    ui.close();
  }
});

test("the full history is saved to the phone's Documents, not only handed to the share sheet", async () => {
  const native = fakeCapacitor();
  const savedState = returningUserState({
    transactions: [
      { id: "now", date: todayKey(), amount: 25_000, merchant: "Terpel", category: "", labeled: false, source: "cash" },
      { id: "old", date: dateDaysAgo(70), amount: 60_000, merchant: "Rappi", category: "", labeled: false, source: "account" }
    ]
  });
  const ui = await bootApp({ savedState, beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-view="budget"]');
    await ui.click('[data-view="budget"]');
    await waitFor(ui, '[data-view="periodClose"]');
    await ui.click('[data-view="periodClose"]');
    await ui.click('[data-action="save-history-export"]');
    await settle(ui.window);
    const [file] = native.calls.files;
    assert.equal(file.directory, "DOCUMENTS");
    assert.equal(file.path, `Finanzas Conductuales/mi-historial-${todayKey()}.md`);
    assert.equal(file.recursive, true);
    assert.match(file.data, /^# Mis finanzas: historial completo/);
    assert.match(file.data, /Terpel/);
    assert.match(file.data, /Rappi/, "an older period is included");
    assert.equal(native.calls.shares.length, 0, "kept, not shared");
  } finally {
    ui.close();
  }
});

// Registro por voz: what was said fills Registrar gasto (or Dinero extra when money came
// in), and nothing is saved until the user confirms.
test("dictating an expense fills the form with the amount, the description and the category said", async () => {
  const native = fakeCapacitor({ voice: ["Gasté 20 mil en almuerzo en comida", "gasté 20 mil en almuerzo en Colombia"] });
  const savedState = returningUserState({ budgetJobs: [{ id: "food", name: "Comida", amount: 300_000, cadence: "monthly" }] });
  const ui = await bootApp({ savedState, beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="open-expense"]');
    await ui.click('[data-action="open-expense"]');
    assert.match(ui.text(), /Dictar/);
    await ui.click("[data-voice-expense]");
    await settle(ui.window);
    assert.equal(native.calls.voiceListens, 1);
    const form = ui.$("#transaction-form");
    assert.equal(form.elements.namedItem("amount").value.replace(/\D/g, ""), "20000");
    assert.equal(form.elements.namedItem("description").value, "Almuerzo");
    assert.equal(form.elements.namedItem("category").value, "food");
    assert.match(ui.text(), /Escuché: «Gasté 20 mil en almuerzo en comida»/);
    assert.equal(ui.saved().transactions.length, 0, "nothing is saved before confirming");

    form.requestSubmit();
    await settle(ui.window);
    const [saved] = ui.saved().transactions;
    assert.equal(saved.amount, 20_000);
    assert.equal(saved.category, "food");
  } finally {
    ui.close();
  }
});

test("dictating money that came in opens Dinero extra filled in", async () => {
  const native = fakeCapacitor({ voice: ["Me pagaron 200 mil por el diseño del logo"] });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="open-expense"]');
    await ui.click('[data-action="open-expense"]');
    await ui.click("[data-voice-expense]");
    await settle(ui.window);
    assert.equal(ui.$("#transaction-form"), null, "the expense form closed");
    const form = ui.$("#extra-budget-form");
    assert.ok(form, "Dinero extra opened");
    assert.equal(form.elements.namedItem("amount").value.replace(/\D/g, ""), "200000");
    assert.equal(form.elements.namedItem("source").value, "Diseño del logo");
    assert.match(ui.text(), /Escuché: «Me pagaron 200 mil por el diseño del logo»/);
  } finally {
    ui.close();
  }
});

test("without speech recognition (a browser that has none), Registrar gasto has no Dictar button", async () => {
  const ui = await bootApp({ savedState: returningUserState() });
  try {
    await waitFor(ui, '[data-action="open-expense"]');
    await ui.click('[data-action="open-expense"]');
    assert.ok(ui.$("#transaction-form"));
    assert.equal(ui.$("[data-voice-expense]"), null);
  } finally {
    ui.close();
  }
});

test("dictating 'crea una cajita' opens Apartar dinero filled in, and 'cada mes' the recurring form", async () => {
  const native = fakeCapacitor({ voice: ["Crea una cajita de 50 mil para la Navidad"] });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="open-expense"]');
    await ui.click('[data-action="open-expense"]');
    await ui.click("[data-voice-expense]");
    await settle(ui.window);
    assert.equal(ui.$("#transaction-form"), null, "the expense form closed");
    const form = ui.$("#setaside-form");
    assert.ok(form, "Apartar dinero opened");
    assert.equal(form.elements.namedItem("name").value, "Navidad");
    assert.equal(form.elements.namedItem("amount").value.replace(/\D/g, ""), "50000");
    assert.match(ui.text(), /Escuché: «Crea una cajita de 50 mil para la Navidad»/);
    assert.equal(ui.saved().budgetJobs.some((job) => job.name === "Navidad"), false, "nothing created before confirming");
    form.requestSubmit();
    await settle(ui.window);
    assert.ok(ui.saved().budgetJobs.some((job) => job.name === "Navidad"), "confirming creates the cajita");
  } finally {
    ui.close();
  }
});

test("dictating a pocket 'al mes' opens the recurring category form with its frequency", async () => {
  const native = fakeCapacitor({ voice: ["quiero crear un bolsillo de 300 mil al mes para mercado"] });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="open-expense"]');
    await ui.click('[data-action="open-expense"]');
    await ui.click("[data-voice-expense]");
    await settle(ui.window);
    const form = ui.$("#budget-job-form");
    assert.ok(form, "the recurring category form opened");
    assert.equal(form.elements.namedItem("name").value, "Mercado");
    assert.equal(form.elements.namedItem("amount").value.replace(/\D/g, ""), "300000");
    assert.equal(form.elements.namedItem("cadence").value, "monthly");
  } finally {
    ui.close();
  }
});

test("dictating money that came in for a new pocket adds it, then opens Apartar dinero with it", async () => {
  const native = fakeCapacitor({ voice: ["me dieron 200 mil por el trabajo de diseño, hazme un bolsillo con eso"] });
  const ui = await bootApp({ savedState: returningUserState(), beforeBoot: native.install });
  try {
    await waitFor(ui, '[data-action="open-expense"]');
    await ui.click('[data-action="open-expense"]');
    await ui.click("[data-voice-expense]");
    await settle(ui.window);
    const extra = ui.$("#extra-budget-form");
    assert.ok(extra, "Dinero extra opened first");
    assert.match(ui.text(), /Después te abro Apartar dinero/);
    extra.requestSubmit(extra.querySelector('[value="all-free"]'));
    await settle(ui.window);
    const form = ui.$("#setaside-form");
    assert.ok(form, "then Apartar dinero");
    assert.equal(form.elements.namedItem("name").value, "Trabajo de diseño");
    assert.equal(form.elements.namedItem("amount").value.replace(/\D/g, ""), "200000");
  } finally {
    ui.close();
  }
});
