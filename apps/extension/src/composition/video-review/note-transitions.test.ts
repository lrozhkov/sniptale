import { expect, it, vi } from 'vitest';
import {
  createReviewNoteTransitions,
  deferReviewGesture,
  runReviewBeforeAction,
} from './note-transitions';

it('retains the first continuation after blur and drops competing requests', async () => {
  let finish!: () => void;
  let isNew = true;
  const completion = new Promise<void>((resolve) => {
    finish = () => {
      isNew = false;
      resolve();
    };
  });
  const pending = vi.fn();
  const owner = createReviewNoteTransitions({
    isNew: () => isNew,
    finishNew: () => completion,
    onPending: pending,
    onFailure: vi.fn(),
  });
  const first = vi.fn();
  const second = vi.fn();
  owner.leave();
  const operation = owner.perform(first);
  owner.beforeAction(second);
  expect(first).not.toHaveBeenCalled();
  finish();
  await operation;
  expect(first).toHaveBeenCalledOnce();
  expect(second).not.toHaveBeenCalled();
  expect(pending.mock.calls).toEqual([[true], [false]]);
  const immediate = vi.fn(() => 42);
  expect(owner.perform(immediate)).toBe(42);
});

it('retains the field on failure, rejects the action, and permits a retry', async () => {
  const finishNew = vi.fn().mockRejectedValueOnce(new Error('Quota')).mockResolvedValue(undefined);
  const failure = vi.fn();
  const action = vi.fn();
  const owner = createReviewNoteTransitions({
    isNew: () => true,
    finishNew,
    onPending: vi.fn(),
    onFailure: failure,
  });
  await owner.perform(action);
  expect(action).not.toHaveBeenCalled();
  expect(failure).toHaveBeenCalledOnce();
  owner.leave();
  expect(finishNew).toHaveBeenCalledOnce();
  await owner.perform(action);
  expect(action).toHaveBeenCalledOnce();
});

it('does not execute a late action after the editor is closed', async () => {
  let release!: () => void;
  let active = true;
  const owner = createReviewNoteTransitions({
    isNew: () => true,
    isActive: () => active,
    finishNew: () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    onPending: vi.fn(),
    onFailure: vi.fn(),
  });
  const action = vi.fn();
  const operation = owner.perform(action);
  active = false;
  release();
  await operation;
  expect(action).not.toHaveBeenCalled();
});

it('keeps pointer selection and the final typed commit together while saving', () => {
  let admit!: () => void;
  const select = vi.fn();
  const commit = vi.fn();
  const gesture = deferReviewGesture((action) => {
    admit = action;
  }, select);
  gesture.commit(commit);
  expect(select).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
  admit();
  expect(select).toHaveBeenCalledOnce();
  expect(commit).toHaveBeenCalledOnce();
  const cancelled = deferReviewGesture((action) => {
    admit = action;
  }, select);
  cancelled.cancel();
  cancelled.commit(commit);
  admit();
  expect(select).toHaveBeenCalledOnce();
  expect(commit).toHaveBeenCalledOnce();
});

it('rejects actions without a pending note while the export transaction is busy, then unlocks', () => {
  let blocked = true;
  const action = vi.fn();
  const owner = createReviewNoteTransitions({
    isNew: () => false,
    blocked: () => blocked,
    finishNew: vi.fn(async () => {}),
    onPending: vi.fn(),
    onFailure: vi.fn(),
  });
  owner.beforeAction(action);
  expect(action).not.toHaveBeenCalled();
  blocked = false;
  owner.beforeAction(action);
  expect(action).toHaveBeenCalledOnce();
});

it('cancels the pending drop on refusal and accepts a retry without a second selection', async () => {
  const finishNew = vi.fn().mockRejectedValueOnce(Error('quota')).mockResolvedValue(undefined);
  const owner = createReviewNoteTransitions({
    isNew: () => true,
    finishNew,
    onPending: vi.fn(),
    onFailure: vi.fn(),
  });
  const selected = vi.fn();
  const saved = vi.fn();
  const rollback = vi.fn();
  const gesture = deferReviewGesture(owner.beforeAction, selected, 'click');
  gesture.commit(saved, rollback);
  const blocked = deferReviewGesture(owner.beforeAction, selected);
  blocked.commit(saved, rollback);
  blocked.cancel();
  await Promise.resolve();
  await Promise.resolve();
  expect(rollback).toHaveBeenCalledTimes(2);
  expect(saved).not.toHaveBeenCalled();
  const retry = deferReviewGesture(owner.beforeAction, selected, 'click');
  retry.select();
  await Promise.resolve();
  retry.commit(saved);
  expect(selected).toHaveBeenCalledOnce();
  expect(saved).toHaveBeenCalledOnce();
});

it('upgrades only a pending switch to the same note and handles empty or failed drafts', async () => {
  const finishForSwitch = vi
    .fn()
    .mockResolvedValueOnce('completed')
    .mockResolvedValueOnce('empty-existing')
    .mockRejectedValueOnce(Error('quota'));
  const upgrade = vi.fn();
  const select = vi.fn();
  const empty = vi.fn();
  const failed = vi.fn();
  let draft = true;
  const owner = createReviewNoteTransitions({
    isNew: () => false,
    hasDraft: () => draft,
    finishNew: vi.fn(),
    finishForSwitch,
    onPending: vi.fn(),
    onEmptyExisting: empty,
    onFailure: failed,
  });
  const first = owner.performNoteSwitch(select, { mode: 'select', targetId: 'a', upgrade });
  owner.performNoteSwitch(select, { mode: 'edit', targetId: 'b' });
  expect(upgrade).not.toHaveBeenCalled();
  owner.performNoteSwitch(select, { mode: 'edit', targetId: 'a' });
  expect(upgrade).toHaveBeenCalledOnce();
  await first;
  await owner.performNoteSwitch(select);
  expect(empty).toHaveBeenCalledOnce();
  await owner.performNoteSwitch(select);
  expect(failed).toHaveBeenCalledOnce();
  expect(select).toHaveBeenCalledOnce();
  draft = false;
  owner.performNoteSwitch(select);
  expect(select).toHaveBeenCalledTimes(2);
});

it('reports a failed blur once and keeps cancelled deferred clicks inert', async () => {
  const failure = vi.fn();
  const finishNew = vi.fn().mockRejectedValue(Error('quota'));
  const owner = createReviewNoteTransitions({
    isNew: () => true,
    finishNew,
    onFailure: failure,
    onPending: vi.fn(),
  });
  owner.leave();
  await Promise.resolve();
  owner.leave();
  expect(finishNew).toHaveBeenCalledOnce();
  expect(failure).toHaveBeenCalledOnce();
  const select = vi.fn();
  const gesture = deferReviewGesture(undefined, select, 'click');
  gesture.select();
  gesture.cancel();
  gesture.select();
  expect(select).toHaveBeenCalledOnce();
});

it('executes a gesture directly only when no admission owner is attached', () => {
  const action = vi.fn();
  const gate = vi.fn();
  runReviewBeforeAction(gate, action);
  expect(gate).toHaveBeenCalledWith(action, undefined);
  expect(action).not.toHaveBeenCalled();
  runReviewBeforeAction(undefined, action);
  expect(action).toHaveBeenCalledOnce();
});
