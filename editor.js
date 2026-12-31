// One editor for the three modes. 'reading': everything formatted, nothing can be typed.
// 'live': formatted, the marks show only on the line with the cursor. 'source': raw text.
// Nothing here uses innerHTML: a shared dot can never run code in another person's browser.
import { EditorState, StateField, StateEffect, Compartment, Prec, EditorView, Decoration, WidgetType, keymap, drawSelection,
  history, defaultKeymap, historyKeymap, markdown, markdownLanguage } from "./vendor/codemirror.js";

const setFocus = StateEffect.define();
const setView = StateEffect.define(); // {mode, checkable}

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

export function tickIcon() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "14"); svg.setAttribute("height", "14"); svg.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "m5 12.5 4.5 4.5L19 7.5");
  svg.append(path);
  return svg;
}

class Bullet extends WidgetType {
  eq() { return true; }
  toDOM() { return el("span", "md-bullet", "•   "); }
}
class Rule extends WidgetType {
  eq() { return true; }
  toDOM() { return el("span", "md-rule"); }
}
class Check extends WidgetType {
  constructor(done, at) { super(); this.done = done; this.at = at; }
  eq(o) { return o.done === this.done && o.at === this.at; }
  toDOM(view) {
    const wrap = el("span", "md-task");
    const box = el("span", "box" + (this.done ? " on" : ""));
    box.setAttribute("role", "checkbox");
    box.setAttribute("aria-checked", String(this.done));
    if (this.done) box.append(tickIcon());
    box.addEventListener("mousedown", (e) => {
      e.preventDefault();
      if (view.state.field(viewField).checkable) view.dispatch({ changes: { from: this.at, to: this.at + 1, insert: this.done ? " " : "x" }, userEvent: "input.toggle" });
    });
    wrap.append(box);
    return wrap;
  }
  ignoreEvent() { return true; }
}

const cellsOf = (line) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));

class Table extends WidgetType {
  constructor(text, from) { super(); this.text = text; this.from = from; }
  eq(o) { return o.text === this.text && o.from === this.from; }
  toDOM(view) {
    const wrap = el("div", "md-table");
    const table = el("table");
    this.text.split("\n").forEach((line, i) => {
      if (i === 1) return;
      const tr = el("tr");
      for (const cell of cellsOf(line)) {
        const td = el(i === 0 ? "th" : "td");
        for (const piece of inlineParts(cell)) {
          const span = el("span", piece.cls, piece.text);
          if (piece.href) span.dataset.href = piece.href;
          td.append(span);
        }
        tr.append(td);
      }
      table.append(tr);
    });
    wrap.append(table);
    wrap.addEventListener("click", (e) => { const link = e.target.closest("[data-href]"); if (link) view.followLink?.(link.dataset.href); });
    wrap.addEventListener("mousedown", (e) => {
      if (e.target.closest("[data-href]") || view.state.field(viewField).mode === "reading") return;
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.from } });
      view.focus();
    });
    return wrap;
  }
  ignoreEvent() { return true; }
}

// Inline marks. Each match: where the opening mark ends and the closing mark starts.
const INLINE = [
  { re: /`([^`]+)`/g, cls: "md-code", open: () => 1, close: () => 1, raw: true },
  { re: /!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, cls: "md-link", open: (m) => m[0].indexOf("|") + 1, close: () => 2, href: (m) => "wiki:" + m[1] },
  { re: /!?\[\[([^\]|]+)\]\]/g, cls: "md-link", open: (m) => m[0].indexOf("[[") + 2, close: () => 2, href: (m) => "wiki:" + m[1] },
  { re: /!?\[([^\]]*)\]\(([^)\s]+)\)/g, cls: "md-link", open: (m) => m[0].indexOf("[") + 1, close: (m) => m[2].length + 3, href: (m) => m[2] },
  { re: /\*\*(?=\S)(.+?)(?<=\S)\*\*/g, cls: "md-bold", open: () => 2, close: () => 2 },
  { re: /(?<![*\w])\*(?=[^\s*])([^*]+?)(?<=[^\s*])\*(?![*\w])/g, cls: "md-italic", open: () => 1, close: () => 1 },
  { re: /(?<!\w)_(?=\S)([^_]+?)(?<=\S)_(?!\w)/g, cls: "md-italic", open: () => 1, close: () => 1 },
  { re: /~~(.+?)~~/g, cls: "md-strike", open: () => 2, close: () => 2 },
  { re: /==(.+?)==/g, cls: "md-highlight", open: () => 2, close: () => 2 },
];

function inlineMatches(text) {
  const found = [];
  const taken = []; // code and links: nothing inside their marks is read again
  for (const rule of INLINE) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(text))) {
      const from = m.index, to = from + m[0].length;
      const open = from + rule.open(m), close = to - rule.close(m);
      if (close <= open || taken.some((t) => from < t.close && to > t.open && !(from < t.open && to > t.close))) continue;
      found.push({ from, to, open, close, cls: rule.cls, href: rule.href && rule.href(m) });
      if (rule.raw) taken.push({ open: from, close: to });
      else if (rule.href) { taken.push({ open: from, close: open }, { open: close, close: to }); }
    }
  }
  return found.sort((a, b) => a.from - b.from);
}

// The same marks, as plain pieces, for table cells.
function inlineParts(text) {
  const parts = [];
  let at = 0;
  for (const m of inlineMatches(text)) {
    if (m.from < at) continue;
    if (m.from > at) parts.push({ text: text.slice(at, m.from) });
    parts.push({ text: text.slice(m.open, m.close), cls: m.cls, href: m.href });
    at = m.to;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

const viewField = StateField.define({
  create: () => ({ mode: "live", checkable: false, focused: false }),
  update(v, tr) {
    for (const e of tr.effects) {
      if (e.is(setView)) v = { ...v, ...e.value };
      if (e.is(setFocus)) v = { ...v, focused: e.value };
    }
    return v;
  },
});

const hide = Decoration.replace({});
const hideBlock = Decoration.replace({ block: true });

function build(state) {
  const { mode, focused } = state.field(viewField);
  const doc = state.doc;
  const out = [];
  const lines = [];
  for (let i = 1; i <= doc.lines; i++) lines.push(doc.line(i));
  const active = new Set();
  if (mode === "live" && focused) {
    for (const r of state.selection.ranges) for (let n = doc.lineAt(r.from).number; n <= doc.lineAt(r.to).number; n++) active.add(n);
  }
  const raw = mode === "source";
  const lineCls = (line, cls) => out.push(Decoration.line({ class: cls }).range(line.from));
  const mark = (from, to, cls, attrs) => to > from && out.push(Decoration.mark({ class: cls, attributes: attrs }).range(from, to));
  // A mark of the syntax: hidden, or shown muted on the cursor's line and in Source mode.
  const syntax = (from, to, shown) => { if (to <= from) return; if (shown) mark(from, to, "md-mark"); else out.push(hide.range(from, to)); };
  const inline = (line, start, shown) => {
    for (const m of inlineMatches(line.text.slice(start))) {
      const o = line.from + start;
      syntax(o + m.from, o + m.open, shown);
      if (!raw) mark(o + m.open, o + m.close, m.cls, m.href ? { "data-href": m.href } : undefined);
      syntax(o + m.close, o + m.to, shown);
    }
  };

  let i = 0;
  // Properties at the top of a note.
  if (lines[0].text === "---") {
    const end = lines.findIndex((l, n) => n > 0 && l.text === "---");
    if (end > 0) {
      const inside = [...active].some((n) => n <= end + 1);
      if (raw || inside) for (let n = 0; n <= end; n++) lineCls(lines[n], "md-front");
      else if (end + 1 < lines.length) {
        let after = end;
        while (after + 2 < lines.length && lines[after + 1].text.trim() === "") after++;
        out.push(hideBlock.range(0, lines[after].to));
        end !== after && (i = after - end);
      } else for (let n = 0; n <= end; n++) lineCls(lines[n], "md-front");
      i += end + 1;
    }
  }

  for (; i < lines.length; i++) {
    const line = lines[i], t = line.text, on = active.has(i + 1), shown = raw || on;
    let m;
    if (/^\s*(```|~~~)/.test(t)) {
      let end = i + 1;
      while (end < lines.length && !/^\s*(```|~~~)\s*$/.test(lines[end].text)) end++;
      end = Math.min(end, lines.length - 1);
      const inside = [...active].some((n) => n >= i + 1 && n <= end + 1);
      for (let n = i; n <= end; n++) {
        if (raw) continue;
        lineCls(lines[n], "md-codeline");
        if ((n === i || n === end) && !inside) syntax(lines[n].from, lines[n].to, false);
      }
      i = end;
      continue;
    }
    if (!raw && t.startsWith("|") && i + 1 < lines.length && /^\|?[\s:|-]+\|?$/.test(lines[i + 1].text) && lines[i + 1].text.includes("-")) {
      let end = i + 1;
      while (end + 1 < lines.length && lines[end + 1].text.startsWith("|")) end++;
      if (![...active].some((n) => n >= i + 1 && n <= end + 1)) {
        out.push(Decoration.replace({ block: true, widget: new Table(doc.sliceString(line.from, lines[end].to), line.from) }).range(line.from, lines[end].to));
      }
      i = end;
      continue;
    }
    if (t.trim() === "") { if (!raw && !on) lineCls(line, "md-blank"); continue; }
    if ((m = /^(#{1,6})\s+/.exec(t))) {
      if (!raw) lineCls(line, "md-h" + Math.min(m[1].length, 4));
      syntax(line.from, line.from + m[0].length, shown);
      inline(line, m[0].length, shown);
    } else if ((m = /^(\s*)[-*+] \[([ xX])\] /.exec(t))) {
      const done = m[2] !== " ";
      if (!raw) {
        const next = lines[i + 1] && /^\s*[-*+] \[[ xX]\] /.test(lines[i + 1].text);
        lineCls(line, "md-task-line" + (next ? " md-gap" : ""));
      }
      if (shown) { mark(line.from + m[1].length, line.from + m[0].length, "md-mark"); }
      else out.push(Decoration.replace({ widget: new Check(done, line.from + m[0].indexOf("[") + 1) }).range(line.from + m[1].length, line.from + m[0].length));
      if (done && !raw) mark(line.from + m[0].length, line.to, "md-done");
      inline(line, m[0].length, shown);
    } else if ((m = /^(\s*)[-*+] /.exec(t))) {
      if (shown) mark(line.from + m[1].length, line.from + m[0].length, "md-mark");
      else out.push(Decoration.replace({ widget: new Bullet() }).range(line.from + m[1].length, line.from + m[0].length));
      inline(line, m[0].length, shown);
    } else if ((m = /^>\s?/.exec(t))) {
      if (!raw) lineCls(line, "md-quote");
      syntax(line.from, line.from + m[0].length, shown);
      inline(line, m[0].length, shown);
    } else if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(t)) {
      if (!shown) out.push(Decoration.replace({ widget: new Rule() }).range(line.from, line.to));
    } else {
      inline(line, 0, shown);
    }
  }
  return Decoration.set(out, true);
}

const decorations = StateField.define({
  create: build,
  update(value, tr) {
    if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(setView) || e.is(setFocus))) return build(tr.state);
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** createEditor(parent, {doc, mode, canWrite, checkable, blink, onChange, onLink, onSave}) */
export function createEditor(parent, opts) {
  const writable = new Compartment();
  const guard = (mode) => {
    const yes = opts.canWrite && mode !== "reading";
    return [EditorView.editable.of(yes), EditorState.readOnly.of(!yes)];
  };
  let following = null; // the link the last press was meant to open
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: opts.doc,
      extensions: [
        viewField, decorations, history(),
        drawSelection({ cursorBlinkRate: opts.blink === false ? 0 : 1200 }),
        EditorView.lineWrapping,
        markdown({ base: markdownLanguage }),
        Prec.high(keymap.of([{ key: "Mod-s", preventDefault: true, run: () => { opts.onSave?.(); return true; } }])),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        writable.of(guard(opts.mode)),
        EditorView.contentAttributes.of({ "aria-label": "Text of the dot", spellcheck: "true", autocapitalize: "sentences" }),
        EditorView.updateListener.of((u) => {
          if (u.focusChanged) queueMicrotask(() => u.view.dispatch({ effects: setFocus.of(u.view.hasFocus) }));
          if (u.docChanged) opts.onChange?.(u.state.doc.toString());
        }),
        EditorView.domEventHandlers({
          mousedown(e, v) {
            following = null;
            const link = e.target.closest?.("[data-href]");
            if (!link || e.button !== 0) return false;
            // On the cursor's own line a click places the cursor, so the link can be edited.
            if (v.state.field(viewField).mode !== "reading" && v.hasFocus
              && v.state.doc.lineAt(v.posAtDOM(link)).number === v.state.doc.lineAt(v.state.selection.main.head).number) return false;
            following = link.dataset.href;
            e.preventDefault();
            return true;
          },
          click() {
            if (following == null) return false;
            opts.onLink?.(following);
            following = null;
            return true;
          },
        }),
      ],
    }),
  });
  view.followLink = opts.onLink;
  view.dispatch({ effects: setView.of({ mode: opts.mode, checkable: !!opts.checkable }) });
  return {
    view,
    get doc() { return view.state.doc.toString(); },
    setDoc(text) {
      if (text === view.state.doc.toString()) return;
      const at = Math.min(view.state.selection.main.head, text.length);
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: at }, userEvent: "input.sync" });
    },
    setMode(mode) { view.dispatch({ effects: [setView.of({ mode }), writable.reconfigure(guard(mode))] }); },
    destroy() { view.destroy(); },
  };
}
