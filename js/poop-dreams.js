(function () {
  "use strict";

  // Session earnings are already rounded by the app. Sum integer cents so
  // old sessions, deleted sessions and repeated renders can't inflate progress.
  function progress(goal, sessions, hourly) {
    let cents = 0, count = 0;
    for (const s of sessions) {
      if (!Number.isFinite(s.endedAtMs) || s.endedAtMs < goal.start || !Number.isFinite(s.earnings) || s.earnings < 0) continue;
      cents += Math.round(s.earnings * 100);
      count++;
    }
    const earned = Math.min(cents, goal.target);
    const left = goal.target - earned;
    return {
      cents, earned, left, count,
      percent: Math.floor(earned * 100 / goal.target),
      minutes: hourly > 0 ? Math.ceil(left * 60 / (hourly * 100)) : null,
      sessionsLeft: cents ? Math.ceil(left * count / cents) : null
    };
  }

  function priceCents(raw, decimals) {
    const value = raw.trim();
    if (!/^(?:\d{1,9}(?:[.,]\d{1,2})?|[.,]\d{1,2})$/.test(value)) return 0;
    const [whole, fraction = ""] = value.split(/[.,]/);
    if (fraction.length > decimals) return 0;
    return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  }

  function eligibleOffer(list, category, currency, item = "") {
    if (!Array.isArray(list)) return;
    return list.find(o => {
      if (!o || o.enabled !== true || o.category !== category || o.currency !== currency ||
          !/^[a-z0-9_-]{1,40}$/.test(o.id || "") || typeof o.merchant !== "string" ||
          !o.merchant.trim() || (o.expiresAt != null && !(Date.parse(o.expiresAt) > Date.now()))) return false;
      if (o.percentOff !== undefined && !(Number.isFinite(o.percentOff) && o.percentOff > 0 && o.percentOff <= 100)) return false;
      if (o.itemNames !== undefined) {
        const match = name => typeof name === "string" && name.trim() &&
          name.trim().toLowerCase() === item.trim().toLowerCase();
        if (!Array.isArray(o.itemNames) || !o.itemNames.some(match)) return false;
      }
      if (o.code != null && (typeof o.code !== "string" || o.code === "REPLACE_ME")) return false;
      if (!o.url) return !!o.code?.trim();
      if (typeof o.url !== "string" || o.url.includes("REPLACE_ME")) return false;
      try {
        const u = new URL(o.url);
        return u.protocol === "https:" && !u.username && !u.password && !u.hostname.endsWith(".invalid");
      } catch (_) { return false; }
    });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { progress, priceCents, eligibleOffer };
    return;
  }

  function element(tag, css, label) {
    const el = document.createElement(tag);
    el.className = css;
    if (label != null) el.textContent = label;
    return el;
  }

  function button(css, label, action) {
    const el = element("button", css, label);
    el.type = "button";
    el.addEventListener("click", action);
    return el;
  }

  function mount({key, guestKey, sessions, hourly, currency, track}) {
    const byId = id => document.getElementById("dream" + id);
    const guest = key === guestKey;
    const timer = byId("Timer");
    const stats = byId(guest ? "GuestStats" : "Stats");
    const result = byId(guest ? "GuestResult" : "Rating");
    const dialog = byId("Dialog");
    const form = byId("Form");
    const name = byId("Name"), price = byId("Price"), category = byId("Category");
    const error = byId("Error"), remove = form.querySelector(".dream-remove");
    const suffix = "_purchase_goal_v1";
    const storageKey = key + suffix;
    const cash = cents => {
      // Some display currencies hide fractional units. Avoid showing the full
      // target as earned while a fraction of a unit still remains.
      if (!currency.info().decimals && cents % 100) {
        return currency.info().symbol + (cents / 100).toLocaleString("en-US", {maximumFractionDigits: 2});
      }
      return currency.format(cents / 100);
    };
    const log = (event, offer) => track("dream_" + event, offer ? { offer_id: offer.id } : {});
    let create = false, opener, completedSession;

    function read(id) {
      try {
        const data = JSON.parse(localStorage.getItem(id));
        if (typeof data?.name === "string" && data.name.trim() && data.name.length <= 60 &&
            Number.isSafeInteger(data.target) && data.target > 0 && data.target < 1e11 &&
            Number.isSafeInteger(data.start) && data.start > 0 &&
            Array.from(category.options).some(opt => opt.value === data.category)) return data;
      } catch (_) { /* Bad storage should not stop the timer. */ }
      return null;
    }
    let goal = read(storageKey);

    function importGuest(imported) {
      if (guest || goal) return;
      const candidate = read(guestKey + suffix);
      if (!candidate || !imported.some(s => s.endedAtMs >= candidate.start)) return;
      try {
        localStorage.setItem(storageKey, JSON.stringify(candidate));
        localStorage.removeItem(guestKey + suffix);
        goal = candidate;
        render();
      } catch (_) { /* Keep the guest goal if storage is unavailable. */ }
    }

    function edit(event, help = false, fresh = false) {
      create = !goal || fresh;
      opener = event.currentTarget.closest(".dream-stats, .dream-timer");
      name.value = create ? "" : goal.name;
      price.value = create ? "" : String(goal.target / 100);
      category.value = create ? "other" : goal.category;
      byId("Currency").textContent = currency.get();
      price.placeholder = currency.info().decimals ? "149.99" : "150";
      byId("Help").open = help;
      byId("Note").textContent = (fresh ? "This replaces your completed goal and starts at zero." :
        create ? "Your next session starts the count." : "Edits keep your progress.") + " Saved in this browser only.";
      byId("Save").textContent = create ? "Set Purchase Goal" : "Save Changes";
      remove.hidden = create;
      error.textContent = "";
      dialog.showModal();
      dialog.scrollTop = 0;
      if (help) byId("Help").querySelector("summary").focus();
      log("open");
    }

    function save(next) {
      try {
        if (next) localStorage.setItem(storageKey, JSON.stringify(next));
        else localStorage.removeItem(storageKey);
      } catch (_) {
        error.textContent = "Couldn’t save your changes. Check browser storage and try again.";
        return;
      }
      goal = next;
      completedSession = null;
      dialog.close();
      render();
      opener.querySelector("button")?.focus({preventScroll: true});
      log(!next ? "removed" : create ? "created" : "edited");
    }

    form.addEventListener("submit", e => {
      e.preventDefault();
      const target = priceCents(price.value, currency.info().decimals);
      if (!name.value.trim() || !target) {
        error.textContent = !name.value.trim() ? "Enter an item name." :
          currency.info().decimals ? "Enter a positive price like 149.99 without thousands separators." :
            "Enter a positive whole number.";
        (!name.value.trim() ? name : price).focus();
        return;
      }
      save({name: name.value.trim(), target, category: category.value, start: create ? Date.now() : goal.start});
    });
    remove.addEventListener("click", () => {
      if (window.confirm("Remove this goal? Your session log will stay intact.")) save(null);
    });
    form.querySelector(".dream-close").addEventListener("click", () => dialog.close());
    window.addEventListener("storage", e => {
      if (e.key === storageKey || e.key === null) {
        if (dialog.open) dialog.close();
        goal = read(storageKey);
        render();
      }
    });

    function addOffer(box) {
      const current = () => eligibleOffer(window.PPDreamOffers, goal.category, currency.get(), goal.name);
      const offer = current();
      if (!offer) return;
      const row = element("div", "dream-offer");
      if (offer.percentOff) {
        const item = offer.itemNames || offer.entireCategory === true ? goal.name : "eligible items";
        row.append(
          element("div", "dream-gift", "Here’s a little something from us for reaching your goal!"),
          element("strong", "dream-discount", offer.percentOff + "% off " + item),
          element("div", "dream-merchant", "At " + offer.merchant)
        );
      }
      if (offer.url) {
        const a = element("a", "dream-action", "Shop " + offer.merchant + " ↗");
        a.href = offer.url;
        a.target = "_blank";
        a.rel = "sponsored noopener noreferrer";
        a.addEventListener("click", e => {
          if (offer !== current()) { e.preventDefault(); render(); return; }
          log("offer_click", offer);
        });
        row.append(a);
      } else if (!offer.percentOff) row.append(element("strong", "", offer.merchant));
      if (offer.code) {
        const copy = button("dream-action", "Copy code " + offer.code, async () => {
          if (offer !== current()) { render(); return; }
          try {
            await navigator.clipboard.writeText(offer.code);
            copy.textContent = "Copied! " + offer.code;
            log("code_copy", offer);
          } catch (_) {
            copy.textContent = "Code: " + offer.code;
          }
        });
        row.append(copy);
      }
      const method = offer.url && offer.code ? "link or code" : offer.url ? "link" : "code";
      row.append(element("small", "", "Poop Profit may earn a commission if you use this " + method + "."));
      box.append(row);
    }

    function meter(p) {
      const bar = element("progress", "dream-bar");
      bar.max = goal.target;
      bar.value = p.earned;
      bar.setAttribute("aria-label", "Purchase goal progress");
      return bar;
    }

    function render() {
      timer.hidden = stats.hidden = false;
      result.hidden = !goal;
      for (const box of [timer, stats, result]) box.replaceChildren();
      const help = button("dream-info", "?", e => edit(e, true));
      help.setAttribute("aria-label", "How do Poop Dreams work?");
      const title = () => element("span", "dream-kicker", "Poop Dreams");
      const row = element("div", "dream-row");
      row.append(title(), help);
      if (!goal) {
        row.append(button("dream-action", "+ Set a Purchase Goal", e => edit(e)));
        timer.append(row);
        stats.append(title(), element("h3", "dream-item", "What are you pooping for?"),
          element("div", "dream-detail", "Pick a purchase and see how many paid breaks it takes."),
          button("dream-action", "+ Set a Purchase Goal", e => edit(e)));
        return;
      }
      const p = progress(goal, sessions(), hourly());
      const done = !p.left;
      const pct = done ? "Goal reached!" : p.percent + "%";
      const amount = cash(p.earned) + " of " + cash(goal.target);
      const manage = () => button("dream-action", "Edit", e => edit(e));
      const next = () => button("dream-action", "+ New goal", e => edit(e, false, true));
      row.append(element("strong", "dream-truncate", goal.name), done ? next() : manage());
      timer.append(row, meter(p), element("div", "dream-caption", amount + "  ·  " + pct));

      const heading = element("div", "dream-row");
      heading.append(title(), manage());
      if (done) heading.append(next());
      stats.append(heading, element("h3", "dream-item", goal.name));
      for (const box of [stats, result]) {
        const summary = element("div", "dream-summary");
        summary.append(element("strong", "", box === result ? goal.name : amount),
          element("b", "", pct));
        box.append(summary, meter(p));
      }
      const left = cash(p.left) + " left";
      result.append(element("div", "dream-caption", amount + (done ? "" : "  ·  " + left)));
      const since = new Date(goal.start).toLocaleDateString(undefined, {month:"short", day:"numeric", year:"numeric"});
      stats.append(element("div", "dream-caption", p.count + (p.count === 1 ? " session" : " sessions") + " since " + since));
      if (!done) {
        const estimates = element("div", "dream-estimates");
        function metric(label, value) {
          const item = element("div", "");
          item.append(element("small", "", label), element("strong", "", value));
          estimates.append(item);
        }
        metric("Still to go", cash(p.left));
        if (p.minutes != null) {
          const h = Math.floor(p.minutes / 60), m = p.minutes % 60;
          metric("Time left", [h && h.toLocaleString() + "h", m && m + "m"].filter(Boolean).join(" "));
        }
        if (p.sessionsLeft) metric("Poops left", p.sessionsLeft.toLocaleString());
        stats.append(estimates);
        if (p.minutes != null || p.sessionsLeft) {
          const basis = [p.minutes != null && "current wage", p.sessionsLeft && "average earnings per poop"];
          stats.append(element("div", "dream-basis", "Estimates use your " + basis.filter(Boolean).join(" and ") + "."));
        }
      }
      if (done) addOffer(stats);
      if (done && completedSession === sessions()[0]?.id) addOffer(result);
    }

    // Show a checkout prompt once on the result that crossed the target.
    // Keep the reward in Stats while the goal stays complete.
    function onStop(session) {
      if (!goal || session.endedAtMs < goal.start) return;
      const p = progress(goal, sessions(), hourly());
      if (p.left || p.cents - Math.round(session.earnings * 100) >= goal.target) return;
      completedSession = session.id;
      addOffer(result);
      log("completed");
    }
    return {render, importGuest, onStop};
  }
  window.PoopDreams = {mount};
})();
