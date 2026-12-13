import { createMaintenanceLog } from '../../composition/persistence/library-lifecycle/maintenance-log';
import { createRuntimeLog } from '../../composition/persistence/diagnostics/runtime-log';
import { createEventHistory } from '../../composition/persistence/diagnostics/event-history';

export function serverJournal(changed: () => void) {
  const maintenance = createMaintenanceLog();
  const runtime = createRuntimeLog();
  const stop = [maintenance.subscribe(changed), runtime.subscribe(changed)];
  return {
    read: () => Promise.all([maintenance.read(), runtime.read()]),
    async archive() {
      const blob = await createEventHistory().exportZip();
      const name = 'sniptale-events-' + new Date().toISOString().replace(/[:.]/g, '-') + '.zip';
      return { file: new File([blob], name, { type: 'application/zip' }), omitted: 0 };
    },
    dispose() {
      for (const unsubscribe of stop) unsubscribe();
    },
  };
}
