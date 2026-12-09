// Registro por voz: what the user said ("gasté 20 mil en almuerzo en Comida") turned into
// the fields of the expense form, or of Dinero extra when money came in ("me pagaron 200
// mil por el diseño"). Nothing is saved here: the form opens filled in, and the user
// checks it and confirms. Speech recognizers write amounts in many ways ("$20.000",
// "20,000", "20 mil", "veinte mil", "20 lucas"), so all of them are read.

const WORD_NUMBERS = {
  cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17,
  dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22,
  veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28,
  veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80,
  noventa: 90, cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300,
  cuatrocientos: 400, cuatrocientas: 400, quinientos: 500, quinientas: 500, seiscientos: 600,
  seiscientas: 600, setecientos: 700, setecientas: 700, ochocientos: 800, ochocientas: 800,
  novecientos: 900, novecientas: 900
};
// "lucas" is Colombian for thousands of pesos, "palos" for millions.
const THOUSAND = new Set(["mil", "k", "lucas", "luca", "luquitas"]);
const MILLION = new Set(["millon", "millones", "palo", "palos", "m"]);
const CURRENCY = new Set(["pesos", "peso", "cop", "mxn", "dolares"]);

const INCOME = /^(me (pagaron|pago|dieron|dio|entraron|entro|llegaron|llego|consignaron|consigno|transfirieron|cayeron|cayo|gire|giraron)|recibi|ingresaron|ingreso|entraron|entro|llegaron|llego|gane|cobre|vendi)$/;
const LEADING_VERBS = new Set([
  "gaste", "pague", "compre", "me", "gasto", "pago", "compra", "registra", "registrar", "anota", "anotar",
  "agrega", "agregar", "pon", "ponle", "poner", "mete", "fueron", "fue", "son", "eran", "un", "una", "de",
  "en", "por", "para", "el", "la", "los", "las", "y", "con", "que", "a", "al", "del", "hoy", "nuevo", "nueva"
]);
const EDGE_WORDS = new Set(["en", "de", "por", "para", "el", "la", "los", "las", "un", "una", "y", "con", "que", "a", "al", "del", "lo"]);
// "Crea una cajita de regalos de 500 mil", "aparta 50 mil para la Navidad": a pocket of
// money to set aside, not an expense. With "cada mes" or "semanal" it is a category that
// is reserved every period instead.
const CREATE_VERBS = new Set(["crea", "crear", "creame", "haz", "hazme", "hacer", "abre", "abreme", "abrir", "arma", "armame", "agrega", "agregame", "agregar", "monta", "montame"]);
const SETASIDE_VERBS = new Set(["aparta", "apartar", "apartame", "aparte", "guarda", "guardar", "guardame", "separa", "separar", "separame", "reserva", "reservar", "reservame", "ahorra", "ahorrar", "ahorrame"]);
const POCKET_WORDS = new Set(["cajita", "cajitas", "bolsillo", "bolsillos", "categoria", "categorias", "sobre", "apartado", "fondo"]);
const CADENCE_UNITS = { mes: "monthly", meses: "monthly", semana: "weekly", semanas: "weekly", quincena: "biweekly", quincenas: "biweekly" };
const CADENCE_WORDS = { mensual: "monthly", mensuales: "monthly", mensualmente: "monthly", semanal: "weekly", semanales: "weekly", semanalmente: "weekly", quincenal: "biweekly", quincenales: "biweekly" };
// Ways of asking that are not part of what the money is for.
const COMMAND_PHRASES = [
  ["por", "favor"], ["quiero"], ["quisiera"], ["necesito"], ["porfa"], ["puedes"], ["podrias"],
  ["registrar"], ["registra"], ["registrame"], ["anota"], ["anotame"], ["anotar"],
  ["un", "gasto", "de"], ["un", "gasto"], ["el", "gasto", "de"]
];
const POCKET_PHRASES = [["que", "se", "llame"], ["llamada"], ["llamado"], ["con", "esa", "plata"], ["con", "esa", "platica"], ["con", "ese", "dinero"], ["con", "eso"], ["nueva"], ["nuevo"]];
const CATEGORY_LEAD = new Set(["en", "de", "para", "a", "al", "la", "el", "categoria", "bolsillo", "cajita", "sobre"]);

export function normalizeWord(word) {
  return String(word || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/^[^a-z0-9$]+|[^a-z0-9]+$/g, "");
}

function tokenize(text) {
  // "20mil", "20k", "$20.000" → "20 mil", "20 k", "20.000". Names like "D1" stay whole.
  const spaced = String(text || "")
    .replace(/\$\s*/g, " ")
    .replace(/(\d)(mil|k|lucas|luquitas|millones|millón|millon)(?![a-záéíóú])/gi, "$1 $2");
  return spaced
    .split(/\s+/)
    .filter(Boolean)
    .map((raw) => ({ raw: raw.replace(/^[¿¡"«(]+|[?!".,;:»)]+$/g, ""), word: normalizeWord(raw) }))
    .filter((token) => token.word);
}

// A written number: "20.000" and "20,000" are thousands, "1,5" and "1.5" are decimals.
function digitValue(word) {
  if (/^\d{1,3}([.,]\d{3})+$/.test(word)) {
    return Number(word.replace(/[.,]/g, ""));
  }
  if (/^\d+([.,]\d{1,2})?$/.test(word)) {
    return Number(word.replace(",", "."));
  }
  return null;
}

function isNumberToken(word) {
  return digitValue(word) !== null || word in WORD_NUMBERS || word === "medio" || THOUSAND.has(word) || MILLION.has(word);
}

// Spans of consecutive number words, each with its value: "dos millones quinientos mil"
// is one span (2.500.000), and "y" only joins numbers ("cuarenta y cinco mil").
function numberSpans(tokens) {
  const spans = [];
  let i = 0;
  while (i < tokens.length) {
    const { word } = tokens[i];
    // A lone "m", "k" or "un" is a word, not an amount ("un almuerzo").
    const starts = digitValue(word) !== null || (word in WORD_NUMBERS && word !== "un" && word !== "una") || word === "medio" || word === "mil";
    if (!starts && !((word === "un" || word === "una") && tokens[i + 1] && (MILLION.has(tokens[i + 1].word) || tokens[i + 1].word === "mil"))) {
      i += 1;
      continue;
    }
    let end = i;
    while (end + 1 < tokens.length) {
      const next = tokens[end + 1].word;
      if (isNumberToken(next)) {
        end += 1;
      } else if (next === "y" && tokens[end + 2] && (tokens[end + 2].word in WORD_NUMBERS || tokens[end + 2].word === "medio")) {
        end += 1;
      } else {
        break;
      }
    }
    const words = tokens.slice(i, end + 1).map((token) => token.word);
    const value = spanValue(words);
    let last = end;
    if (tokens[last + 1] && CURRENCY.has(tokens[last + 1].word)) {
      last += 1;
    }
    if (value > 0) {
      spans.push({ start: i, end: last, value });
    }
    i = end + 1;
  }
  return spans;
}

function spanValue(words) {
  let total = 0;
  let current = 0;
  let lastScale = 0;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    const next = words[index + 1];
    if (word === "y") {
      continue;
    }
    if (MILLION.has(word)) {
      total += (current || 1) * 1_000_000;
      current = 0;
      lastScale = 1_000_000;
    } else if (THOUSAND.has(word)) {
      current = (current || 1) * 1000;
      lastScale = 1000;
    } else if (word === "medio") {
      // "medio millón" is half of what follows; "un millón y medio", half of what came before.
      if (next && (MILLION.has(next) || THOUSAND.has(next))) {
        current += 0.5;
      } else if (lastScale) {
        current += lastScale / 2;
      } else {
        current += 0.5;
      }
    } else if (word in WORD_NUMBERS) {
      current += WORD_NUMBERS[word];
    } else {
      const digits = digitValue(word);
      if (digits !== null) {
        current += digits;
      }
    }
  }
  return Math.round(total + current);
}

function sameWord(a, b) {
  return a === b || `${a}s` === b || a === `${b}s` || `${a}es` === b || a === `${b}es`;
}

// The category named in what was said, the longest name winning ("Gastos diarios" over
// "Gastos"), with the words that led to it ("en la categoría", "en el bolsillo").
function findCategory(tokens, categories, used) {
  let best = null;
  for (const category of categories) {
    const nameWords = String(category.label || "")
      .split(/\s+/)
      .map(normalizeWord)
      .filter(Boolean);
    if (!nameWords.length) {
      continue;
    }
    for (let start = 0; start + nameWords.length <= tokens.length; start += 1) {
      const span = tokens.slice(start, start + nameWords.length);
      if (span.some((token, offset) => used.has(start + offset) || !sameWord(token.word, nameWords[offset]))) {
        continue;
      }
      // Later mentions win ties: "almuerzo en comida" names the category last.
      if (!best || nameWords.length > best.length || (nameWords.length === best.length && start > best.start)) {
        best = { value: category.value, start, length: nameWords.length };
      }
    }
  }
  if (!best) {
    return null;
  }
  let lead = best.start;
  while (lead > 0 && !used.has(lead - 1) && CATEGORY_LEAD.has(tokens[lead - 1].word)) {
    lead -= 1;
  }
  return { value: best.value, from: lead, to: best.start + best.length - 1 };
}

// "en efectivo", "con la tarjeta", "de la cuenta" / "por Nequi".
function findSource(tokens, used) {
  const rules = [
    { value: "cash", words: ["efectivo", "cash", "billete", "billetes"] },
    { value: "credit", words: ["tarjeta", "credito"] },
    { value: "account", words: ["cuenta", "nequi", "daviplata", "nu", "transferencia", "debito", "bancolombia"] }
  ];
  for (let index = 0; index < tokens.length; index += 1) {
    if (used.has(index)) {
      continue;
    }
    const rule = rules.find((item) => item.words.includes(tokens[index].word));
    if (!rule) {
      continue;
    }
    let from = index;
    while (from > 0 && !used.has(from - 1) && ["en", "con", "de", "por", "la", "el", "mi", "a"].includes(tokens[from - 1].word)) {
      from -= 1;
    }
    let to = index;
    // "tarjeta de crédito", "tarjeta débito", "cuenta de ahorros".
    while (to + 1 < tokens.length && ["de", "credito", "debito", "ahorros", "nu"].includes(tokens[to + 1].word)) {
      to += 1;
    }
    if (to > index && tokens[to].word === "de") {
      to -= 1;
    }
    return { value: rule.value, from, to };
  }
  return null;
}

function trimEdges(words) {
  const list = [...words];
  while (list.length && EDGE_WORDS.has(normalizeWord(list[0]))) {
    list.shift();
  }
  while (list.length && EDGE_WORDS.has(normalizeWord(list.at(-1)))) {
    list.pop();
  }
  return list;
}

function capitalize(text) {
  return text ? text.charAt(0).toLocaleUpperCase("es") + text.slice(1) : "";
}

/**
 * What was said, as form fields:
 * { kind: "expense" | "income", amount, category, source, daysAgo, description, heard }.
 * amount is 0 when no amount was understood; category and source are null when not said.
 * categories: [{ value, label }] as the expense form offers them.
 */
export function parseVoiceEntry(text, { categories = [] } = {}) {
  const heard = String(text || "").trim();
  const tokens = tokenize(heard);
  const used = new Set();
  const mark = (from, to) => {
    for (let index = from; index <= to; index += 1) {
      used.add(index);
    }
  };

  let kind = "expense";
  for (let index = 0; index < tokens.length; index += 1) {
    const pair = `${tokens[index].word} ${tokens[index + 1]?.word || ""}`.trim();
    if (INCOME.test(pair) && tokens[index].word === "me") {
      kind = "income";
      mark(index, index + 1);
      break;
    }
    if (INCOME.test(tokens[index].word)) {
      kind = "income";
      mark(index, index);
      break;
    }
  }

  const markPhrases = (phrases) => {
    for (const phrase of phrases) {
      for (let start = 0; start + phrase.length <= tokens.length; start += 1) {
        if (phrase.every((word, offset) => !used.has(start + offset) && tokens[start + offset].word === word)) {
          mark(start, start + phrase.length - 1);
        }
      }
    }
  };
  const said = (set) => tokens.some((token, index) => !used.has(index) && set.has(token.word));
  // "Crea una cajita", "hazme un bolsillo": the pocket word right after the verb. Far from
  // it, a pocket word names where an expense goes ("agrega 12 mil de pan al bolsillo comida").
  const createSaid = tokens.some(
    (token, index) => !used.has(index) && CREATE_VERBS.has(token.word) && tokens.slice(index + 1, index + 4).some((next) => POCKET_WORDS.has(next.word))
  );
  const wantsPocket = createSaid || said(SETASIDE_VERBS);
  let cadence = null;
  if (wantsPocket) {
    tokens.forEach((token, index) => {
      if (cadence || used.has(index)) {
        return;
      }
      if (CADENCE_WORDS[token.word]) {
        cadence = CADENCE_WORDS[token.word];
        mark(index, index);
      } else if (CADENCE_UNITS[token.word] && ["cada", "al", "por", "la", "a"].includes(tokens[index - 1]?.word)) {
        cadence = CADENCE_UNITS[token.word];
        const from = tokens[index - 2]?.word === "a" && tokens[index - 1].word === "la" ? index - 2 : index - 1;
        mark(from, index);
      }
    });
    tokens.forEach((token, index) => {
      if (!used.has(index) && (CREATE_VERBS.has(token.word) || SETASIDE_VERBS.has(token.word) || POCKET_WORDS.has(token.word))) {
        mark(index, index);
      }
    });
    markPhrases(POCKET_PHRASES);
  }
  markPhrases(COMMAND_PHRASES);
  // Money that came in and should go to a pocket ("me pagaron 200 mil, hazme un bolsillo
  // con eso") stays income: it is added first, then set aside.
  const setAsideAfter = kind === "income" && wantsPocket;
  if (kind === "expense" && wantsPocket) {
    kind = cadence ? "category" : "setaside";
  }

  // The largest number said is the amount: "2 empanadas por 5 mil" costs 5.000.
  const spans = numberSpans(tokens).filter((span) => ![...Array(span.end - span.start + 1).keys()].some((offset) => used.has(span.start + offset)));
  const amountSpan = spans.reduce((best, span) => (!best || span.value > best.value ? span : best), null);
  if (amountSpan) {
    mark(amountSpan.start, amountSpan.end);
  }

  let daysAgo = 0;
  tokens.forEach((token, index) => {
    if (used.has(index)) {
      return;
    }
    if (token.word === "ayer") {
      daysAgo = Math.max(daysAgo, 1);
      mark(index, index);
    } else if (token.word === "antier" || token.word === "anteayer") {
      daysAgo = 2;
      mark(index, index);
    } else if (token.word === "hoy") {
      mark(index, index);
    }
  });

  const category = kind !== "income" ? findCategory(tokens, categories, used) : null;
  if (category) {
    mark(category.from, category.to);
  }
  const source = findSource(tokens, used);
  if (source) {
    mark(source.from, source.to);
  }

  let rest = tokens.map((token, index) => (used.has(index) ? null : token));
  // Leading verbs and fillers ("gasté", "me gasté", "pagué un") are not the description.
  let first = 0;
  while (first < rest.length && (rest[first] === null || LEADING_VERBS.has(rest[first].word))) {
    first += 1;
  }
  rest = rest.slice(first);
  // Removed pieces split the sentence: keep the longest stretch of what is left.
  const stretches = [];
  let currentStretch = [];
  for (const token of rest) {
    if (token === null) {
      if (currentStretch.length) {
        stretches.push(currentStretch);
      }
      currentStretch = [];
    } else {
      currentStretch.push(token.raw);
    }
  }
  if (currentStretch.length) {
    stretches.push(currentStretch);
  }
  const description = stretches
    .map(trimEdges)
    .filter((words) => words.length)
    .map((words) => words.join(" "))
    .join(", ");

  // The pocket is named after an existing category when one was said (topping it up).
  const categoryLabel = category ? String(categories.find((item) => item.value === category.value)?.label || "") : "";
  const pocketName = kind === "setaside" || kind === "category" || setAsideAfter ? categoryLabel || capitalize(description) : "";

  return {
    kind,
    amount: amountSpan ? amountSpan.value : 0,
    name: pocketName.slice(0, 32),
    cadence,
    setAsideAfter,
    category: category ? category.value : null,
    source: source ? source.value : null,
    daysAgo,
    description: capitalize(description).slice(0, 90),
    heard
  };
}

/** Of several transcriptions of the same speech, the first that has an amount. */
export function bestVoiceEntry(texts, options) {
  const parsed = (texts || []).filter(Boolean).map((text) => parseVoiceEntry(text, options));
  return parsed.find((entry) => entry.amount > 0) || parsed[0] || null;
}
