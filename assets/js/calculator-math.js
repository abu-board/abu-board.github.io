const FUNCTIONS = new Set(["sin", "cos", "tan", "asin", "acos", "atan", "sqrt", "ln", "log", "abs", "exp"]);

export function evaluateCalculator(expression, { angleMode = "DEG", ans = 0, memory = 0 } = {}) {
  const tokens = tokenize(String(expression || ""));
  let position = 0;
  const peek = () => tokens[position];
  const take = () => tokens[position++];
  const expect = (value) => {
    if (take()?.value !== value) throw new Error("Проверь скобки и выражение");
  };

  function expressionValue() {
    let value = term();
    while (peek()?.value === "+" || peek()?.value === "-") {
      const operation = take().value;
      value = operation === "+" ? value + term() : value - term();
    }
    return value;
  }

  function term() {
    let value = unary();
    while (peek()?.value === "*" || peek()?.value === "/") {
      const operation = take().value;
      const right = unary();
      value = operation === "*" ? value * right : value / right;
    }
    return value;
  }

  function unary() {
    if (peek()?.value === "+") { take(); return unary(); }
    if (peek()?.value === "-") { take(); return -unary(); }
    return power();
  }

  function power() {
    let value = postfix();
    if (peek()?.value === "^") { take(); value **= unary(); }
    return value;
  }

  function postfix() {
    let value = primary();
    while (peek()?.value === "!") { take(); value = factorial(value); }
    return value;
  }

  function primary() {
    const token = take();
    if (!token) throw new Error("Введите выражение");
    if (token.type === "number") return Number(token.value);
    if (token.value === "(") {
      const value = expressionValue();
      expect(")");
      return value;
    }
    if (token.type === "name") {
      if (token.value === "pi") return Math.PI;
      if (token.value === "e") return Math.E;
      if (token.value === "Ans") return Number(ans);
      if (token.value === "M") return Number(memory);
      if (!FUNCTIONS.has(token.value)) throw new Error("Неизвестная функция");
      expect("(");
      const argument = expressionValue();
      expect(")");
      return applyFunction(token.value, argument, angleMode);
    }
    throw new Error("Проверь выражение");
  }

  const result = expressionValue();
  if (position !== tokens.length) throw new Error("Проверь выражение");
  if (!Number.isFinite(result)) throw new Error("Результат вне допустимого диапазона");
  return Object.is(result, -0) ? 0 : result;
}

export function formatCalculatorResult(value, engineering = false) {
  if (!Number.isFinite(value)) throw new Error("Результат вне допустимого диапазона");
  if (value === 0) return "0";
  if (engineering) {
    const exponent = Math.floor(Math.log10(Math.abs(value)) / 3) * 3;
    return `${Number((value / 10 ** exponent).toPrecision(10))}E${exponent}`;
  }
  return String(Number(value.toPrecision(12)));
}

function tokenize(expression) {
  const raw = [];
  const source = expression.replaceAll("×", "*").replaceAll("÷", "/").replaceAll("π", "pi").replaceAll("−", "-");
  let index = 0;
  while (index < source.length) {
    if (/\s/.test(source[index])) { index++; continue; }
    const rest = source.slice(index);
    const number = rest.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/);
    if (number) {
      raw.push({ type: "number", value: number[0] });
      index += number[0].length;
      continue;
    }
    const name = rest.match(/^[A-Za-z]+/);
    if (name) {
      raw.push({ type: "name", value: name[0] });
      index += name[0].length;
      continue;
    }
    if ("+-*/^!()".includes(source[index])) {
      raw.push({ type: "operator", value: source[index++] });
      continue;
    }
    throw new Error("Недопустимый символ в выражении");
  }
  const tokens = [];
  for (const token of raw) {
    const before = tokens.at(-1);
    const leftValue = before && (before.type === "number" || before.value === ")" || before.value === "!" || ["pi", "e", "Ans", "M"].includes(before.value));
    const rightValue = token.type === "number" || token.value === "(" || token.type === "name";
    if (leftValue && rightValue) tokens.push({ type: "operator", value: "*" });
    tokens.push(token);
  }
  return tokens;
}

function applyFunction(name, value, angleMode) {
  const radians = angleMode === "DEG" ? value * Math.PI / 180 : value;
  const degrees = (result) => angleMode === "DEG" ? result * 180 / Math.PI : result;
  if (name === "sin") return Math.sin(radians);
  if (name === "cos") return Math.cos(radians);
  if (name === "tan") return Math.tan(radians);
  if (name === "asin") return degrees(Math.asin(value));
  if (name === "acos") return degrees(Math.acos(value));
  if (name === "atan") return degrees(Math.atan(value));
  if (name === "sqrt") return Math.sqrt(value);
  if (name === "ln") return Math.log(value);
  if (name === "log") return Math.log10(value);
  if (name === "abs") return Math.abs(value);
  return Math.exp(value);
}

function factorial(value) {
  if (!Number.isInteger(value) || value < 0 || value > 170) throw new Error("Факториал: целое число от 0 до 170");
  let result = 1;
  for (let number = 2; number <= value; number++) result *= number;
  return result;
}
