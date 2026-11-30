"use strict";

const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
const steps = Array.from(document.querySelectorAll('[role="tabpanel"]'));
const back = document.querySelector("#back");
const next = document.querySelector("#next");
const timerButton = document.querySelector("#timer-toggle");
const timer = document.querySelector("#timer");
const timerStatus = document.querySelector("#timer-status");
const audio = document.querySelector("audio");
const completed = new Set();
let currentStep = 0;
let remaining = 60000;
let ticker;
let deadline;

// The active segment tracks the real button, including wrapped rows on phones.
const tabList = document.querySelector(".tabs");
const marker = document.createElement("span");
marker.className = "tab-marker";
marker.setAttribute("aria-hidden", "true");
tabList.prepend(marker);
const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
function moveMarker(animate) {
  const tab = tabs[currentStep];
  const nextBox = {
    transform: "translate(" + tab.offsetLeft + "px," + tab.offsetTop + "px)",
    width: tab.offsetWidth + "px",
    height: tab.offsetHeight + "px"
  };
  const previousBox = {transform:marker.style.transform, width:marker.style.width, height:marker.style.height};
  marker.getAnimations().forEach(animation => animation.cancel());
  Object.assign(marker.style, nextBox);
  if (animate && previousBox.width && !motion.matches) {
    marker.animate([previousBox, nextBox], {duration:180, easing:"cubic-bezier(.22,.75,.3,1)"});
  }
}
moveMarker(false);
tabList.classList.add("has-marker");
const tabSizeObserver = new ResizeObserver(() => moveMarker(false));
tabs.forEach(tab => tabSizeObserver.observe(tab));

function renderTime() {
  const seconds = Math.ceil(remaining / 1000);
  timer.value = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function stopTimer() {
  if (!ticker) return;
  clearInterval(ticker);
  ticker = undefined;
  remaining = Math.max(0, deadline - Date.now());
  renderTime();
  timerButton.textContent = remaining > 0 ? "Продолжить" : "Ещё раз";
  timerStatus.textContent = remaining > 0 ? "Таймер на паузе" : "Минута прошла";
}

timerButton.addEventListener("click", () => {
  if (ticker) return stopTimer();
  if (!remaining) remaining = 60000;
  deadline = Date.now() + remaining;
  renderTime();
  timerButton.textContent = "Пауза";
  timerStatus.textContent = "Таймер запущен";
  ticker = setInterval(() => {
    remaining = Math.max(0, deadline - Date.now());
    renderTime();
    if (!remaining) stopTimer();
  }, 200);
});

function showStep(index, focusTab = false) {
  if (index < 0 || index >= steps.length) return;
  stopTimer();
  audio.pause();
  currentStep = index;
  moveMarker(true);
  steps.forEach((step, position) => {
    const active = index === position;
    step.hidden = !active;
    tabs[position].setAttribute("aria-selected", String(active));
    tabs[position].tabIndex = active ? 0 : -1;
  });
  back.disabled = index === 0;
  document.querySelector("#position").textContent = (index + 1) + " / " + steps.length;
  next.textContent = index === steps.length - 1 ? "К началу ↺" : "Далее →";
  if (index === 4) {
    document.querySelector("#results").textContent = "Верных ответов: " + completed.size +
      " из 3. Попробуйте использовать в рассказе фразы I met a friend и we took a train.";
  }
  if (focusTab) tabs[index].focus();
}

tabs.forEach((tab, index) => {
  tab.addEventListener("click", () => showStep(index));
  tab.addEventListener("keydown", (event) => {
    let target;
    if (event.key === "ArrowRight") target = (index + 1) % tabs.length;
    if (event.key === "ArrowLeft") target = (index + tabs.length - 1) % tabs.length;
    if (event.key === "Home") target = 0;
    if (event.key === "End") target = tabs.length - 1;
    if (target === undefined) return;
    event.preventDefault();
    showStep(target, true);
  });
});
next.addEventListener("click", () => showStep((currentStep + 1) % steps.length));
back.addEventListener("click", () => showStep(currentStep - 1));

document.querySelectorAll(".answers").forEach((group) => {
  const options = Array.from(group.querySelectorAll("button"));
  options.forEach((button) => {
    button.setAttribute("aria-pressed", "false");
    button.addEventListener("click", () => {
      options.forEach(option => {
        option.classList.toggle("chosen", option === button);
        option.setAttribute("aria-pressed", String(option === button));
      });
      const right = button.textContent === group.dataset.answer;
      if (right) completed.add(group);
      else completed.delete(group);
      group.nextElementSibling.textContent = right ? group.dataset.right : group.dataset.retry;
    });
  });
});

const booking = document.querySelector("#booking");
const contact = booking.elements.contact;
const state = booking.querySelector(".form-state");
const send = booking.querySelector(".submit");
document.querySelectorAll("[data-plan]").forEach(link => {
  link.addEventListener("click", () => {
    if (booking.elements.plan.value !== link.dataset.plan) requestId = undefined;
    booking.elements.plan.value = link.dataset.plan;
    const note = document.querySelector("#plan-note");
    note.textContent = "Выбранный формат: " + link.dataset.plan;
    note.hidden = false;
  });
});
function addPhonePrefix() {
  const value = contact.value;
  const trimmed = value.trimStart();
  const firstDigit = trimmed.match(/^[\s(]*(\d)/)?.[1];
  if (!firstDigit || firstDigit === "8") return;

  const prefix = trimmed.startsWith("7") ? "+" : "+7 ";
  const start = contact.selectionStart;
  const end = contact.selectionEnd;
  const shift = prefix.length - (value.length - trimmed.length);
  contact.value = prefix + trimmed;
  if (start !== null && end !== null) {
    contact.setSelectionRange(Math.max(0, start + shift), Math.max(0, end + shift));
  }
}

contact.addEventListener("input", event => {
  contact.setCustomValidity("");
  if (event.isComposing) return;
  if (event.inputType?.startsWith("delete")) {
    if (contact.value === "+7 ") contact.value = "";
    return;
  }
  addPhonePrefix();
});
contact.addEventListener("change", addPhonePrefix);

let requestId;
booking.addEventListener("input", () => {
  requestId = undefined;
  state.textContent = "";
});
booking.addEventListener("submit", async event => {
  event.preventDefault();
  if (send.disabled) return;
  const payload = Object.fromEntries(new FormData(booking));
  const number = payload.contact.replace(/[\s()-]/g, "");
  if (!/^\+?\d{7,15}$/.test(number)) {
    contact.setCustomValidity("Введите номер телефона с кодом страны, например +7 999 123-45-67.");
    contact.reportValidity();
    return;
  }
  if (booking.hasAttribute("data-demo")) {
    state.textContent = "Форма заполнена верно. Тестовая заявка осталась в вашем браузере.";
    return;
  }
  send.disabled = true;
  state.textContent = "Отправляем заявку…";
  try {
    requestId ??= crypto.randomUUID();
    const response = await fetch(booking.action, {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({...payload, requestId}), signal:AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || "Не удалось сохранить заявку. Попробуйте немного позже.");
    }
    state.textContent = "Заявка принята. Методист позвонит, чтобы согласовать время урока.";
    booking.reset();
    document.querySelector("#plan-note").hidden = true;
    requestId = undefined;
  } catch (error) {
    state.textContent = error instanceof TypeError || error.name === "TimeoutError"
      ? "Нет ответа от сервера. Проверьте соединение и повторите отправку."
      : error.message;
  } finally {
    send.disabled = false;
  }
});
