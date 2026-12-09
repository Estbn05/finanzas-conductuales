// Registro por voz: phrases as a speech recognizer writes them, read into form fields.
import assert from "node:assert/strict";
import test from "node:test";
import { bestVoiceEntry, parseVoiceEntry } from "../voice-expense.js";

const categories = [
  { value: "free", label: "Libre" },
  { value: "food", label: "Comida" },
  { value: "daily", label: "Gastos diarios" },
  { value: "gifts", label: "Regalos" },
  { value: "fuel", label: "Gasolina" }
];

test("an expense said the usual way: amount, what it was and its category", () => {
  const entry = parseVoiceEntry("Gasté 20 mil en almuerzo en comida", { categories });
  assert.equal(entry.kind, "expense");
  assert.equal(entry.amount, 20_000);
  assert.equal(entry.category, "food");
  assert.equal(entry.description, "Almuerzo");
  assert.equal(entry.source, null);
  assert.equal(entry.daysAgo, 0);
});

test("amounts are read however the recognizer writes them", () => {
  const amount = (text) => parseVoiceEntry(text, { categories }).amount;
  assert.equal(amount("$20.000 de almuerzo"), 20_000);
  assert.equal(amount("20,000 pesos de almuerzo"), 20_000);
  assert.equal(amount("20000 almuerzo"), 20_000);
  assert.equal(amount("20mil almuerzo"), 20_000);
  assert.equal(amount("15 mil 500 en el bus"), 15_500);
  assert.equal(amount("veinticinco mil quinientos de gasolina"), 25_500);
  assert.equal(amount("cuarenta y cinco mil en mercado"), 45_000);
  assert.equal(amount("ciento veinte mil en ropa"), 120_000);
  assert.equal(amount("mil quinientos de un tinto"), 1_500);
  assert.equal(amount("un millón y medio del arriendo"), 1_500_000);
  assert.equal(amount("medio millón de la moto"), 500_000);
  assert.equal(amount("1,5 millones del arriendo"), 1_500_000);
  assert.equal(amount("dos millones quinientos mil del carro"), 2_500_000);
  assert.equal(amount("30 lucas en el bar"), 30_000);
  assert.equal(amount("almuerzo"), 0);
});

test("the largest number is the amount, so a count in the phrase is not taken for it", () => {
  const entry = parseVoiceEntry("compré 2 empanadas por 5 mil", { categories });
  assert.equal(entry.amount, 5_000);
  assert.equal(entry.description, "2 empanadas");
});

test("the longest category name wins, singular or plural, after 'bolsillo' or 'categoría'", () => {
  assert.equal(parseVoiceEntry("pon 12 mil de pan en el bolsillo gastos diarios", { categories }).category, "daily");
  assert.equal(parseVoiceEntry("80 mil de un regalo en la categoría regalos", { categories }).description, "Regalo");
  assert.equal(parseVoiceEntry("50 mil en regalo para mi mamá", { categories }).category, "gifts");
  assert.equal(parseVoiceEntry("8 mil de un tinto", { categories }).category, null);
});

test("how it was paid and which day", () => {
  const cash = parseVoiceEntry("ayer gasté 9 mil en efectivo en empanadas", { categories });
  assert.equal(cash.source, "cash");
  assert.equal(cash.daysAgo, 1);
  assert.equal(cash.description, "Empanadas");
  assert.equal(parseVoiceEntry("120 mil con la tarjeta de crédito en gasolina", { categories }).source, "credit");
  assert.equal(parseVoiceEntry("antier pagué 40 mil por Nequi", { categories }).daysAgo, 2);
  assert.equal(parseVoiceEntry("antier pagué 40 mil por Nequi", { categories }).source, "account");
});

test("names with digits stay whole and an 'once' that is not a number stays in the text", () => {
  const entry = parseVoiceEntry("me gasté 15.500 en el D1", { categories });
  assert.equal(entry.amount, 15_500);
  assert.equal(entry.description, "D1");
  assert.equal(parseVoiceEntry("8 mil para las onces", { categories }).description, "Onces");
});

test("money that came in is Dinero extra, with where it came from", () => {
  const paid = parseVoiceEntry("Me pagaron 200 mil por el diseño del logo", { categories });
  assert.equal(paid.kind, "income");
  assert.equal(paid.amount, 200_000);
  assert.equal(paid.description, "Diseño del logo");
  assert.equal(paid.category, null);
  const cash = parseVoiceEntry("recibí 50 mil en efectivo de mi tía", { categories });
  assert.equal(cash.kind, "income");
  assert.equal(cash.source, "cash");
  assert.equal(cash.description, "Mi tía");
});

test("of several transcriptions, the first one with an amount is used", () => {
  const entry = bestVoiceEntry(["gasté veinte en almuerzo", "gasté 20 mil en almuerzo"], { categories });
  assert.equal(entry.amount, 20);
  assert.equal(bestVoiceEntry(["almuerzo comida", "20 mil almuerzo"], { categories }).amount, 20_000);
  assert.equal(bestVoiceEntry([], { categories }), null);
});

test("asking to register an expense: the request itself is not the description", () => {
  const entry = parseVoiceEntry("Quiero registrar un gasto de 10.000", { categories });
  assert.equal(entry.kind, "expense");
  assert.equal(entry.amount, 10_000);
  assert.equal(entry.description, "");
  const lunch = parseVoiceEntry("registra un gasto de 15 mil de almuerzo en comida por favor", { categories });
  assert.equal(lunch.description, "Almuerzo");
  assert.equal(lunch.category, "food");
});

test("creating a cajita or setting money aside is a pocket, named by what it is for", () => {
  const gift = parseVoiceEntry("Crea una cajita de 10.000 para la Navidad", { categories });
  assert.equal(gift.kind, "setaside");
  assert.equal(gift.amount, 10_000);
  assert.equal(gift.name, "Navidad");
  const aside = parseVoiceEntry("aparta 50 mil para el viaje a Cartagena", { categories });
  assert.equal(aside.kind, "setaside");
  assert.equal(aside.name, "Viaje a Cartagena");
  // An existing category is topped up under its own name.
  const existing = parseVoiceEntry("hazme un bolsillo de regalos de 500 mil", { categories });
  assert.equal(existing.kind, "setaside");
  assert.equal(existing.name, "Regalos");
  assert.equal(existing.amount, 500_000);
  // Without a name, the form asks for it.
  assert.equal(parseVoiceEntry("crea una cajita de 10.000", { categories }).name, "");
});

test("a pocket said with 'cada mes' or 'semanal' is a category reserved every period", () => {
  const market = parseVoiceEntry("quiero crear un bolsillo de 300 mil al mes para mercado", { categories });
  assert.equal(market.kind, "category");
  assert.equal(market.cadence, "monthly");
  assert.equal(market.name, "Mercado");
  assert.equal(market.amount, 300_000);
  assert.equal(parseVoiceEntry("crea una categoría de transporte de 60 mil semanal", { categories }).cadence, "weekly");
  assert.equal(parseVoiceEntry("aparta 100 mil cada quincena para el arriendo", { categories }).cadence, "biweekly");
});

test("a pocket word far from the verb still names where an expense goes", () => {
  const entry = parseVoiceEntry("agrega 12 mil de pan al bolsillo gastos diarios", { categories });
  assert.equal(entry.kind, "expense");
  assert.equal(entry.category, "daily");
  assert.equal(entry.description, "Pan");
});

test("money that came in can also become a new pocket", () => {
  const entry = parseVoiceEntry("me dieron 200 mil por el trabajo de diseño, hazme un bolsillo con eso", { categories });
  assert.equal(entry.kind, "income");
  assert.equal(entry.setAsideAfter, true);
  assert.equal(entry.amount, 200_000);
  assert.equal(entry.description, "Trabajo de diseño");
  assert.equal(entry.name, "Trabajo de diseño");
  assert.equal(parseVoiceEntry("me pagaron 50 mil", { categories }).setAsideAfter, false);
});
