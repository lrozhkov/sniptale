import { ActionButton, ButtonToolbar } from '../shared/buttons.js';
import { el } from '../shared/dom.js';

const tools = [
  [
    'Вырезать',
    'M6 6m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M6 18m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M8 8l12 12' +
      ' M8 16l12-12',
  ],
  ['Переход', 'M9 9m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0 M15 15m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0'],
  ['Скорость', 'M4.9 19a9 9 0 1 1 14.2 0 M12 14l4-4 M12 14m-1 0a1 1 0 1 0 2 0a1 1 0 1 0-2 0'],
  [
    'Стоп-кадр',
    'M12 2v20 M8 4l4 4 4-4 M8 20l4-4 4 4 M3.3 7l17.4 10 M3 11l5.5-1.5L7 4 M17 20l-1.5-5.5L21 13' +
      ' M3.3 17L20.7 7 M7 20l1.5-5.5L3 13 M21 11l-5.5-1.5L17 4',
  ],
  [
    'Стиль',
    'M12 3a9 9 0 1 0 0 18h1.5a1.5 1.5 0 0 0 1.1-2.5 1.5 1.5 0 0 1 1.1-2.5H18a3 3 0 0 0 3-3c0-5.5-4-10-9-10Z' +
      ' M7 12h.1 M9 7.5h.1 M14 7h.1 M17.5 10h.1',
  ],
];

export function GalleryShortcutsComposition(parent) {
  const status = el('p', { class: 'gallery-shortcut-status', role: 'status' });
  const buttons = tools.map(([label, iconPath], index) => {
    const digit = String(index + 1);
    const button = ActionButton({
      label,
      iconPath,
      iconOnly: label !== 'Стоп-кадр',
      kind: 'utility',
      onClick: () =>
        status.replaceChildren(
          el('span', { text: 'Вызван инструмент' }),
          ': ',
          el('strong', { text: label })
        ),
    });
    button.setAttribute('aria-keyshortcuts', digit);
    button.append(
      el('kbd', { class: 'gallery-shortcut-digit', 'aria-hidden': 'true', text: digit })
    );
    return button;
  });
  const { element } = ButtonToolbar({ label: 'Инструменты исходного видео', buttons });
  element.classList.add('gallery-shortcut-toolbar');
  element.addEventListener('keydown', (event) => {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey
    )
      return;
    const button = buttons.find((item) => item.getAttribute('aria-keyshortcuts') === event.key);
    if (button && !button.disabled) {
      event.preventDefault();
      button.click();
    }
  });
  parent.append(
    element,
    el('p', { text: 'Выберите инструмент или нажмите 1–5, когда панель в фокусе.' }),
    status
  );
}
