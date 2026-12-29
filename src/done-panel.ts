import { connect, ui } from "./host";
import "./review.css";

const main = document.querySelector("main")!;
const button = document.querySelector("button")!;
let opening = false;
// Keep the completed list lightweight. Read goals and user data only on open.
connect(main, ({ language }) => {
  document.title = language === "zh" ? "目标复盘" : "Goal review";
  button.querySelector("strong")!.textContent = document.title;
  button.querySelector("small")!.textContent = language === "zh" ? "按周、月、年回顾与导出" : "Weekly, monthly and yearly reviews & export";
});
button.onclick = async () => {
  if (opening) return;
  opening = true;
  try { await ui.dialog("review", { title: document.title }); }
  catch { await nt.ui.toast(nt.context.language === "zh" ? "无法打开复盘，请重试。" : "Could not open the review. Try again.").catch(() => {}); }
  finally { opening = false; button.focus({ preventScroll: true }); }
};
