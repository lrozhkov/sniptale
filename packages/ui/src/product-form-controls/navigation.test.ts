import { expect, it, vi } from 'vitest';

import {
  createOptionKeyDownHandler,
  createSearchKeyDownHandler,
  createTriggerKeyDownHandler,
  findAdjacentEnabledIndex,
  findBoundaryEnabledIndex,
  resolveOpenIndex,
} from './navigation';

function createKeyboardEvent<T extends HTMLElement = HTMLButtonElement>(
  key: string,
  extra: Partial<React.KeyboardEvent<T>> = {}
) {
  return {
    key,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...extra,
  } as unknown as React.KeyboardEvent<T>;
}

function createTriggerHandlers(options: Array<{ value: string; disabled?: boolean }>) {
  const closeMenu = vi.fn();
  const moveToAdjacent = vi.fn();
  const moveToBoundary = vi.fn();
  const openMenu = vi.fn();

  return {
    closeMenu,
    handleClosedKeyDown: createTriggerKeyDownHandler({
      closeMenu,
      isOpen: false,
      moveToAdjacent,
      moveToBoundary,
      openMenu,
      options,
      selectedIndex: 1,
    }),
    handleOpenKeyDown: createTriggerKeyDownHandler({
      closeMenu,
      isOpen: true,
      moveToAdjacent,
      moveToBoundary,
      openMenu,
      options,
      selectedIndex: 0,
    }),
    moveToAdjacent,
    moveToBoundary,
    openMenu,
  };
}

it('resolves enabled boundary and adjacent indexes', () => {
  const options = [
    { value: 'one', disabled: true },
    { value: 'two' },
    { value: 'three', disabled: true },
    { value: 'four' },
  ];

  expect(findBoundaryEnabledIndex(options, 'start')).toBe(1);
  expect(findBoundaryEnabledIndex(options, 'end')).toBe(3);
  expect(findAdjacentEnabledIndex(options, 1, 1)).toBe(3);
  expect(findAdjacentEnabledIndex(options, 3, -1)).toBe(1);
  expect(resolveOpenIndex(options, 3)).toBe(3);
  expect(resolveOpenIndex(options, 2)).toBe(1);
});

it('routes trigger keyboard events to the expected handlers', () => {
  const options = [{ value: 'one' }, { value: 'two', disabled: true }, { value: 'three' }];
  const {
    closeMenu,
    handleClosedKeyDown,
    handleOpenKeyDown,
    moveToAdjacent,
    moveToBoundary,
    openMenu,
  } = createTriggerHandlers(options);

  handleClosedKeyDown(createKeyboardEvent('ArrowDown'));
  handleClosedKeyDown(createKeyboardEvent('ArrowUp'));
  handleClosedKeyDown(createKeyboardEvent('Home'));
  handleClosedKeyDown(createKeyboardEvent('End'));
  handleClosedKeyDown(createKeyboardEvent('Enter'));
  handleClosedKeyDown(createKeyboardEvent(' '));

  expect(openMenu).toHaveBeenNthCalledWith(1, 0);
  expect(openMenu).toHaveBeenNthCalledWith(2, 2);
  expect(openMenu).toHaveBeenNthCalledWith(3, 0);
  expect(openMenu).toHaveBeenNthCalledWith(4, 2);
  expect(openMenu).toHaveBeenCalledTimes(6);

  handleOpenKeyDown(createKeyboardEvent('ArrowDown'));
  handleOpenKeyDown(createKeyboardEvent('ArrowUp'));
  handleOpenKeyDown(createKeyboardEvent('Home'));
  handleOpenKeyDown(createKeyboardEvent('End'));
  handleOpenKeyDown(createKeyboardEvent('Escape'));

  expect(moveToAdjacent).toHaveBeenNthCalledWith(1, 1, 'start');
  expect(moveToAdjacent).toHaveBeenNthCalledWith(2, -1, 'end');
  expect(moveToBoundary).toHaveBeenNthCalledWith(1, 'start');
  expect(moveToBoundary).toHaveBeenNthCalledWith(2, 'end');
  expect(closeMenu).toHaveBeenCalledWith(true);
});

it('routes option keyboard events to navigation and close handlers', () => {
  const closeMenu = vi.fn();
  const moveToBoundary = vi.fn();
  const setActiveIndex = vi.fn();
  const options = [{ value: 'one' }, { value: 'two', disabled: true }, { value: 'three' }];
  const handleOptionKeyDown = createOptionKeyDownHandler({
    closeMenu,
    moveToBoundary,
    options,
    setActiveIndex,
  })(0);

  handleOptionKeyDown(createKeyboardEvent('ArrowDown'));
  handleOptionKeyDown(createKeyboardEvent('ArrowUp'));
  handleOptionKeyDown(createKeyboardEvent('Home'));
  handleOptionKeyDown(createKeyboardEvent('End'));
  handleOptionKeyDown(createKeyboardEvent('Escape'));
  handleOptionKeyDown(createKeyboardEvent('Tab'));

  expect(setActiveIndex).toHaveBeenNthCalledWith(1, 2);
  expect(setActiveIndex).toHaveBeenNthCalledWith(2, 0);
  expect(moveToBoundary).toHaveBeenNthCalledWith(1, 'start');
  expect(moveToBoundary).toHaveBeenNthCalledWith(2, 'end');
  expect(closeMenu).toHaveBeenNthCalledWith(1, true);
  expect(closeMenu).toHaveBeenNthCalledWith(2, false);
});

it('routes search input keyboard events to navigation, selection, and close handlers', () => {
  const closeMenu = vi.fn();
  const moveToAdjacent = vi.fn();
  const onSelect = vi.fn();
  const options = [{ value: 'one' }, { value: 'two', disabled: true }, { value: 'three' }];
  const handleSearchKeyDown = createSearchKeyDownHandler({
    activeIndex: 2,
    closeMenu,
    moveToAdjacent,
    onSelect,
    options,
  });

  const downEvent = createKeyboardEvent<HTMLInputElement>('ArrowDown');
  const upEvent = createKeyboardEvent<HTMLInputElement>('ArrowUp');
  const enterEvent = createKeyboardEvent<HTMLInputElement>('Enter');
  const escapeEvent = createKeyboardEvent<HTMLInputElement>('Escape');
  const tabEvent = createKeyboardEvent<HTMLInputElement>('Tab');
  const homeEvent = createKeyboardEvent<HTMLInputElement>('Home');

  handleSearchKeyDown(downEvent);
  handleSearchKeyDown(upEvent);
  handleSearchKeyDown(enterEvent);
  handleSearchKeyDown(escapeEvent);
  handleSearchKeyDown(tabEvent);
  handleSearchKeyDown(homeEvent);

  expect(moveToAdjacent).toHaveBeenNthCalledWith(1, 1, 'start');
  expect(moveToAdjacent).toHaveBeenNthCalledWith(2, -1, 'end');
  expect(onSelect).toHaveBeenCalledWith(options[2]);
  expect(escapeEvent.stopPropagation).toHaveBeenCalledOnce();
  expect(closeMenu).toHaveBeenNthCalledWith(1, true);
  expect(closeMenu).toHaveBeenNthCalledWith(2, 'sequential');
  expect(tabEvent.preventDefault).not.toHaveBeenCalled();
  expect(homeEvent.preventDefault).not.toHaveBeenCalled();
});

it('ignores Enter in search input when no enabled option is active', () => {
  const onSelect = vi.fn();
  const handleEmptyEnter = createSearchKeyDownHandler({
    activeIndex: -1,
    closeMenu: vi.fn(),
    moveToAdjacent: vi.fn(),
    onSelect,
    options: [],
  });
  const handleDisabledEnter = createSearchKeyDownHandler({
    activeIndex: 0,
    closeMenu: vi.fn(),
    moveToAdjacent: vi.fn(),
    onSelect,
    options: [{ value: 'disabled', disabled: true }],
  });

  handleEmptyEnter(createKeyboardEvent<HTMLInputElement>('Enter'));
  handleDisabledEnter(createKeyboardEvent<HTMLInputElement>('Enter'));

  expect(onSelect).not.toHaveBeenCalled();
});

it('leaves IME composition keys to the search input', () => {
  const closeMenu = vi.fn();
  const moveToAdjacent = vi.fn();
  const onSelect = vi.fn();
  const handle = createSearchKeyDownHandler({
    activeIndex: 0,
    closeMenu,
    moveToAdjacent,
    onSelect,
    options: [{ value: 'one' }],
  });
  for (const key of ['Enter', 'Escape', 'ArrowDown', 'ArrowUp']) {
    const event = createKeyboardEvent<HTMLInputElement>(key, {
      nativeEvent: { isComposing: true } as KeyboardEvent,
    });
    handle(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
  }
  handle(createKeyboardEvent<HTMLInputElement>('Enter', { keyCode: 229 }));
  expect(closeMenu).not.toHaveBeenCalled();
  expect(moveToAdjacent).not.toHaveBeenCalled();
  expect(onSelect).not.toHaveBeenCalled();
});
