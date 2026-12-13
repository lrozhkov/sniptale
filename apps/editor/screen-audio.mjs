// Only the Gallery mix reaches viewers. No system devices or renderer access from the client.
export async function connectPreview(page, clients) {
  await page.exposeBinding('sniptaleViewerAudio', ({ frame }, pcm) => {
    if (frame !== page.mainFrame() || typeof pcm !== 'string' || pcm.length !== 5464) return;
    const payload = JSON.stringify({ pcm });
    for (const socket of clients)
      if (socket.readyState === 1 && socket.bufferedAmount < 524288) socket.send(payload);
  });
  await page.addInitScript(() => {
    if (globalThis.top !== globalThis) return;
    globalThis.sniptalePreviewMix = (output, original) => {
      const context = output.context;
      void fetch('/viewer-worklet.mjs', { credentials: 'omit', redirect: 'error' })
        .then(async (response) => {
          if (!response.ok) throw Error('audio-unavailable');
          const url = URL.createObjectURL(
            new Blob([await response.blob()], { type: 'text/javascript' })
          );
          try {
            await context.audioWorklet.addModule(url);
          } finally {
            URL.revokeObjectURL(url);
          }
        })
        .then(() => {
          if (context.state === 'closed') return;
          const tap = new globalThis.AudioWorkletNode(context, 'sniptale-preview', {
            numberOfOutputs: 0,
            channelCount: 2,
            channelCountMode: 'explicit',
          });
          output.connect(tap);
          original?.connect(tap);
          let pending = 0;
          tap.port.onmessage = ({ data }) => {
            if (pending >= 4 || !globalThis.sniptaleListening) return;
            pending++;
            const encoded = btoa(String.fromCharCode(...new Uint8Array(data)));
            void globalThis
              .sniptaleViewerAudio(encoded)
              .catch(() => undefined)
              .finally(() => pending--);
          };
        })
        .catch(() => undefined);
    };
  });
}
