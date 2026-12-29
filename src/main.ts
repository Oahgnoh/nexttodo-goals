import { watchAppearance, type Appearance } from "./host";
import "./style.css";

const copy = {
  zh: { title: "目标管理", message: "还没有目标", hint: "你的目标和进度会显示在这里。" },
  en: { title: "Goals", message: "No goals yet", hint: "Your goals and progress will appear here." },
};

const main = document.querySelector("main")!;
const message = main.querySelector("#message")!;
const hint = main.querySelector('[slot="sub"]')!;

function render({ language, layout, theme }: Appearance) {
  const text = copy[language];
  document.documentElement.lang = language;
  document.title = text.title;
  main.setAttribute("aria-label", text.title);
  main.dataset.layout = layout;
  main.dataset.theme = theme.base;
  main.style.colorScheme = theme.dark ? "dark" : "light";
  message.textContent = text.message;
  hint.textContent = text.hint;
}

let unsubscribe = watchAppearance(render);
window.addEventListener("pagehide", () => unsubscribe());
window.addEventListener("pageshow", (event) => {
  if (event.persisted) unsubscribe = watchAppearance(render);
});
