const WIDTH_ATTRIBUTE = 'data-review-form-width';
const COLUMNS = '.review-inspector-columns';
const STACK = '.sniptale-parameter-stack';
const BODY = '.review-inspector-section-body';
const DISCLOSURE = '[data-ui="gallery.videoReview.disclosure"]';
const SECTIONS = '[data-ui="gallery.videoReview.inspectorSections"]';
const EXPORT = '[data-ui="gallery.videoReview.exportSection"]';
const EXPORT_SETTINGS = '[data-ui="gallery.videoReview.exportSettings"]';
const SCROLL = '.review-inspector-scroll';
const TRACK =
  ':is([data-ui="gallery.videoReview.trackWorkspace"], [data-ui="gallery.videoReview.projectWorkspace"])';

function hasMultipleVisibleColumns(columns: Element) {
  return [...columns.children].filter((child) => !child.hasAttribute('hidden')).length > 1;
}

function containsMultipleColumns(element: Element) {
  return [...element.querySelectorAll(COLUMNS)].some(hasMultipleVisibleColumns);
}

/** Projects the inspector's single-column form width without document-wide relational CSS. */
export function reviewInspectorFormWidthTargets(inspector: HTMLElement): Set<Element> {
  const targets = new Set<Element>(
    inspector.querySelectorAll(`${COLUMNS} > *, .review-track-items-host, ${DISCLOSURE} ${BODY}`)
  );
  for (const body of inspector.querySelectorAll(BODY)) {
    if (body.getAttribute('role') !== 'tabpanel' || !containsMultipleColumns(body))
      targets.add(body);
  }
  for (const stack of inspector.querySelectorAll(`${TRACK} > [role="tabpanel"] > ${STACK}`)) {
    if (!containsMultipleColumns(stack)) targets.add(stack);
  }
  for (const stack of inspector.querySelectorAll(STACK)) {
    if (
      [...stack.children].some(
        (child) => child.matches(COLUMNS) && hasMultipleVisibleColumns(child)
      )
    ) {
      for (const child of stack.children) if (!child.matches(COLUMNS)) targets.add(child);
    }
  }
  for (const section of inspector.querySelectorAll(EXPORT)) {
    for (const child of section.children) {
      if ([...child.children].some((nested) => nested.matches(EXPORT_SETTINGS))) {
        for (const nested of child.children)
          if (!nested.matches(EXPORT_SETTINGS)) targets.add(nested);
      } else targets.add(child);
    }
  }
  for (const child of inspector.querySelectorAll(`${EXPORT_SETTINGS} > :not(${COLUMNS})`))
    targets.add(child);
  for (const scroll of inspector.querySelectorAll(SCROLL)) {
    for (const child of scroll.children) {
      if (child.matches(SECTIONS) || child.querySelector(SECTIONS) || child.querySelector(TRACK))
        continue;
      if (
        child.matches(EXPORT) &&
        [...child.querySelectorAll(`${EXPORT_SETTINGS} > ${COLUMNS}`)].some(
          hasMultipleVisibleColumns
        )
      )
        continue;
      targets.add(child);
    }
  }
  return targets;
}

const STRUCTURAL_CLASSES = [
  'review-inspector-columns',
  'sniptale-parameter-stack',
  'review-inspector-section-body',
  'review-track-items-host',
  'review-inspector-scroll',
];
const STRUCTURAL_UI = [
  'gallery.videoReview.disclosure',
  'gallery.videoReview.inspectorSections',
  'gallery.videoReview.exportSection',
  'gallery.videoReview.exportSettings',
  'gallery.videoReview.trackWorkspace',
  'gallery.videoReview.projectWorkspace',
];

function changesWidthTargets(record: MutationRecord) {
  if (record.type === 'childList')
    return [...record.addedNodes, ...record.removedNodes].some((node) => node instanceof Element);
  const target = record.target;
  if (!(target instanceof Element)) return false;
  if (record.attributeName === 'hidden') return target.parentElement?.matches(COLUMNS);
  if (record.attributeName === 'role')
    return record.oldValue === 'tabpanel' || target.getAttribute('role') === 'tabpanel';
  if (record.attributeName === 'data-ui')
    return (
      STRUCTURAL_UI.includes(record.oldValue ?? '') ||
      STRUCTURAL_UI.includes(target.getAttribute('data-ui') ?? '')
    );
  if (record.attributeName !== 'class') return false;
  const before = new Set((record.oldValue ?? '').split(/\s+/));
  return STRUCTURAL_CLASSES.some((name) => before.has(name) !== target.classList.contains(name));
}

/** Owns only local layout markers; no geometry reads or observation of timeline mutations. */
export function observeReviewInspectorFormWidths(inspector: HTMLElement): () => void {
  let applied = new Set<Element>();
  const sync = () => {
    const targets = reviewInspectorFormWidthTargets(inspector);
    for (const element of applied)
      if (!targets.has(element)) element.removeAttribute(WIDTH_ATTRIBUTE);
    for (const element of targets)
      if (!applied.has(element)) element.setAttribute(WIDTH_ATTRIBUTE, '');
    applied = targets;
  };
  sync();
  const observer = new MutationObserver((records) => {
    if (records.some(changesWidthTargets)) sync();
  });
  observer.observe(inspector, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ['class', 'hidden', 'role', 'data-ui'],
  });
  return () => {
    observer.disconnect();
    for (const element of applied) element.removeAttribute(WIDTH_ATTRIBUTE);
  };
}
