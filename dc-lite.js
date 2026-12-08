/* dc-lite: a tiny runtime for Mugalim Market pages.
   Template syntax: {{path}}, on<Event>="{{handler}}", <sc-for list="{{x}}" as="i">, <sc-if value="{{x}}">.
   Renders to an HTML string, then morphs the live DOM (keeps focus, scroll and running animations). */
(function () {
  'use strict';
  var TOKEN = /\bon([A-Z][A-Za-z]*)="\{\{\s*([^}]+?)\s*\}\}"|\{\{\s*([^}]+?)\s*\}\}/g;

  function splitText(s) {
    var out = [], last = 0, m;
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(s))) {
      if (m.index > last) out.push({ t: 'lit', v: s.slice(last, m.index) });
      if (m[1]) out.push({ t: 'ev', ev: m[1].toLowerCase(), path: m[2] });
      else out.push({ t: 'val', path: m[3] });
      last = TOKEN.lastIndex;
    }
    if (last < s.length) out.push({ t: 'lit', v: s.slice(last) });
    return out;
  }

  function attr(tag, name) {
    var m = tag.match(new RegExp(name + '="\\{\\{\\s*([^}]+?)\\s*\\}\\}"'));
    if (m) return m[1];
    m = tag.match(new RegExp(name + '="([^"]*)"'));
    return m ? m[1] : null;
  }

  // parse template into a tree of literal parts, loops and conditions
  function parse(src) {
    var re = /<(sc-for|sc-if)\b([^>]*)>|<\/(sc-for|sc-if)>/g, root = { kids: [] }, stack = [root], last = 0, m;
    while ((m = re.exec(src))) {
      var top = stack[stack.length - 1];
      if (m.index > last) top.kids = top.kids.concat(splitText(src.slice(last, m.index)));
      if (m[1]) {
        var node = m[1] === 'sc-for'
          ? { t: 'for', list: attr(m[0], 'list'), as: attr(m[0], 'as'), kids: [] }
          : { t: 'if', value: attr(m[0], 'value'), kids: [] };
        top.kids.push(node); stack.push(node);
      } else stack.pop();
      last = re.lastIndex;
    }
    if (last < src.length) root.kids = root.kids.concat(splitText(src.slice(last)));
    return root.kids;
  }

  function get(path, scope) {
    if (path === 'true') return true;
    if (path === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
    var parts = path.split('.'), v = scope;
    for (var i = 0; i < parts.length; i++) { if (v == null) return undefined; v = v[parts[i]]; }
    return v;
  }

  function esc(v) {
    return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function render(kids, scope, handlers, out) {
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (k.t === 'lit') out.push(k.v);
      else if (k.t === 'val') { var v = get(k.path, scope); out.push(v == null || typeof v === 'function' ? '' : esc(v)); }
      else if (k.t === 'ev') {
        var fn = get(k.path, scope);
        if (typeof fn === 'function') { handlers.push(fn); out.push('data-ev-' + k.ev + '="' + (handlers.length - 1) + '"'); }
      } else if (k.t === 'if') { if (get(k.value, scope)) render(k.kids, scope, handlers, out); }
      else if (k.t === 'for') {
        var list = get(k.list, scope) || [];
        for (var j = 0; j < list.length; j++) {
          var s2 = Object.create(scope); s2[k.as] = list[j];
          render(k.kids, s2, handlers, out);
        }
      }
    }
  }

  // ---- DOM morph ----
  function syncAttrs(a, b) {
    var i, n;
    for (i = a.attributes.length - 1; i >= 0; i--) { n = a.attributes[i].name; if (!b.hasAttribute(n)) a.removeAttribute(n); }
    for (i = 0; i < b.attributes.length; i++) {
      n = b.attributes[i];
      if (a.getAttribute(n.name) !== n.value) a.setAttribute(n.name, n.value);
    }
    var tag = a.nodeName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      if (a !== document.activeElement && b.hasAttribute('value') && a.value !== b.getAttribute('value')) a.value = b.getAttribute('value');
      if (a.type === 'checkbox' || a.type === 'radio') a.checked = b.hasAttribute('checked');
    }
  }
  function morph(a, b) {
    var ak = a.childNodes, bk = b.childNodes, i;
    for (i = 0; i < bk.length; i++) {
      var x = ak[i], y = bk[i];
      if (!x) { a.appendChild(y.cloneNode(true)); continue; }
      if (x.nodeType !== y.nodeType || x.nodeName !== y.nodeName) { a.replaceChild(y.cloneNode(true), x); continue; }
      if (x.nodeType === 3 || x.nodeType === 8) { if (x.nodeValue !== y.nodeValue) x.nodeValue = y.nodeValue; continue; }
      if (x.nodeType === 1) {
        syncAttrs(x, y);
        if (x.nodeName === 'TEXTAREA') { if (x !== document.activeElement) x.value = y.textContent; continue; }
        morph(x, y);
      }
    }
    while (ak.length > bk.length) a.removeChild(a.lastChild);
  }

  var EVENTS = ['click', 'input', 'change', 'submit', 'mousemove', 'mouseleave', 'mouseenter', 'keydown', 'focus', 'blur'];
  function bind(root, handlers) {
    EVENTS.forEach(function (ev) {
      var els = root.querySelectorAll('[data-ev-' + ev + ']');
      for (var i = 0; i < els.length; i++) {
        (function (el) {
          var fn = handlers[+el.getAttribute('data-ev-' + ev)];
          el['on' + ev] = function (e) { if (ev === 'submit') e.preventDefault(); return fn(e); };
        })(els[i]);
      }
    });
  }

  function DCLogic(props) { this.props = props || {}; this.state = {}; }
  DCLogic.prototype.setState = function (p) {
    if (typeof p === 'function') p = p(this.state);
    Object.assign(this.state, p || {});
    if (this.__schedule) this.__schedule();
  };
  DCLogic.prototype.forceUpdate = function () { if (this.__schedule) this.__schedule(); };
  window.DCLogic = DCLogic;

  window.DCLite = {
    mount: function (Component, rootEl, templateText) {
      var tree = parse(templateText), comp = new Component({}), queued = false;
      var tmp = document.createElement('template');
      function paint() {
        queued = false;
        var handlers = [], out = [];
        render(tree, comp.renderVals() || {}, handlers, out);
        tmp.innerHTML = out.join('');
        morph(rootEl, tmp.content);
        bind(rootEl, handlers);
      }
      comp.__schedule = function () { if (!queued) { queued = true; setTimeout(paint, 16); } };
      paint();
      if (typeof comp.componentDidMount === 'function') comp.componentDidMount();
      return comp;
    }
  };
})();
