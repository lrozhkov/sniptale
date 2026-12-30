import { util, type Canvas, type Path, type FabricObject } from 'fabric';

type Preview = {
  members: FabricObject[];
  path: Path;
  current: () => boolean;
};
const previews = new WeakMap<Canvas, Preview>();

/** Drafts are visible only during the native paint. An export uses the accepted objects. */
export function presentCompoundPreview(canvas: Canvas, preview: Preview) {
  previews.set(canvas, preview);
  canvas.requestRenderAll();
  return () => {
    if (previews.get(canvas) !== preview) return;
    previews.delete(canvas);
    preview.path.dispose();
    canvas.requestRenderAll();
  };
}

export function paintWithCompoundPreview(
  canvas: Canvas,
  ctx: CanvasRenderingContext2D,
  render: () => void
) {
  const draft = previews.get(canvas);
  if (!draft || ctx !== canvas.getContext() || !draft.current()) return render();
  const original = draft.members.map((member) => member.render);
  const top = draft.members.at(-1)!;
  // An ancestor may have cached the accepted children or the temporary preview.
  const invalidate = () => {
    for (let parent = top.parent; parent; parent = parent.parent) parent.dirty = true;
  };
  try {
    invalidate();
    for (const member of draft.members) member.render = () => undefined;
    top.render = (context) => {
      context.save();
      try {
        if (top.parent && top.group === top.parent)
          context.transform(...util.invertTransform(top.parent.calcTransformMatrix()));
        draft.path.render(context);
      } finally {
        context.restore();
      }
    };
    render();
  } finally {
    draft.members.forEach((member, index) => {
      member.render = original[index]!;
    });
    invalidate();
  }
}
