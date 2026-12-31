// Dot Note's screens. Layout and words follow Figma "Dot Note · product design"; what a person may do
// follows the database (guest 1/2, member 3, manager or admin 4) and is only mirrored here.
import * as api from "./api.js";
import { createEditor, tickIcon } from "./editor.js";
import { changes, merge3, hasClash, join } from "./merge.js";

const CONFIG = window.DOTNOTE;
const narrow = matchMedia("(max-width: 760px)");
const root = document.getElementById("app");
const now = () => (CONFIG.now ? new Date(CONFIG.now) : new Date());

// ---- small DOM helpers: text goes in as text, never as HTML
function h(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k in n && k !== "list") n[k] = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat(Infinity).filter((c) => c != null && c !== false));
  return n;
}
const t = (cls, text, tag = "span") => h(tag, { class: cls }, text);
const SVG = "http://www.w3.org/2000/svg";
function shape(tag, attrs) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}
const ICONS = {
  find: "M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z M15.8 15.8 21 21",
  folder: "M3.5 7.5A2.5 2.5 0 0 1 6 5h3.4l2.2 2.5H18a2.5 2.5 0 0 1 2.5 2.5v6.5A2.5 2.5 0 0 1 18 19H6a2.5 2.5 0 0 1-2.5-2.5v-9Z",
  file: "M6 3.5h8L18.5 8v11a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5Z M13.5 3.8v4.7h4.7",
  clock: "M20.6 12a8.6 8.6 0 1 1-17.2 0 8.6 8.6 0 0 1 17.2 0Z M12 7v5.2l3.3 2",
  more: "M12 5.5v.01M12 12v.01M12 18.5v.01",
  menu: "M4 7h16M4 12h16M4 17h16",
  back: "M19 12H5m6 6-6-6 6-6",
};
function icon(name, size = 18) {
  const svg = shape("svg", { viewBox: "0 0 24 24", width: size, height: size, class: "ic", "aria-hidden": "true" });
  svg.append(shape("path", { d: ICONS[name] }));
  return svg;
}
function logo(size = 22) {
  const svg = shape("svg", { viewBox: "0 0 24 24", width: size, height: size, class: "logo", "aria-hidden": "true" });
  svg.append(shape("path", { d: "M5.5 4H13.5L18.5 9V20H5.5Z" }));
  for (const [cx, cy] of [[5.5, 4], [13.5, 4], [18.5, 20], [5.5, 20]]) svg.append(shape("circle", { cx, cy, r: 2.2 }));
  svg.append(shape("circle", { cx: 18.5, cy: 9, r: 2.8, class: "spot" }));
  return svg;
}
const button = (label, onclick, cls = "", extra = {}) => h("button", { class: "btn " + cls, type: "button", onclick, ...extra }, label);
const iconButton = (label, content, onclick, cls = "") => h("button", { class: "iconbtn " + cls, type: "button", "aria-label": label, title: label, onclick }, content);
const checkBox = (on) => { const b = h("span", { class: "box" + (on ? " on" : "") }); if (on) b.append(tickIcon()); return b; };

let toastTimer;
function toast(message) {
  document.querySelector(".toast")?.remove();
  document.body.append(h("div", { class: "toast", role: "status" }, message));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => document.querySelector(".toast")?.remove(), 4000);
}
const fail = (e) => {
  if (e.code === "signed-out" || e.status === 401) { data = null; render(); return; }
  toast(e.message || "Something went wrong.");
  console.error(e);
};

// ---- dates
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const two = (n) => String(n).padStart(2, "0");
const clock = (d) => `${two(d.getHours())}:${two(d.getMinutes())}`;
const daysAgo = (d) => Math.round((new Date(now()).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
const shortDay = (d) => `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}${d.getFullYear() === now().getFullYear() || d > now() ? "" : " " + d.getFullYear()}`;
const longDay = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
const when = (iso) => { const d = new Date(iso), n = daysAgo(d); return `${n === 0 ? "Today" : n === 1 ? "Yesterday" : shortDay(d)} ${clock(d)}`; };
const editedAt = (iso) => { const d = new Date(iso), n = daysAgo(d); return n === 0 ? clock(d) : n === 1 ? "yesterday" : shortDay(d); };
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ---- what the database gave us
let data = null;
let closed = new Set(JSON.parse(localStorage.getItem("dotnote.closed") ?? "null") ?? CONFIG.closed ?? []);
let filter = "";
let drawer = false;
const picked = new Set();

async function load() {
  const [nodes, dots, grants, people, proposals] = await Promise.all([
    api.get("nodes?select=id,parent_id,kind,name,created_at&deleted_at=is.null&order=created_at,name"),
    api.get("dots?select=node_id,head_rev,updated_by,updated_at"),
    api.get("grants?select=node_id,email,role,guest_can,expires_at&order=created_at,email"),
    api.get("people?select=id,email,name,is_admin"),
    api.get("proposals?select=id,node_id,base_rev,body,message,author,status,created_at&status=eq.open&order=created_at.desc,id.desc"),
  ]);
  data = {
    nodes: new Map(nodes.map((n) => [n.id, n])),
    dots: new Map(dots.map((d) => [d.node_id, d])),
    grants: grants.filter((g) => !g.expires_at || new Date(g.expires_at) > now()),
    people: new Map(people.map((p) => [p.id, p])),
    byEmail: new Map(people.map((p) => [p.email, p])),
    proposals,
  };
}

const myEmail = () => api.me()?.email?.toLowerCase() ?? "";
const isAdmin = () => !!data.people.get(api.me().id)?.is_admin;
const grantsOf = (id) => data.grants.filter((g) => g.node_id === id);
function level(id) {
  if (isAdmin()) return 4;
  const g = data.grants.find((x) => x.node_id === id && x.email === myEmail());
  return !g ? 0 : g.role === "manager" ? 4 : g.role === "member" ? 3 : g.guest_can === "suggest" ? 2 : 1;
}
const fromEmail = (email) => email.split("@")[0].split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
const nameOfEmail = (email) => data.byEmail.get(email)?.name || fromEmail(email);
const nameOfId = (id) => { const p = data.people.get(id); return p ? p.name || fromEmail(p.email) : id === api.me().id ? fromEmail(myEmail()) : "Someone"; };
const myName = () => nameOfId(api.me().id);
const baseInitials = (name) => { const w = name.trim().split(/\s+/); return (w.length > 1 ? w[0][0] + w[w.length - 1][0] : name.slice(0, 2)).toUpperCase(); };
function initials(name) {
  const everyone = new Set([...data.people.values()].map((p) => p.name || fromEmail(p.email)));
  for (const g of data.grants) everyone.add(nameOfEmail(g.email));
  const mine = baseInitials(name);
  return [...everyone].some((other) => other !== name && baseInitials(other) === mine) ? name.slice(0, 2).toUpperCase() : mine;
}
const avatar = (name) => h("span", { class: "avatar label", title: name }, initials(name));

const childrenOf = (parent) => [...data.nodes.values()].filter((n) => (n.parent_id ?? null) === parent && n.kind !== "file");
const pathOf = (id) => { const out = []; for (let n = data.nodes.get(id); n; n = data.nodes.get(n.parent_id)) out.unshift(n); return out; };
const dotsInOrder = (parent = null) => childrenOf(parent).flatMap((n) => (n.kind === "folder" ? dotsInOrder(n.id) : [n]));

// ---- routes: #/all, #/d/<id>, #/d/<id>/history/<rev>, #/d/<id>/suggestions/<proposal>
const route = () => { const [, a, id, sub, item] = location.hash.split("/"); return { a: a ?? "", id, sub: sub ?? "", item }; };
const go = (hash) => { drawer = false; if (location.hash === hash) render(); else location.hash = hash; };

// ---- the open dot: loading, saving, merging
let open = null;
const draftKey = (id) => "dotnote.draft." + id;
const fetchDot = async (id) => (await api.get(`dots?select=body,head_rev,updated_at&node_id=eq.${id}`))[0];

async function openDot(id) {
  if (open?.id === id) return open;
  const row = await fetchDot(id);
  if (!row) return null;
  const o = { id, rev: row.head_rev, base: row.body, body: row.body, updated: row.updated_at, mode: level(id) >= 2 ? "live" : "reading", status: "saved", editor: null, timer: 0, saving: null };
  let draft = null;
  try { draft = JSON.parse(localStorage.getItem(draftKey(id))); } catch { draft = null; }
  if (draft && level(id) >= 2 && draft.body !== row.body) {
    if (draft.rev === row.head_rev) o.body = draft.body;
    else {
      const parts = merge3(draft.base, row.body, draft.body);
      if (!hasClash(parts)) o.body = join(parts, () => []);
      else { o.rev = draft.rev; o.base = draft.base; o.body = draft.body; } // saving it will keep both
    }
  }
  open = o;
  if (o.body !== o.base) changed(o, o.body);
  return o;
}

function setStatus(o, status) {
  o.status = status;
  const slot = document.getElementById("status");
  if (slot && open === o) slot.replaceWith(statusSlot(o));
}

function changed(o, body) {
  o.body = body;
  if (body === o.base) { localStorage.removeItem(draftKey(o.id)); clearTimeout(o.timer); setStatus(o, "saved"); return; }
  localStorage.setItem(draftKey(o.id), JSON.stringify({ rev: o.rev, base: o.base, body }));
  clearTimeout(o.timer);
  if (level(o.id) >= 3) {
    o.timer = setTimeout(() => save(o), CONFIG.saveAfter ?? 5000);
    setStatus(o, "unsaved");
  } else setStatus(o, "suggestion");
}

function save(o, keepalive = false) {
  clearTimeout(o.timer);
  if (o.saving) return o.saving.then(() => save(o, keepalive));
  if (o.body === o.base || level(o.id) < 3) return Promise.resolve();
  const body = o.body;
  setStatus(o, "saving");
  o.saving = api.rpc("save_dot", { p_node: o.id, p_base_rev: o.rev, p_body: body, p_source: "web" }, keepalive)
    .then((rev) => {
      o.rev = rev; o.base = body; o.updated = now().toISOString();
      const row = data.dots.get(o.id);
      if (row) Object.assign(row, { head_rev: rev, updated_at: o.updated, updated_by: api.me().id });
      if (o.body === body) { localStorage.removeItem(draftKey(o.id)); setStatus(o, "saved"); }
      else changed(o, o.body);
    })
    .catch(async (e) => {
      if (e.code !== "PT409") { setStatus(o, "failed"); o.timer = setTimeout(() => save(o), 15000); if (e.code !== "offline") fail(e); return; }
      await resolve(o);
    })
    .catch(fail)
    .finally(() => { o.saving = null; });
  return o.saving;
}

// Someone saved first. Merge line by line; where both changed one line, keep both as a suggestion.
async function resolve(o) {
  const latest = await fetchDot(o.id);
  const parts = merge3(o.base, latest.body, o.body);
  if (!hasClash(parts)) {
    const merged = join(parts, () => []);
    o.rev = latest.head_rev; o.base = latest.body; o.body = merged;
    o.editor?.setDoc(merged);
    o.saving = null;
    return save(o);
  }
  const id = await api.rpc("propose", { p_node: o.id, p_base_rev: o.rev, p_body: o.body });
  o.rev = latest.head_rev; o.base = latest.body; o.body = latest.body;
  localStorage.removeItem(draftKey(o.id));
  o.editor?.setDoc(latest.body);
  setStatus(o, "saved");
  await load();
  toast("Someone changed the same line. Your text is kept as a suggestion.");
  if (level(o.id) >= 4) go(`#/d/${o.id}/suggestions/${id}`);
}

async function suggest(o) {
  await api.rpc("propose", { p_node: o.id, p_base_rev: o.rev, p_body: o.body });
  o.body = o.base;
  localStorage.removeItem(draftKey(o.id));
  o.editor?.setDoc(o.base);
  setStatus(o, "saved");
  toast("Sent to the manager.");
}

async function refreshOpen() {
  if (!data || !open || open.saving || open.body !== open.base) return;
  const o = open;
  const row = await fetchDot(o.id);
  if (row && row.head_rev !== o.rev && o.body === o.base) {
    o.rev = row.head_rev; o.base = o.body = row.body; o.updated = row.updated_at;
    o.editor?.setDoc(row.body);
  }
}

// ---- shared parts
function tree(parent = null, depth = 0) {
  const wanted = filter.trim().toLowerCase();
  const current = route().id;
  return childrenOf(parent).flatMap((n) => {
    const folder = n.kind === "folder";
    const inside = folder ? tree(n.id, depth + 1) : [];
    if (wanted && !(folder ? inside.length : n.name.toLowerCase().includes(wanted))) return [];
    const row = h("button", {
      class: "item" + (!folder && n.id === current ? " on" : ""), type: "button", style: `padding-left:${8 + depth * 16}px`,
      "aria-expanded": folder ? String(!closed.has(n.id)) : null,
      onclick: () => {
        if (!folder) return go("#/d/" + n.id);
        closed.has(n.id) ? closed.delete(n.id) : closed.add(n.id);
        localStorage.setItem("dotnote.closed", JSON.stringify([...closed]));
        document.querySelector(".tree-items").replaceChildren(...tree());
      },
    }, icon(folder ? "folder" : "file"), t("fill one", n.name));
    return [row, ...(folder && (wanted || !closed.has(n.id)) ? inside : [])];
  });
}

function rail() {
  return h("nav", { class: "rail", "aria-label": "Dots" },
    h("div", { class: "brand row" }, logo(), t("heading", "Dot Note")),
    h("label", { class: "find row" }, icon("find"), h("input", {
      type: "text", placeholder: "Find a dot", "aria-label": "Find a dot", value: filter,
      oninput: (e) => { filter = e.target.value; document.querySelector(".tree-items").replaceChildren(...tree()); },
    })),
    h("button", { class: "item" + (route().a === "all" ? " on" : ""), type: "button", onclick: () => go("#/all") }, icon("folder"), t("fill one", "All dots")),
    h("div", { class: "rail-label row label" }, "Shared with you"),
    h("div", { class: "tree tree-items" }, tree()),
    narrow.matches ? null : h("button", { class: "me row", type: "button", title: "Account", onclick: (e) => menu(e.currentTarget, [["Sign out", leave]]) },
      avatar(myName()), t("strong fill one", myName())));
}

const frame = (...main) => [narrow.matches ? null : rail(), h("main", { class: "main" }, ...main),
  narrow.matches && drawer ? h("div", { class: "drawer" }, h("div", { class: "scrim", onclick: () => { drawer = false; render(); } }), rail()) : null];

const menuButton = () => iconButton("Menu", icon("menu", 22), () => { drawer = true; render(); });

function menu(anchor, items) {
  document.querySelector(".menu")?.remove();
  const box = anchor.getBoundingClientRect();
  const panel = h("div", { class: "menu", role: "menu" }, items.filter(Boolean).map(([label, run]) =>
    h("button", { class: "item", type: "button", role: "menuitem", onclick: () => { panel.remove(); run(); } }, label)));
  document.body.append(panel);
  const p = panel.getBoundingClientRect();
  panel.style.left = Math.max(8, Math.min(box.right - p.width, innerWidth - p.width - 8)) + "px";
  panel.style.top = (box.bottom + p.height + 8 < innerHeight ? box.bottom + 4 : box.top - p.height - 4) + "px";
  setTimeout(() => addEventListener("pointerdown", function out(e) {
    if (panel.contains(e.target)) return;
    panel.remove();
    removeEventListener("pointerdown", out);
  }), 0);
}

async function leave() {
  if (open) await save(open);
  await api.signOut();
  data = null; open = null;
  history.replaceState(null, "", location.pathname);
  render();
}

// ---- dialogs
function dialog(label, build) {
  document.querySelector(".overlay")?.remove();
  const shut = () => { overlay.remove(); removeEventListener("keydown", key); };
  const key = (e) => { if (e.key === "Escape") shut(); };
  const card = h("div", { class: "dialog", role: "dialog", "aria-modal": "true", "aria-label": label });
  const overlay = h("div", { class: "overlay" + (narrow.matches ? " sheet" : "") }, h("div", { class: "scrim", onclick: shut }), card);
  build(card, shut);
  document.body.append(overlay);
  addEventListener("keydown", key);
}
const dialogHead = (title, sub, shut) => h("div", { class: "dialog-head row" },
  h("div", { class: "fill col" }, t("heading", title), t("meta muted", sub)), iconButton("Close", "×", shut, "x"));
const switcher = (items, on, pick, cls = "wide") => h("div", { class: "switch " + cls, role: "group" }, items.map(([value, label]) =>
  h("button", { type: "button", class: value === on ? "on" : "", "aria-pressed": String(value === on), onclick: () => pick(value) }, label)));

function addPeople(ids, role = "member") {
  const sub = ids.length === 1 && route().a === "d" ? data.nodes.get(ids[0]).name : `${plural(ids.length, "dot")} selected`;
  const later = new Date(now()); later.setDate(later.getDate() + 14);
  const form = { role, email: "", can: "suggest", until: `${later.getFullYear()}-${two(later.getMonth() + 1)}-${two(later.getDate())}` };
  dialog("Add people", (card, shut) => {
    const draw = () => {
      const label = form.role === "manager" ? "Set manager" : "Add " + form.role;
      const shown = t("body fill", longDay(new Date(form.until + "T12:00:00")));
      const submit = button(label, async () => {
        const email = form.email.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return toast("Type the person’s Google email.");
        submit.disabled = true;
        try {
          await api.rpc("set_person", {
            p_nodes: ids, p_email: email, p_role: form.role,
            p_guest_can: form.role === "guest" ? form.can : null,
            p_expires: form.role === "guest" ? new Date(form.until + "T23:59:59").toISOString() : null,
          });
          shut(); picked.clear(); await load(); render();
          toast(form.role === "manager" ? "Manager set." : "Added.");
        } catch (e) { submit.disabled = false; fail(e); }
      }, "primary");
      card.replaceChildren(
        dialogHead("Add people", sub, shut),
        switcher([["member", "Member"], ["guest", "Guest"], ["manager", "Manager"]], form.role, (v) => { form.role = v; draw(); }),
        h("label", { class: "group" }, t("meta muted", "Google email"), h("span", { class: "field" },
          h("input", { type: "email", value: form.email, autocomplete: "off", oninput: (e) => { form.email = e.target.value; } }))),
        ...(form.role === "guest" ? [
          h("div", { class: "group" }, t("meta muted", "Can"), switcher([["read", "Read"], ["suggest", "Suggest"]], form.can, (v) => { form.can = v; draw(); })),
          h("label", { class: "group" }, t("meta muted", "Until"), h("span", { class: "field" }, shown, h("input", {
            class: "date", type: "date", value: form.until, "aria-label": "Until", onclick: (e) => e.target.showPicker?.(),
            oninput: (e) => { if (e.target.value) { form.until = e.target.value; shown.textContent = longDay(new Date(form.until + "T12:00:00")); } },
          }))),
        ] : []),
        ...(form.role === "manager" ? [t("meta warn-text wrap", "The manager you replace stays on as a member.")] : []),
        h("div", { class: "actions" }, button("Cancel", shut, "cancel"), submit));
    };
    draw();
  });
}

function peopleOf(id) {
  const rank = { manager: 0, member: 1, guest: 2 };
  dialog("People", (card, shut) => {
    const draw = () => card.replaceChildren(
      dialogHead("People", data.nodes.get(id).name, shut),
      ...grantsOf(id).sort((a, b) => rank[a.role] - rank[b.role]).map((g) => {
        const name = nameOfEmail(g.email);
        const role = g.role === "guest" ? `Guest · ${g.guest_can} · until ${shortDay(new Date(g.expires_at))}` : g.role[0].toUpperCase() + g.role.slice(1);
        return h("div", { class: "person row", title: g.email }, avatar(name), h("div", { class: "fill col" }, t("strong one", name), t("meta muted one", role)),
          level(id) >= 4 && g.role !== "manager" ? h("button", { class: "remove", type: "button", onclick: async () => {
            try { await api.rpc("remove_person", { p_nodes: [id], p_email: g.email }); await load(); draw(); render(); } catch (e) { fail(e); }
          } }, "Remove") : null);
      }),
      ...(level(id) >= 4 ? [h("div", { class: "actions" }, button("Add people", () => { shut(); addPeople([id]); }, "primary"))] : []));
    draw();
  });
}

// ---- screen: a dot
function statusSlot(o) {
  if (o.status === "suggestion") return h("button", { id: "status", class: "btn short primary", type: "button", onclick: () => suggest(o).catch(fail) }, "Suggest");
  const words = { saved: "Saved", unsaved: "Not saved yet", saving: "Saving…", failed: "Not saved" }[o.status];
  if (narrow.matches) return t("", words);
  const slot = h("span", { id: "status", class: "saved row" }, h("i", { class: "pip" + (o.status === "saved" ? "" : " wait") }), t("meta", words));
  if (narrow.matches) slot.id = "status";
  return slot;
}

function setMode(o, mode) {
  o.mode = mode;
  o.editor.setMode(mode);
  document.getElementById("modes").replaceWith(modes(o));
}
function modes(o) {
  const all = [["reading", "Reading"], ["live", "Live Preview"], ["source", "Source"]];
  const node = switcher(level(o.id) >= 2 ? all : all.slice(0, 1), o.mode, (v) => setMode(o, v), narrow.matches ? "wide" : "");
  node.id = "modes";
  return node;
}

function openLink(href) {
  if (/^(https?:|mailto:)/i.test(href)) return window.open(href, "_blank", "noopener,noreferrer");
  if (!href.startsWith("wiki:")) return toast("That link points to a file that is not here.");
  const name = href.slice(5).split("#")[0].split("/").pop().replace(/\.md$/, "").trim().toLowerCase();
  const found = dotsInOrder().find((n) => n.name.toLowerCase() === name);
  if (found) go("#/d/" + found.id);
  else toast("That dot is not shared with you.");
}

function dotScreen(o) {
  const id = o.id, node = data.nodes.get(id), mine = level(id);
  const grants = grantsOf(id);
  const manager = grants.find((g) => g.role === "manager");
  const members = grants.filter((g) => g.role === "member"), guests = grants.filter((g) => g.role === "guest");
  const about = mine >= 3 ? [manager && "Manager " + nameOfEmail(manager.email), plural(members.length, "member"), guests.length && plural(guests.length, "guest")] : [];
  if (!narrow.matches || mine < 3) about.push("edited " + editedAt(o.updated));
  const faces = [manager, ...members].filter(Boolean).slice(0, 3).map((g) => nameOfEmail(g.email));
  const folder = pathOf(id).slice(0, -1).map((n) => n.name);
  const waiting = data.proposals.filter((p) => p.node_id === id).length;

  const history_ = mine >= 3 ? iconButton("History", icon("clock", 22), () => go(`#/d/${id}/history`)) : null;
  const more = iconButton("More", icon("more", 22), (e) => menu(e.currentTarget, [
    mine >= 3 && ["People", () => peopleOf(id)],
    mine >= 4 && [waiting ? `Suggestions · ${waiting}` : "Suggestions", () => go(`#/d/${id}/suggestions`)],
    ["Copy link", () => navigator.clipboard.writeText(location.href).then(() => toast("Link copied."), () => toast("Could not copy."))],
    narrow.matches && ["Sign out", leave],
  ]));

  const host = h("div", { class: "editor" });
  if (!o.editor) {
    o.editor = createEditor(host, {
      doc: o.body, mode: o.mode, canWrite: mine >= 2, checkable: mine >= 2, blink: CONFIG.blink,
      onChange: (body) => changed(o, body), onLink: openLink, onSave: () => save(o),
    });
  } else host.append(o.editor.view.dom);

  const page = h("div", { class: "page" }, h("article", { class: "reading" },
    h("h1", { class: "display wrap" }, node.name),
    h("p", { class: "meta docmeta" }, about.filter(Boolean).join("  ·  ")),
    h("div", { class: "hr" }), host));

  if (narrow.matches) {
    const status = statusSlot(o);
    const line = h("span", { class: "meta muted one" }, (folder.at(-1) ?? "Dot Note") + "  ·  ");
    if (status.tagName === "SPAN") { status.id = "status"; line.append(status); }
    return frame(
      h("header", { class: "top row" }, menuButton(), h("div", { class: "fill col" }, t("heading one", node.name), line),
        status.tagName === "BUTTON" ? status : null, history_, more),
      h("div", { class: "mode-row" }, modes(o)), page);
  }
  return frame(
    h("header", { class: "top row" },
      t("meta muted one", [...folder, node.name].join("  /  ")),
      h("span", { class: "spacer" }), statusSlot(o), modes(o),
      mine >= 3 && faces.length ? h("button", { class: "stack", type: "button", "aria-label": "People", onclick: () => peopleOf(id) }, faces.map(avatar)) : null,
      history_, more),
    page);
}

// ---- screen: all dots
function listScreen() {
  const dots = dotsInOrder();
  for (const id of picked) if (!data.nodes.has(id)) picked.delete(id);
  const groups = [];
  for (const n of dots) {
    const path = pathOf(n.id).slice(0, -1).map((x) => x.name).join(" / ");
    if (groups.at(-1)?.path !== path) groups.push({ path, rows: [] });
    groups.at(-1).rows.push(n);
  }
  const who = (id) => {
    const g = grantsOf(id);
    const manager = g.find((x) => x.role === "manager");
    const members = g.filter((x) => x.role === "member").map((x) => nameOfEmail(x.email));
    const guests = g.filter((x) => x.role === "guest");
    return { manager: manager ? nameOfEmail(manager.email) : "", members, guests };
  };
  const toggle = (id) => { if (level(id) < 4) return go("#/d/" + id); picked.has(id) ? picked.delete(id) : picked.add(id); render(); };
  const check = (id) => h("button", { class: "check", type: "button", "aria-label": "Select " + data.nodes.get(id).name, "aria-pressed": String(picked.has(id)),
    onclick: (e) => { e.stopPropagation(); toggle(id); } }, checkBox(picked.has(id)));
  const name = (id) => h("a", { class: "strong one", href: "#/d/" + id, style: "color:inherit;text-decoration:none", onclick: (e) => e.stopPropagation() }, data.nodes.get(id).name);
  const ids = () => [...picked];

  if (narrow.matches) {
    return frame(
      h("header", { class: "top gap8 row" },
        picked.size ? iconButton("Clear", "×", () => { picked.clear(); render(); }, "title") : menuButton(),
        t("heading fill", picked.size ? picked.size + " selected" : "All dots")),
      h("div", { class: "list-scroll col scroll" }, groups.flatMap((g) => [
        g.path ? h("div", { class: "phone-folder row label" }, g.path) : null,
        ...g.rows.map((n) => {
          const w = who(n.id);
          const line = [w.manager || "No manager", w.members.length ? plural(w.members.length, "member") : "no members", w.guests.length && plural(w.guests.length, "guest")];
          return h("div", { class: "phone-row row" + (picked.has(n.id) ? " on" : ""), onclick: () => (picked.size && level(n.id) >= 4 ? toggle(n.id) : go("#/d/" + n.id)) },
            level(n.id) >= 4 ? check(n.id) : h("span", { class: "check" }),
            h("div", { class: "fill col" }, t("strong one", n.name), t("meta muted one pre", line.filter(Boolean).join("  ·  "))));
        }),
      ])),
      picked.size ? h("div", { class: "foot" },
        button("Members", () => addPeople(ids(), "member"), "primary"),
        button("Guest", () => addPeople(ids(), "guest")),
        button("Manager", () => addPeople(ids(), "manager"))) : null);
  }

  return frame(h("div", { class: "col scroll", style: "padding:0 20px 24px;flex:1" },
    h("div", { class: "list-head row" }, t("title", "All dots"), t("body muted", plural(dots.length, "dot"))),
    picked.size ? h("div", { class: "selbar row" }, t("strong", picked.size + " selected"), h("span", { class: "spacer" }),
      button("Add members", () => addPeople(ids(), "member"), "primary short"),
      button("Add guest", () => addPeople(ids(), "guest"), "short"),
      button("Set manager", () => addPeople(ids(), "manager"), "short"),
      button("Clear", () => { picked.clear(); render(); }, "short")) : null,
    h("div", { class: "cols label" }, h("span"), t("", "Name"), t("", "Manager"), t("", "Members"), t("", "Guests")),
    groups.flatMap((g) => [
      g.path ? h("div", { class: "folder-row row" }, icon("folder"), t("meta", g.path)) : null,
      ...g.rows.map((n) => {
        const w = who(n.id);
        const cell = (value, muted) => h("span", { class: "cell one" + (muted || !value ? " muted" : ""), title: value }, value || "—");
        const members = w.members.length > 2 ? `${w.members[0]} +${w.members.length - 1}` : w.members.join(", ");
        const guests = w.guests.map((x) => `${nameOfEmail(x.email)} · until ${shortDay(new Date(x.expires_at))}`).join(", ");
        return h("div", { class: "dotrow" + (picked.has(n.id) ? " on" : ""), onclick: () => toggle(n.id) },
          level(n.id) >= 4 ? check(n.id) : h("span", { class: "check" }),
          h("span", { class: "cell one" }, name(n.id)), cell(w.manager), cell(members), cell(guests, true));
      }),
    ])));
}

// ---- screens: history and suggestions
const revisions = (id) => api.get(`revisions?select=id,parent_rev,body,author,source,message,created_at&node_id=eq.${id}&order=id.desc`);
const asBullets = (lines) => lines.join("\n").replace(/^(\s*)[-*+] (?!\[)/gm, "$1•   ");

function rendered(text) {
  const host = h("div");
  createEditor(host, { doc: text, mode: "reading", canWrite: false, onLink: openLink });
  return host;
}
const changeBar = (type, text) => h("div", { class: "change " + type }, h("i"), h("div", { class: "fill col" },
  t("label " + (type === "added" ? "done-text" : "warn-text"), type), t("body wrap text", text)));

// One bar for each block of lines, so a blank line starts a new one.
const bars = (type, lines) => lines.join("\n").split(/\n\s*\n/).filter((b) => b.trim()).map((b) => changeBar(type, asBullets(b.replace(/^\n+|\n+$/g, "").split("\n"))));
const diffView = (before, after) => changes(before, after).flatMap((part) => {
  if (part.type !== "same") return bars(part.type, part.lines);
  const text = part.lines.join("\n").replace(/^\s*\n|\n\s*$/g, "");
  return text.trim() ? [rendered(text)] : [];
});

function subHeader(o, name, title, sub) {
  const node = data.nodes.get(o);
  if (narrow.matches) {
    return h("header", { class: "top gap8 row" }, iconButton("Back", icon("back", 22), () => history.back()),
      h("div", { class: "fill col" }, t("heading one", title), t("meta muted one", sub)));
  }
  return h("header", { class: "top row" }, t("meta muted one", node.name + "  /  " + name), h("span", { class: "spacer" }),
    iconButton("Close", "×", () => go("#/d/" + o), "x"));
}

async function historyScreen(id, item) {
  const revs = await revisions(id);
  const chosen = revs.find((r) => String(r.id) === item);
  const sel = chosen ?? revs[0];
  const before = revs.find((r) => r.id === sel.parent_rev)?.body ?? "";
  const from = { web: "on the website", sync: "from Obsidian", cli: "from the laptop" };
  const summary = (r) => {
    if (r.message) return r.message;
    const prev = revs.find((x) => x.id === r.parent_rev);
    if (!prev) return "First version";
    const count = (type) => changes(prev.body, r.body).filter((p) => p.type === type).reduce((n, p) => n + p.lines.filter((l) => l.trim()).length, 0);
    return [count("added") && plural(count("added"), "line") + " added", count("removed") && plural(count("removed"), "line") + " removed"].filter(Boolean).join(", ") || "Small changes";
  };
  const back = async () => {
    const row = await fetchDot(id);
    if (row.body === sel.body) return toast("This is already the current text.");
    try {
      await api.rpc("save_dot", { p_node: id, p_base_rev: row.head_rev, p_body: sel.body, p_source: "web", p_message: "Brought back the version of " + when(sel.created_at) });
      open?.editor?.destroy(); open = null;
      await load(); go("#/d/" + id); toast("Brought back. The newer text is still in History.");
    } catch (e) { fail(e); }
  };
  const list = revs.map((r) => h("button", { class: "entry" + (r === sel && (!narrow.matches || chosen || r === revs[0]) ? " on" : ""), type: "button", onclick: () => go(`#/d/${id}/history/${r.id}`) },
    t("strong", when(r.created_at)), t("meta muted pre", `${nameOfId(r.author)}  ·  ${from[r.source] ?? r.source}`), t("body", summary(r))));

  if (narrow.matches) {
    if (!chosen) return frame(subHeader(id, "History", "History", data.nodes.get(id).name), h("div", { class: "entries col scroll" }, list));
    return frame(subHeader(id, "History", when(sel.created_at), nameOfId(sel.author)),
      h("div", { class: "changes" }, diffView(before, sel.body)),
      h("div", { class: "foot wide" }, button("Bring this back", back)));
  }
  return frame(subHeader(id, "History"), h("div", { class: "split" },
    h("section", { class: "changes" },
      h("div", { class: "row", style: "gap:12px" }, h("div", { class: "fill col" }, t("heading one", `${when(sel.created_at)} · ${nameOfId(sel.author)}`), t("meta muted", "What changed since the version before")), button("Bring this back", back)),
      h("div", { class: "hr" }), diffView(before, sel.body)),
    h("aside", { class: "side", "aria-label": "Versions" }, list)));
}

async function suggestionsScreen(id, item) {
  const waiting = data.proposals.filter((p) => p.node_id === id);
  const [revs, head] = await Promise.all([revisions(id), fetchDot(id)]);
  const body = (rev) => revs.find((r) => r.id === rev)?.body ?? "";
  const judged = waiting.map((p) => {
    const moved = p.base_rev !== head.head_rev;
    const parts = moved ? merge3(body(p.base_rev), head.body, p.body) : [{ lines: p.body.split("\n") }];
    return { ...p, moved, parts, clash: hasClash(parts) };
  });
  const sel = judged.find((p) => String(p.id) === item) ?? (narrow.matches ? null : judged[0]);
  const roleOf = (p) => {
    const email = data.people.get(p.author)?.email;
    const g = grantsOf(id).find((x) => x.email === email);
    return nameOfId(p.author) + (g ? " · " + g.role : "");
  };
  const firstAdded = (p) => changes(head.body, p.body).find((c) => c.type === "added")?.lines.find((l) => l.trim());
  const titleOf = (p) => p.message || (firstAdded(p) ?? "A change").replace(/^[#>\-*+\s]+/, "").slice(0, 40);
  const list = judged.map((p) => h("button", { class: "entry" + (p.id === sel?.id ? " on" : ""), type: "button", onclick: () => go(`#/d/${id}/suggestions/${p.id}`) },
    t("strong", titleOf(p)), t("meta muted", roleOf(p)), t("meta " + (p.clash ? "warn-text" : "muted"), when(p.created_at) + (p.clash ? " · same line" : ""))));

  const decide = async (p, accept, merged) => {
    try {
      await api.rpc("decide_proposal", { p_id: p.id, p_accept: accept, p_merged: merged ?? null });
      open?.editor?.destroy(); open = null;
      await load();
      go(`#/d/${id}/suggestions`);
      toast(accept ? "Accepted." : "Declined.");
    } catch (e) { fail(e); }
  };

  // The heading of the section a line of the current text sits in.
  const lines = head.body.split("\n");
  const sectionOf = (at) => { for (let i = Math.min(at, lines.length - 1); i >= 0; i--) { const m = /^#{1,6}\s+(.*)/.exec(lines[i]); if (m) return m[1]; } return data.nodes.get(id).name; };
  const choices = new Map();

  function content(p) {
    if (!p) return { main: [t("body muted", "No suggestions are waiting.")], actions: null };
    if (p.clash) {
      const at = p.parts.findIndex((part, i) => part.clash && !choices.has(i));
      const { ours, theirs } = p.parts[at].clash;
      const before = join(p.parts.slice(0, at), (c, i) => choices.get(i)).split("\n").length;
      const headAuthor = revs.find((r) => r.id === head.head_rev)?.author;
      const own = h(narrow.matches ? "textarea" : "input", { rows: 1, "aria-label": "Write your own line" });
      const choose = (value) => {
        choices.set(at, value);
        if (p.parts.some((part, i) => part.clash && !choices.has(i))) return draw();
        const merged = join(p.parts, (c, i) => choices.get(i));
        return merged === head.body ? decide(p, false) : decide(p, true, merged);
      };
      const card = (label, text) => h("div", { class: "card" }, t("label muted", label), t("body wrap", text.join("\n") || "(removed)"));
      const actions = h("div", { class: "buttons" },
        button("Keep the current line", () => choose(ours)),
        button("Keep the suggestion", () => choose(theirs)),
        button("Use my line", () => (own.value.trim() ? choose(own.value.split("\n")) : toast("Write the line first.")), "primary"));
      return { main: [
        t("title wrap", sectionOf(before - 1)),
        t("meta warn-text wrap", "Same line changed by both. Pick one, or write the line yourself."),
        h("div", { class: "cards" }, card("Now · " + nameOfId(headAuthor), ours), card("Suggested · " + nameOfId(p.author), theirs)),
        h("label", { class: "group" }, t("meta muted", "Or write the line"), h("span", { class: "field" }, own)),
        actions,
      ], actions: null };
    }
    const after = p.moved ? join(p.parts, () => []) : p.body;
    const main = [];
    let at = 0, last = null;
    for (const part of changes(head.body, after)) {
      if (part.type !== "same" && part.lines.some((l) => l.trim())) {
        const section = sectionOf(at - 1);
        if (section !== last) main.push(t("title wrap", (last = section)));
        main.push(...bars(part.type, part.lines));
      }
      if (part.type !== "added") at += part.lines.length;
    }
    if (!main.length) main.push(t("body muted", "This changes nothing in the current text."));
    return { main, actions: [button("Accept", () => decide(p, true, p.moved ? after : null), "primary"), button("Decline", () => decide(p, false))] };
  }

  let holder;
  function draw() {
    const { main, actions } = content(sel);
    if (narrow.matches) {
      holder.replaceChildren(h("div", { class: "changes" }, main), ...(actions ? [h("div", { class: "foot wide" }, actions)] : []));
    } else holder.replaceChildren(...main, ...(actions ? [h("div", { class: "buttons" }, actions)] : []));
  }
  if (narrow.matches) {
    if (!sel) {
      return frame(subHeader(id, "Suggestions", "Suggestions", data.nodes.get(id).name),
        h("div", { class: "entries col scroll" }, list.length ? list : t("body muted", "No suggestions are waiting.")));
    }
    holder = h("div", { class: "col fill", style: "min-height:0" });
    draw();
    return frame(subHeader(id, "Suggestions", titleOf(sel), roleOf(sel)), holder);
  }
  holder = h("section", { class: "changes" });
  draw();
  return frame(subHeader(id, "Suggestions"), h("div", { class: "split" }, holder,
    h("aside", { class: "side", "aria-label": "Waiting suggestions" }, t("label muted", "Waiting · " + judged.length), list)));
}

// ---- screens: sign in, no access
const gate = (...kids) => [h("main", { class: "centre" }, h("div", { class: "gate" }, logo(44), ...kids))];
const signInScreen = () => gate(t("title", "Dot Note", "h1"), t("body muted", "Notes your team shares with you", "p"),
  button("Sign in with Google", () => api.signIn().catch(fail), "primary"));
const noAccessScreen = () => gate(t("title wrap", "You can’t open this dot", "h1"),
  t("body muted wrap", "Your access may have ended, or it was never given. Ask the person who sent you the link.", "p"),
  t("meta muted wrap", "Signed in as " + myEmail(), "p"),
  button("Use another account", async () => { await api.signOut(); data = null; await api.signIn(); }));

// ---- which screen
let drawing = 0;
async function render() {
  const turn = ++drawing;
  const show = (nodes) => { if (turn === drawing) root.replaceChildren(...nodes.filter(Boolean)); };
  document.querySelector(".menu")?.remove();
  const r = route();
  try {
    if (!api.me() || r.a === "signin") return show(signInScreen());
    if (!data) { await api.rpc("hello"); await load(); }
    if (turn !== drawing) return;
    if (!r.a) {
      const last = localStorage.getItem("dotnote.last");
      const dots = dotsInOrder();
      const first = dots.find((n) => n.id === last) ?? dots[0];
      if (first) return void location.replace("#/d/" + first.id);
      return show(isAdmin() ? listScreen() : noAccessScreen());
    }
    if (open && !(r.a === "d" && r.id === open.id && !r.sub)) {
      const leaving = open;
      await save(leaving);
      if (leaving.status === "suggestion") toast("Your unsent suggestion is kept on this device.");
      leaving.editor?.destroy(); leaving.editor = null;
      if (open === leaving) open = null;
    }
    if (r.a === "all") { document.title = "All dots · Dot Note"; return show(listScreen()); }
    if (r.a !== "d" || data.nodes.get(r.id)?.kind !== "dot" || level(r.id) < 1) return show(noAccessScreen());
    document.title = data.nodes.get(r.id).name + " · Dot Note";
    if (r.sub === "history") return show(level(r.id) >= 3 ? await historyScreen(r.id, r.item) : noAccessScreen());
    if (r.sub === "suggestions") return show(level(r.id) >= 4 ? await suggestionsScreen(r.id, r.item) : noAccessScreen());
    localStorage.setItem("dotnote.last", r.id);
    const o = await openDot(r.id);
    if (turn !== drawing) return;
    if (!o) return show(noAccessScreen());
    const focused = o.editor?.view.hasFocus;
    show(dotScreen(o));
    if (focused) o.editor.view.focus();
  } catch (e) {
    fail(e);
    if (turn === drawing && api.me() && !data) {
      show(gate(t("title wrap", "Dot Note could not load", "h1"), t("body muted wrap", e.message, "p"), button("Try again", () => render(), "primary"), button("Sign out", leave)));
    }
  }
}

addEventListener("hashchange", () => { document.querySelector(".overlay")?.remove(); drawer = false; render(); });
narrow.addEventListener("change", () => render());
addEventListener("focus", () => refreshOpen().catch(() => {}));
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && open) save(open, true); });
addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || !open?.editor || route().a !== "d" || route().sub) return;
  const key = e.key.toLowerCase();
  if (key === "s" && !e.defaultPrevented) { e.preventDefault(); save(open); }
  if (key === "e" && level(open.id) >= 2) { e.preventDefault(); setMode(open, open.mode === "reading" ? "live" : "reading"); }
});

document.fonts.load("400 15px Roboto").finally(async () => {
  try {
    const problem = await api.finishSignIn();
    if (problem) toast(problem);
  } catch (e) { fail(e); }
  render();
});
