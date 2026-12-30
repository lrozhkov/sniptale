// Runs in the owning Gallery tab, also passed to Playwright for managed sessions.
export async function executeEditing(request) {
  if (request.type === 'editor.diagnostics') {
    if (request.input === 'health')
      return {
        value: globalThis.sniptaleGalleryCommand?.health() ?? {
          project: false,
          client: null,
          delivery: null,
          paused: false,
          queued: 0,
          working: false,
        },
      };
    try {
      return { value: await globalThis.sniptaleLibraryCommand.diagnostics(request.input) };
    } catch {
      return { error: 'diagnostics-unavailable' };
    }
  }
  if (request.type === 'ai.settings') {
    try {
      return { value: await globalThis.sniptaleConfigureAI(request.input) };
    } catch {
      return { error: 'ai-configuration-refused' };
    }
  }
  const fn = [
    'project.list',
    'project.open',
    'project.close',
    'project.copy',
    'project.fromLibrary',
  ].includes(request.type)
    ? globalThis.sniptaleLibraryCommand
    : globalThis.sniptaleGalleryCommand;
  if (!fn) return { error: 'closed' };
  try {
    if (request.type === 'preview.read') return { value: await fn.preview(request.input) };
    if (request.type === 'review.heartbeat') return { value: await fn.heartbeat(request.input) };
    const { desktopOwner, renderTicket, ...command } = request;
    return { value: await fn(command, desktopOwner, renderTicket) };
  } catch (error) {
    return { error: error.message || 'unknown-result' };
  }
}

export function openedProject(command, result) {
  if (!['project.open', 'project.copy', 'project.fromLibrary'].includes(command.type)) return;
  const id = result?.active;
  if (
    typeof id !== 'string' ||
    !id ||
    (command.type === 'project.open' && id !== command.projectId)
  )
    throw new Error('unknown-result');
  return id;
}

export async function waitForProject(execute, id) {
  const deadline = Date.now() + 30000;
  for (;;) {
    const info = await execute({ type: 'project.inspect' });
    if (info.projectId !== id) throw new Error('closed');
    if (Date.now() > deadline || info.error) throw new Error('editor-unavailable');
    if (info.mode === 'advanced' && !info.pending && !info.dirty) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** The local editor issues one 32-byte lowercase hex key per input. */
export function editorInputPath(key) {
  if (typeof key !== 'string' || !/^[0-9a-f]{64}$/u.test(key)) throw Error('input-unavailable');
  return '/input/' + encodeURIComponent(key);
}
