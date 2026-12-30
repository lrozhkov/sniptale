type Application = 'library' | 'image-editor' | 'video-editor' | 'guides-tours';

export function ApplicationMark({ name, size = 24 }: { name: Application; size?: number }) {
  // A project card reserves its img for the loaded thumbnail.
  return (
    <span
      aria-hidden="true"
      data-application-mark={name}
      className="block shrink-0 bg-contain bg-center bg-no-repeat"
      style={{
        width: size,
        height: size,
        backgroundImage: `image-set(url("/icons/${name}-24.png") 1x, url("/icons/${name}-48.png") 2x)`,
      }}
    />
  );
}
