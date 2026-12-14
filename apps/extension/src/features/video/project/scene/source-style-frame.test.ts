import { expect, it } from 'vitest';
import { createSourceImageFilter } from '../../../image-filters/contract';
import { createVideoProjectFromRecording } from '../factories/creation';
import { editBackgroundKeys } from './background-keys';
import { sourceWindowLayoutAt, resolveVideoSourceStyleFrame } from './source-style-frame';
import type { VideoSourceStyle } from './source-styles';

function fixture() {
  const project = createVideoProjectFromRecording({
    recordingId: 'r',
    filename: 'movie.webm',
    width: 640,
    height: 360,
    duration: 8,
    size: 400,
    mimeType: 'video/webm',
  });
  const clip = project.clips.find((clip) => clip.type === 'VIDEO')!;
  const stack = { version: 1 as const, filters: [createSourceImageFilter('color', 'a')] };
  const style: VideoSourceStyle = {
    id: 'one',
    start: 1,
    end: 7,
    enter: { type: 'dissolve', duration: 2 },
    exit: { type: 'fade-black', duration: 1 },
    sourceFilters: null,
    background: {
      fill: { kind: 'solid', color: '#abcdef' },
      layout: { padding: 30, windowCornerRadius: 8 },
    },
  };
  const base = { ...clip, sourceInstanceId: 'video', sourceStyles: [style], sourceFilters: stack };
  project.clips = [
    { ...base, id: 'a', duration: 2, sourceDuration: 2 },
    {
      ...base,
      id: 'b',
      startTime: 2,
      duration: 0.5,
      sourceStart: 2,
      sourceDuration: 0.04,
      playbackWindow: { offset: 0, extent: 0.5, holdAt: 0 },
      sourceStyles: [{ ...style, start: 0, end: 0.5 }],
    },
    {
      ...base,
      id: 'c',
      startTime: 2.5,
      duration: 2.5,
      sourceStart: 3,
      sourceDuration: 5,
      playbackRate: 2,
    },
  ];
  return { project, style, base };
}

it('shares one continuous entrance across a split, a hold, a removed section and 2x footage', () => {
  const { project } = fixture();
  for (const time of [1, 1.9, 2, 2.4, 2.5, 2.9]) {
    const frame = resolveVideoSourceStyleFrame(project, time);
    expect(frame.edge?.progress).toBeCloseTo((time - 1) / 2, 10);
    expect(frame.from).toBe(project);
    expect(frame.to!.sceneBackground).toEqual({ kind: 'solid', color: '#abcdef' });
    const clip = frame.to!.clips[time < 2 ? 0 : time < 2.5 ? 1 : 2]!;
    expect(clip.transform.height).toBeCloseTo(300, 8);
    expect(clip).not.toHaveProperty('sourceFilters');
  }
  expect(resolveVideoSourceStyleFrame(project, 3).edge).toBeUndefined();
  expect(resolveVideoSourceStyleFrame(project, 4).edge?.fadeOpacity).toBe(1);
  expect(resolveVideoSourceStyleFrame(project, 4.5).project).toBe(project);
});

it('resolves inherited filters from each immutable revision without activating hidden tracks', () => {
  const { project, base } = fixture();
  const clip = { ...base, sourceStyles: [{ id: 'inherit', start: 0, end: 3 }] };
  const first = { ...project, clips: [clip] };
  expect(resolveVideoSourceStyleFrame(first, 1).project.clips[0]).toMatchObject({
    sourceFilters: clip.sourceFilters,
  });
  const changed = {
    ...clip,
    sourceFilters: { version: 1 as const, filters: [createSourceImageFilter('blur', 'b')] },
  };
  const revision = { ...project, clips: [changed] };
  expect(resolveVideoSourceStyleFrame(revision, 1).project.clips[0]).toMatchObject({
    sourceFilters: changed.sourceFilters,
  });
  const hidden = {
    ...project,
    tracks: project.tracks.map((track) => ({ ...track, visible: false })),
  };
  expect(resolveVideoSourceStyleFrame(hidden, 1.5).project).toBe(hidden);
});

it('retains the disabled background layout without applying its inset, corners or shadow', () => {
  const { project, style, base } = fixture();
  const background = {
    fill: { kind: 'solid' as const, color: '#abcdef', enabled: false as const },
    layout: { padding: 30, windowCornerRadius: 10, shadowIntensity: 45 },
  };
  const clip = { ...base, sourceStyles: [{ ...style, background }] };
  const frame = resolveVideoSourceStyleFrame({ ...project, clips: [clip] }, 3);
  expect(frame.project.clips[0]).toMatchObject({
    transform: { width: 640, height: 360 },
    windowCornerRadius: 0,
  });
  expect(frame.project.clips[0]).not.toHaveProperty('shadowIntensity');
  expect(clip.sourceStyles[0]!.background.layout.padding).toBe(30);
});

it('samples root window keys on the result clock on both sides of local style edges', () => {
  const { project, base } = fixture();
  const motion = editBackgroundKeys({ layout: { padding: 0, cornerRadius: 0 } }, [
    { property: 'offsetX', at: 0, value: 0 },
    { property: 'offsetX', at: 5, value: 10 },
  ]);
  project.sceneBackground = { kind: 'solid', color: '#abcdef', motion };
  project.clips.push({ ...base, trackId: 'secondary', id: 'other', sourceStyles: [] });
  const before = structuredClone(project);
  for (const [time, index] of [
    [2.25, 1],
    [1.5, 0],
    [2.75, 2],
  ] as const) {
    const { from, to } = resolveVideoSourceStyleFrame(project, time);
    expect(from!.clips[index]!.transform.x).toBeCloseTo(
      base.transform.x + project.width * time * 0.02
    );
    expect(to!.clips[index]!.transform.x).toBeCloseTo(
      (project.width - to!.clips[index]!.transform.width) / 2
    );
    expect(from!.clips.at(-1)).toBe(project.clips.at(-1));
  }
  expect(sourceWindowLayoutAt(project, 2.25)?.padding).toBe(0);
  expect(sourceWindowLayoutAt(project, 6)).toBeUndefined();
  expect(resolveVideoSourceStyleFrame(project, 6).project).toBe(project);
  expect(project).toEqual(before);
  project.sceneBackground.enabled = false;
  expect(resolveVideoSourceStyleFrame(project, 0.5).project).toBe(project);
  delete project.sceneBackground.enabled;
  project.tracks = project.tracks.map((t) => ({ ...t, visible: false }));
  expect(resolveVideoSourceStyleFrame(project, 0.5).project).toBe(project);
});
