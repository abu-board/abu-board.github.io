import { evaluateCalculator, formatCalculatorResult } from "./calculator-math.js";

const KEYS = [
  ["sin", "sin("], ["cos", "cos("], ["tan", "tan("], ["ln", "ln("], ["log", "log("],
  ["sin⁻¹", "asin("], ["cos⁻¹", "acos("], ["tan⁻¹", "atan("], ["√", "sqrt("], ["x²", "^2"],
  ["π", "pi"], ["e", "e"], ["(", "("], [")", ")"], ["xʸ", "^"],
  ["7", "7"], ["8", "8"], ["9", "9"], ["÷", "/"], ["AC", "clear"],
  ["4", "4"], ["5", "5"], ["6", "6"], ["×", "*"], ["⌫", "backspace"],
  ["1", "1"], ["2", "2"], ["3", "3"], ["−", "-"], ["1/x", "inverse"],
  ["0", "0"], [".", "."], ["EXP", "E"], ["+", "+"], ["=", "equals"],
];

export function installCalculator({ trigger, panel, onChange = null }) {
  if (!trigger || !panel) return;
  let angleMode = "DEG";
  let memory = 0;
  let answer = 0;
  let hasAnswer = false;
  let engineering = false;
  const input = panel.querySelector("#calculatorExpression");
  input.maxLength = 1000;
  const result = panel.querySelector("#calculatorResult");
  const history = panel.querySelector("#calculatorHistory");
  const keys = panel.querySelector("#calculatorKeys");
  const hide = document.createElement("button");
  hide.type = "button";
  hide.className = "calculator-hide";
  hide.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="calculator-eye-slash" d="m3 3 18 18"/></svg>';
  hide.setAttribute("aria-label", "Скрыть калькулятор от остальных участников");
  hide.title = "Скрыть калькулятор от остальных участников";
  hide.setAttribute("aria-pressed", "false");
  panel.querySelector("#calculatorClose").before(hide);
  let privateMode = false;
  hide.addEventListener("click", () => {
    privateMode = !privateMode;
    hide.setAttribute("aria-pressed", String(privateMode));
    hide.title = privateMode ? "Виден только тебе. Нажми, чтобы показать участникам" : "Скрыть калькулятор от остальных участников";
    hide.setAttribute("aria-label", privateMode ? "Показать калькулятор остальным участникам" : "Скрыть калькулятор от остальных участников");
    if (privateMode) onChange?.({ open: false, expression: "", result: "0", angleMode: "DEG", memory: 0, answer: 0, hasAnswer: false, engineering: false, history: [] });
  });
  keys.innerHTML = KEYS.map(([label, action]) => `<button type="button" data-calc-key="${action}" class="${/[0-9]/.test(label) && label.length === 1 ? "number" : ""} ${action === "equals" ? "equals" : ""}">${label}</button>`).join("");

  trigger.addEventListener("click", () => {
    const opening = panel.classList.contains("hidden");
    panel.classList.toggle("hidden", !opening);
    trigger.setAttribute("aria-expanded", String(opening));
    if (opening) input.focus();
  });
  panel.querySelector("#calculatorClose").addEventListener("click", close);
  panel.querySelector("#calculatorAngle").addEventListener("click", (event) => {
    angleMode = angleMode === "DEG" ? "RAD" : "DEG";
    event.currentTarget.textContent = angleMode;
  });
  panel.querySelector("#calculatorEngineering").addEventListener("click", (event) => {
    engineering = !engineering;
    event.currentTarget.setAttribute("aria-pressed", String(engineering));
    if (hasAnswer) result.textContent = formatCalculatorResult(answer, engineering);
  });
  panel.querySelector("#calculatorCopy").addEventListener("click", async () => {
    if (!hasAnswer) return;
    try {
      await navigator.clipboard.writeText(result.textContent);
      result.title = "Результат скопирован";
    } catch (_) {
      input.value = result.textContent;
      input.select();
    }
  });
  panel.querySelectorAll("[data-calc-memory]").forEach((button) => button.addEventListener("click", () => {
    const action = button.dataset.calcMemory;
    if (action === "MC") memory = 0;
    else if (action === "MR") insert(`(${formatCalculatorResult(memory)})`);
    else {
      const value = currentValue();
      if (value === null) return;
      memory += action === "M+" ? value : -value;
    }
    panel.querySelector("#calculatorMemoryState").textContent = memory ? "M" : "";
    input.focus();
  }));
  keys.addEventListener("pointerdown", (event) => {
    if (event.target.closest("button")) event.preventDefault();
  });
  keys.addEventListener("click", (event) => {
    const action = event.target.closest("[data-calc-key]")?.dataset.calcKey;
    if (!action) return;
    if (action === "equals") calculate();
    else if (action === "clear") { input.value = ""; result.textContent = "0"; }
    else if (action === "backspace") backspace();
    else if (action === "inverse") { input.value = `1/(${input.value || (hasAnswer ? formatCalculatorResult(answer) : "1")})`; }
    else insert(action);
    input.focus();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); calculate(); }
    if (event.key === "Escape") close();
  });
  history.addEventListener("click", (event) => {
    const button = event.target.closest("[data-calc-result]");
    if (button) insert(button.dataset.calcResult);
  });
  bindDrag(panel);
  // Publish after the concrete button handler has updated the display.
  panel.addEventListener("click", () => publish());
  input.addEventListener("input", () => publish());
  input.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === "Escape") publish(); });
  trigger.addEventListener("click", () => publish());

  function publish() {
    if (privateMode) return;
    onChange?.({
      open: !panel.classList.contains("hidden"), expression: input.value.slice(0, 1000),
      result: result.textContent, angleMode, memory, answer, hasAnswer, engineering,
      history: [...history.children].map((item) => ({ text: item.textContent, value: item.dataset.calcResult })),
    });
  }

  return { apply(value) {
    if (!value || privateMode) return;
    panel.classList.toggle("hidden", !value.open);
    trigger.setAttribute("aria-expanded", String(Boolean(value.open)));
    input.value = value.expression;
    result.textContent = value.result;
    angleMode = value.angleMode;
    memory = value.memory;
    answer = value.answer;
    hasAnswer = value.hasAnswer;
    engineering = value.engineering;
    panel.querySelector("#calculatorAngle").textContent = angleMode;
    panel.querySelector("#calculatorEngineering").setAttribute("aria-pressed", String(engineering));
    panel.querySelector("#calculatorMemoryState").textContent = memory ? "M" : "";
    history.replaceChildren();
    for (const entry of value.history || []) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "calculator-history-item";
      item.textContent = entry.text;
      item.dataset.calcResult = entry.value;
      history.appendChild(item);
    }
  } };

  function close() {
    panel.classList.add("hidden");
    trigger.setAttribute("aria-expanded", "false");
  }

  function insert(value) {
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    input.value = input.value.slice(0, start) + value + input.value.slice(end);
    input.setSelectionRange(start + value.length, start + value.length);
    input.focus();
  }

  function backspace() {
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    if (start === end && start > 0) input.setRangeText("", start - 1, end, "end");
    else input.setRangeText("", start, end, "end");
  }

  function currentValue() {
    try { return input.value.trim() ? evaluateCalculator(input.value, { angleMode, ans: answer, memory }) : (hasAnswer ? answer : 0); }
    catch (error) { result.textContent = error.message; return null; }
  }

  function calculate() {
    if (!input.value.trim()) return;
    try {
      const expression = input.value;
      answer = evaluateCalculator(expression, { angleMode, ans: answer, memory });
      hasAnswer = true;
      const display = formatCalculatorResult(answer, engineering);
      result.textContent = display;
      const item = document.createElement("button");
      item.type = "button";
      item.dataset.calcResult = formatCalculatorResult(answer);
      item.className = "calculator-history-item";
      item.textContent = `${expression} = ${display}`;
      history.prepend(item);
      while (history.children.length > 8) history.lastElementChild.remove();
      input.value = formatCalculatorResult(answer);
      input.setSelectionRange(input.value.length, input.value.length);
    } catch (error) {
      result.textContent = error.message;
    }
  }
}

function bindDrag(panel) {
  const header = panel.querySelector(".calculator-header");
  let drag = null;
  header.addEventListener("pointerdown", (event) => {
    if (event.target.closest("button") || event.pointerType === "touch" && event.isPrimary === false) return;
    const rect = panel.getBoundingClientRect();
    drag = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    header.setPointerCapture(event.pointerId);
  });
  header.addEventListener("pointermove", (event) => {
    if (!drag) return;
    panel.style.right = "auto";
    panel.style.left = `${Math.max(8, Math.min(window.innerWidth - panel.offsetWidth - 8, event.clientX - drag.x))}px`;
    panel.style.top = `${Math.max(8, Math.min(window.innerHeight - panel.offsetHeight - 8, event.clientY - drag.y))}px`;
  });
  header.addEventListener("pointerup", () => { drag = null; });
  header.addEventListener("pointercancel", () => { drag = null; });
}
