import { createBackgroundSync } from "./background-sync";

let mounted = true;
const active = () => mounted && !document.hidden;
let revision = 0;
const sync = createBackgroundSync(nt, active, () => revision);
const resume = () => { if (active()) void sync(); };

// The host doesn't deliver data to the background, nor changed for plugin
// writes. Reconcile on resume and at the documented one-minute cadence.
function mount() {
  mounted = true;
  const offContext = nt.on("context", resume);
  // Coalesce native bursts into the next existing pass. Scoped hosts don't
  // deliver these hints; startup and resume always recheck access directly.
  const invalidate = () => { revision++; };
  const offNative = [nt.on("changed", invalidate), nt.on("task.completed", invalidate),
    nt.on("task.updated", invalidate), nt.on("task.deleted", invalidate)];
  const timer = window.setInterval(() => { if (active()) void sync(false); }, 60_000);
  window.addEventListener("online", resume);
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("pagehide", () => {
    mounted = false;
    offContext();
    for (const off of offNative) off();
    window.clearInterval(timer);
    window.removeEventListener("online", resume);
    document.removeEventListener("visibilitychange", resume);
  }, { once: true });
  resume();
}
mount();
window.addEventListener("pageshow", event => { if (event.persisted) mount(); });
