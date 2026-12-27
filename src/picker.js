import { SHAPES, COLORS, shapeOf, colorOf, outlineOf } from './character.js';

/** Outline as an SVG path, centred in a 2 x 2 box. */
function iconPath(id) {
  const points = outlineOf(id);
  const top = Math.max(...points.map((p) => p[1]));
  return `M${points.map(([x, y]) => `${x.toFixed(3)} ${(top / 2 - y).toFixed(3)}`).join('L')}Z`;
}
const icon = (id) => `<svg viewBox="-1 -1 2 2" aria-hidden="true"><path d="${iconPath(id)}" /></svg>`;
const option = (group, { id, name }, inner) => `<label class="${group}" title="${name}"><input type="radio" name="${group}" value="${id}" aria-label="${name}" />${inner}</label>`;

/** Shape and colour chooser. onChange(look) runs on every pick, onToggle(open) around it. */
export function createPicker(look, { onChange, onToggle }) {
  const button = document.querySelector('#character');
  const panel = document.querySelector('#picker');
  panel.innerHTML = `
    <header><h2 id="picker-title">Your character</h2><button type="button">Done</button></header>
    <fieldset><legend>Shape</legend><div class="shapes">${SHAPES.map((s) => option('shape', s, `${icon(s.id)}<span aria-hidden="true">${s.name}</span>`)).join('')}</div></fieldset>
    <fieldset><legend>Color<span id="color-name" aria-hidden="true"></span></legend><div class="colors">${COLORS.map((c) => option('color', c, `<i style="background:${c.hex}"></i>`)).join('')}</div></fieldset>`;

  const show = () => {
    panel.querySelector(`[value="${look.shape}"]`).checked = true;
    panel.querySelector(`[value="${look.color}"]`).checked = true;
    panel.querySelector('#color-name').textContent = colorOf(look.color).name;
    panel.style.setProperty('--tint', colorOf(look.color).hex);
    button.querySelector('path').setAttribute('d', iconPath(look.shape));
    button.setAttribute('aria-label', `Change character (${colorOf(look.color).name} ${shapeOf(look.shape).name.toLowerCase()})`);
  };
  const api = {
    panel,
    open: false,
    toggle(open = !api.open) {
      if (open === api.open) return;
      const keyboard = document.activeElement?.matches(':focus-visible');
      api.open = open;
      panel.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      document.body.classList.toggle('picking', open);
      if (open) panel.querySelector('input:checked').focus({ preventScroll: true });
      else if (keyboard) button.focus();
      else document.activeElement?.blur();
      onToggle(open);
    },
  };
  panel.addEventListener('change', (e) => {
    look = { ...look, [e.target.name]: e.target.value };
    show();
    onChange(look);
  });
  panel.querySelector('button').addEventListener('click', () => api.toggle(false));
  button.addEventListener('click', () => api.toggle());
  show();
  return api;
}
