// Runs in the owning Gallery tab, also passed to Playwright for managed sessions.
export async function executeEditing(request) {
  const fn = ['project.list', 'project.open', 'project.close'].includes(request.type)
    ? globalThis.sniptaleLibraryCommand
    : globalThis.sniptaleGalleryCommand;
  if (!fn) return { error: 'closed' };
  try {
    return { value: await fn(request) };
  } catch (error) {
    return { error: error.message || 'unknown-result' };
  }
}

export async function waitForProject(execute, id) {
  const deadline = Date.now() + 30000;
  for (;;) {
    const info = await execute({ type: 'project.inspect' });
    if (info.projectId !== id) throw new Error('closed');
    if (info.mode === 'advanced' && !info.pending && !info.dirty) return;
    if (Date.now() > deadline || info.error) throw new Error('editor-unavailable');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
