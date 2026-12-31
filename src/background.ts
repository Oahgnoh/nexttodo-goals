import { createBackgroundSync } from "./background-sync";

let mounted = true;
const active = () => mounted && !document.hidden;
const sync = createBackgroundSync(nt, active);
const resume = () => { if (active()) void sync(); };

// The host doesn't deliver data to the background, nor changed for plugin
// writes. Reconcile on resume and at the documented one-minute cadence.
function mount() {
  mounted = true;
  const offContext = nt.on("context", resume);
  const timer = window.setInterval(() => { if (active()) void sync(false); }, 60_000);
  window.addEventListener("online", resume);
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("pagehide", () => {
    mounted = false;
    offContext();
    window.clearInterval(timer);
    window.removeEventListener("online", resume);
    document.removeEventListener("visibilitychange", resume);
  }, { once: true });
  resume();
}
mount();
window.addEventListener("pageshow", event => { if (event.persisted) mount(); });
